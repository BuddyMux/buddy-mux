import { timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import type { RuntimeSnapshot } from '@buddymux/contracts';
import { AppError, resolveRoute } from '@buddymux/core';
import { convertRequest, convertResponse, responsesStreamToChat, upstreamPath } from './protocol.ts';

export interface GatewayAppOptions {
  snapshot: RuntimeSnapshot;
  headersTimeoutMs?: number;
  requestTimeoutMs?: number;
}

export function createGatewayApp({ snapshot, headersTimeoutMs = 30_000, requestTimeoutMs = 120_000 }: GatewayAppOptions) {
  let current = structuredClone(snapshot);
  let stopping = false;
  let stopped: Promise<void> | undefined;
  const captured = new WeakMap<FastifyRequest, RuntimeSnapshot>();
  const upstreamStreaming = new WeakSet<FastifyRequest>();
  const active = new Set<{ abort: () => void }>();
  const drained = new Set<() => void>();
  const app = Fastify({ logger: false, requestTimeout: 30_000, connectionTimeout: 30_000, keepAliveTimeout: 5_000, bodyLimit: 16 * 1024 * 1024 });

  function fail(reply: FastifyReply, status: number, code: string, message: string) {
    return reply.code(status).type('application/json').send({ error: { code, message } });
  }

  app.setErrorHandler((error, request, reply) => {
    if (reply.raw.headersSent) { reply.raw.destroy(); return; }
    if (error instanceof AppError) { fail(reply, error.statusCode, error.code, error.message); return; }
    if (upstreamStreaming.has(request)) { fail(reply, 502, 'UPSTREAM_UNAVAILABLE', '上游暂不可用'); return; }
    const code = typeof error === 'object' && error !== null && 'statusCode' in error ? error.statusCode : undefined;
    const status = typeof code === 'number' && Number.isInteger(code) && code >= 400 && code < 500 ? code : 500;
    fail(reply, status, status < 500 ? 'INVALID_REQUEST' : 'GATEWAY_ERROR', status < 500 ? '请求格式无效' : '网关请求失败');
  });

  app.addHook('onRequest', async (request, reply) => {
    if (stopping) return fail(reply, 503, 'GATEWAY_STOPPING', '网关正在停止');
    const port = request.raw.socket.localPort ?? (app.server.address() as { port?: number } | null)?.port;
    const expectedHost = port ? `127.0.0.1:${port}` : '127.0.0.1';
    if (request.headers.host !== expectedHost || (request.headers.origin !== undefined && request.headers.origin !== `http://${expectedHost}`) || (request.headers['sec-fetch-site'] !== undefined && !['same-origin', 'none'].includes(String(request.headers['sec-fetch-site'])))) {
      return fail(reply, 403, 'LOCAL_REQUEST_REQUIRED', '仅接受本机同源请求');
    }
    const value = current;
    captured.set(request, value);
    if (request.routeOptions.url === '/health') return;
    const supplied = Buffer.from(request.headers.authorization ?? '');
    const expected = Buffer.from(`Bearer ${value.token}`);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return fail(reply, 401, 'UNAUTHORIZED', '本机网关凭据无效');
  });

  app.get('/health', async () => ({ status: 'ok' }));
  app.get('/v1/models', async request => {
    const value = captured.get(request)!;
    return { object: 'list', data: value.routes.flatMap(route => {
      try {
        const { provider } = resolveRoute(value, route.alias);
        return [{ id: route.alias, object: 'model', created: 0, owned_by: provider.code }];
      } catch { return []; }
    }) };
  });

  app.post('/v1/chat/completions', async (request, reply) => {
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof (body as Record<string, unknown>).model !== 'string') return fail(reply, 400, 'INVALID_REQUEST', '请求需要完整模型 alias');
    const value = captured.get(request)!;
    const { provider, route } = resolveRoute(value, (body as Record<string, unknown>).model as string);
    const abort = new AbortController();
    let timedOut = false;
    let released = false;
    let stream: Readable | undefined;
    const timeout = () => { timedOut = true; stream?.destroy(new AppError('UPSTREAM_TIMEOUT', '上游请求超时', 504)); abort.abort(); if (reply.raw.headersSent) reply.raw.destroy(); };
    const headerTimer = setTimeout(timeout, headersTimeoutMs);
    const requestTimer = setTimeout(timeout, requestTimeoutMs);
    const entry = { abort: () => { abort.abort(); stream?.destroy(); reply.raw.destroy(); } };
    const release = () => {
      if (released) return;
      released = true;
      clearTimeout(headerTimer);
      clearTimeout(requestTimer);
      request.raw.off('aborted', disconnected);
      reply.raw.off('close', disconnected);
      active.delete(entry);
      if (!active.size) for (const notify of drained) notify();
    };
    const disconnected = () => { if (!reply.raw.writableFinished) { abort.abort(); stream?.destroy(); } release(); };
    active.add(entry);
    request.raw.once('aborted', disconnected);
    reply.raw.once('close', disconnected);
    reply.raw.once('finish', release);

    try {
      const protocol = provider.protocol;
      const headers = new Headers(provider.credentials.headers);
      headers.set('content-type', 'application/json');
      if (provider.credentials.apiKey) headers.set('authorization', `Bearer ${provider.credentials.apiKey}`);
      const upstreamBody = convertRequest(protocol, body as Record<string, unknown>, route.upstreamModelId);
      const response = await fetch(`${provider.endpoint.replace(/\/+$/, '')}${upstreamPath(protocol)}`, {
        method: 'POST', headers, body: JSON.stringify(upstreamBody), signal: abort.signal, redirect: 'error',
      });
      clearTimeout(headerTimer);
      if (!response.ok) {
        await response.body?.cancel();
        release();
        return fail(reply, response.status >= 400 && response.status <= 599 ? response.status : 502, 'UPSTREAM_ERROR', '上游请求失败');
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (!/^(application\/json|text\/event-stream)(?:\s*;|$)/i.test(contentType) || !response.body) {
        await response.body?.cancel();
        release();
        return fail(reply, 502, 'UPSTREAM_PROTOCOL_ERROR', '上游响应格式无效');
      }
      const isStream = /^text\/event-stream/i.test(contentType);
      // Responses 协议：非流式解析后转成 Chat 结构；流式把上游 SSE 事件流转成 Chat chunk 流。
      if (protocol === 'responses' && !isStream) {
        let payload: unknown;
        try { payload = await response.json(); }
        catch { release(); return fail(reply, 502, 'UPSTREAM_PROTOCOL_ERROR', '上游响应格式无效'); }
        release();
        return reply.code(response.status).type('application/json').send(convertResponse(protocol, payload, route.alias));
      }
      reply.code(response.status).header('content-type', contentType);
      if (isStream) reply.header('cache-control', 'no-cache').header('x-accel-buffering', 'no');
      upstreamStreaming.add(request);
      let source: ReadableStream<Uint8Array> = response.body as unknown as ReadableStream<Uint8Array>;
      if (protocol === 'responses' && isStream) source = source.pipeThrough(responsesStreamToChat(route.alias));
      stream = Readable.fromWeb(source as unknown as Parameters<typeof Readable.fromWeb>[0]);
      stream.once('error', () => { abort.abort(); release(); if (reply.raw.headersSent) reply.raw.destroy(); });
      return reply.send(stream);
    } catch {
      release();
      if (reply.raw.destroyed || reply.raw.headersSent) { reply.raw.destroy(); return; }
      return fail(reply, timedOut ? 504 : 502, timedOut ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE', timedOut ? '上游请求超时' : '上游暂不可用');
    }
  });

  function apply(next: RuntimeSnapshot) {
    if (stopping) throw new AppError('GATEWAY_STOPPING', '网关正在停止', 409);
    current = structuredClone(next);
  }

  function stop(graceMs = 5_000): Promise<void> {
    if (stopped) return stopped;
    stopping = true;
    stopped = (async () => {
      let drain!: () => void;
      const wait = new Promise<void>(resolve => { drain = resolve; if (!active.size) resolve(); else drained.add(resolve); });
      const deadline = setTimeout(() => {
        for (const request of active) request.abort();
        app.server.closeAllConnections();
        drain();
      }, Math.max(0, graceMs));
      try {
        await wait;
        drained.delete(drain);
        const closing = app.close();
        app.server.closeIdleConnections();
        await closing;
      } finally { clearTimeout(deadline); }
    })();
    return stopped;
  }

  return { app, apply, stop };
}
