import Fastify, { type FastifyInstance } from 'fastify';
import { resolve } from 'node:path';
import { access } from 'node:fs/promises';
import { AppError, publicError } from '@buddymux/core/errors';
import { createSecurity } from './security.ts';
import type { ManagementService } from './service.ts';

export interface ManagementAppOptions {
  service: ManagementService;
  origin: string;
  bootstrapToken: string;
  webRoot?: string;
  development?: boolean;
}
export async function createManagementApp({ service, origin, bootstrapToken, webRoot, development = false }: ManagementAppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 1_048_576 });
  const security = createSecurity(origin, bootstrapToken);
  app.setErrorHandler((error, _request, reply) => {
    const status = typeof error === 'object' && error !== null && 'statusCode' in error ? error.statusCode : undefined;
    const safe = error instanceof AppError ? error : new AppError('INTERNAL_ERROR', '操作失败，请检查输入后重试', typeof status === 'number' && status >= 400 && status < 500 ? 400 : 500);
    reply.code(safe.statusCode).send(publicError(safe));
  });
  app.addHook('onRequest', async (request, reply) => {
    security.boundary(request, reply);
    const path = request.url.split('?')[0];
    if ((path === '/api' || path.startsWith('/api/')) && path !== '/api/session') security.authorize(request);
  });
  app.get('/api/session', (request, reply) => security.exchange(request, reply));
  app.get('/api/state', () => service.state());
  app.get('/api/gateway/token', () => service.gatewayToken());
  app.get<{ Params: { id: string } }>('/api/providers/:id/api-key', request => service.providerApiKey(request.params.id));
  app.post('/api/providers', request => service.createProvider(request.body));
  app.put<{ Params: { id: string } }>('/api/providers/:id', request => service.updateProvider(request.params.id, request.body));
  app.delete<{ Params: { id: string } }>('/api/providers/:id', request => service.deleteProvider(request.params.id));
  app.post<{ Params: { id: string } }>('/api/providers/:id/discover', async (request, reply) => {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const closed = () => { if (!reply.raw.writableEnded) cancel(); };
    request.raw.once('aborted', cancel);
    reply.raw.once('close', closed);
    try { return await service.discoverModels(request.params.id, controller.signal); }
    finally { request.raw.off('aborted', cancel); reply.raw.off('close', closed); }
  });
  app.post('/api/routes', request => service.createRoute(request.body));
  app.put<{ Params: { id: string } }>('/api/routes/:id', request => service.updateRoute(request.params.id, request.body));
  app.delete<{ Params: { id: string } }>('/api/routes/:id', request => service.deleteRoute(request.params.id));
  app.post('/api/gateway/start', () => service.startGateway());
  app.post('/api/gateway/stop', () => service.stopGateway());
  app.post('/api/gateway/apply', () => service.applyGateway());
  app.post('/api/workbuddy/sync', request => service.syncWorkBuddy(request.body ?? {}));
  app.get('/api/targets/presets', () => service.targetPresets());
  app.post('/api/targets/detect', request => service.detectTargets(request.body));
  app.post('/api/targets', request => service.createTarget(request.body));
  app.put<{ Params: { id: string } }>('/api/targets/:id', request => service.updateTarget(request.params.id, request.body));
  app.delete<{ Params: { id: string } }>('/api/targets/:id', request => service.removeTarget(request.params.id));
  app.post<{ Params: { id: string } }>('/api/targets/:id/preview', request => service.previewTarget(request.params.id, request.body));
  app.post<{ Params: { id: string } }>('/api/targets/:id/commit', request => service.commitTarget(request.params.id, request.body));
  app.post('/api/export', () => service.exportDefinitions());
  app.post('/api/import', request => service.importDefinitions(request.body));
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: { code: 'NOT_FOUND', message: '页面或接口不存在' } }));
  if (webRoot && development) {
    app.server.prependListener('upgrade', (request, socket) => {
      try { security.checkBoundary(request); }
      catch { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Length: 0\r\n\r\n'); socket.destroy(); }
    });
    const { createServer } = await import('vite');
    const vite = await createServer({
      configFile: resolve(webRoot, 'vite.config.ts'), root: webRoot,
      server: { middlewareMode: true, host: '127.0.0.1', hmr: { server: app.server }, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' } }, appType: 'spa',
      customLogger: { hasWarned: false, info() {}, warn() {}, warnOnce() {}, error() {}, clearScreen() {}, hasErrorLogged: () => false },
    });
    app.addHook('preClose', async () => { await vite.close(); });
    app.addHook('onRequest', (request, reply, done) => {
      if (request.url.split('?')[0] === '/api' || request.url.startsWith('/api/')) { done(); return; }
      reply.hijack();
      const headers = reply.getHeaders();
      for (const [name, value] of Object.entries(headers)) if (value !== undefined) reply.raw.setHeader(name, value);
      vite.middlewares(request.raw, reply.raw, (error?: unknown) => {
        if (reply.raw.writableEnded) return;
        reply.raw.statusCode = error ? 500 : 404;
        reply.raw.setHeader('Content-Type', 'text/plain; charset=utf-8');
        reply.raw.end(error ? '开发页面不可用' : '页面不存在');
      });
    });
  } else if (webRoot) {
    try { await access(resolve(webRoot, 'index.html')); }
    catch { throw new AppError('WEB_DIST_MISSING', '未找到生产界面 dist；请去掉 --production 使用开发模式', 500); }
    const { default: staticPlugin } = await import('@fastify/static');
    await app.register(staticPlugin, { root: webRoot, index: ['index.html'], wildcard: true, cacheControl: false });
  }
  return app;
}
