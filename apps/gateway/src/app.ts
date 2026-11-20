import { randomUUID, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import type { RuntimeSnapshot } from '@buddymux/contracts';
import { AppError, resolveRoute } from '@buddymux/core';
import { convertRequest, convertResponse, responsesStreamToChat, upstreamPath } from './protocol.ts';

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const shape = (value: unknown) => Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
const fields = ['model', 'messages', 'input', 'instructions', 'tools', 'tool_choice', 'response_format', 'text', 'stream', 'stream_options', 'max_tokens', 'max_completion_tokens', 'max_output_tokens', 'temperature', 'top_p', 'reasoning_effort', 'reasoning', 'thinking', 'store', 'parallel_tool_calls', 'metadata'];
const itemTypes = ['user', 'assistant', 'system', 'developer', 'tool', 'function', 'function_call', 'function_call_output', 'text', 'image_url', 'file', 'input_text', 'input_image', 'input_file'];

function requestShape(body: Json) {
  const items = Array.isArray(body.input) ? body.input : Array.isArray(body.messages) ? body.messages : [];
  const type = (value: unknown) => typeof value === 'string' && itemTypes.includes(value) ? value : 'other';
  const roles: Record<string, number> = {}, parts: Record<string, number> = {};
  const count = (values: Record<string, number>, key: string) => { values[key] = (values[key] ?? 0) + 1; };
  for (const raw of items) {
    const item = asObject(raw);
    count(roles, type(item.type ?? item.role));
    const content = item.content ?? item.output;
    if (Array.isArray(content)) for (const part of content) count(parts, type(asObject(part).type));
    else if (content !== undefined) count(parts, shape(content));
  }
  const choice = asObject(body.tool_choice);
  return {
    fields: Object.fromEntries(fields.filter(field => Object.hasOwn(body, field)).map(field => [field, shape(body[field])])),
    roles, parts, stream: body.stream === true,
    toolCount: Array.isArray(body.tools) ? body.tools.length : 0,
    toolChoiceShape: Object.hasOwn(choice, 'function') ? 'nested' : Object.hasOwn(choice, 'name') ? 'flat' : shape(body.tool_choice),
  };
}

export interface GatewayAppOptions {
  snapshot: RuntimeSnapshot;
  headersTimeoutMs?: number;
  requestTimeoutMs?: number;
  diagnostic?: (record: Json) => void;
}

export function createGatewayApp({ snapshot, headersTimeoutMs = 30_000, requestTimeoutMs = 120_000, diagnostic }: GatewayAppOptions) {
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

  /** 读取上游错误响应体（限长），仅提取结构化错误文本并对已知秘密脱敏，其余一律不回显。 */
  async function upstreamDetail(response: Response, token: string, apiKey: string, headers: Record<string, string>): Promise<string> {
    const reader = response.body?.getReader();
    if (!reader) return '';
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > 8192) { void reader.cancel().catch(() => {}); break; }
        chunks.push(value);
      }
    } catch { /* 上游错误流中断：使用已读到的部分 */ }
    let raw: string;
    try { raw = new TextDecoder().decode(Buffer.concat(chunks)); } catch { return ''; }
    let message = '';
    try {
      const payload = JSON.parse(raw) as Record<string, unknown>;
      const error = payload.error;
      if (error && typeof error === 'object' && !Array.isArray(error)) {
        const err = error as Record<string, unknown>;
        if (typeof err.message === 'string') message = err.message;
        else if (typeof err.type === 'string') message = err.type;
        else if (typeof err.code === 'string') message = err.code;
      }
      if (!message && typeof payload.message === 'string') message = payload.message;
    } catch { return ''; }
    if (!message) return '';
    const secrets = [token, apiKey, ...Object.values(headers)].filter(value => typeof value === 'string' && value.length >= 4);
    for (const secret of secrets) message = message.split(secret).join('[已隐藏]');
    message = message.replace(/sk-[A-Za-z0-9_-]{4,}/g, '[已隐藏]').replace(/Bearer\s+[A-Za-z0-9._-]{4,}/gi, 'Bearer [已隐藏]');
    if (message.length > 300) message = `${message.slice(0, 300)}…`;
    return message;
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
    const protocol = provider.protocol;
    const path = upstreamPath(protocol);
    const requestId = randomUUID();
    reply.header('x-buddymux-request-id', requestId);
    const started = performance.now();
    let upstreamStatus: number | undefined;
    let upstreamFormat: string | undefined;
    let outbound: ReturnType<typeof requestShape> | undefined;
    let result = 'not_sent';
    let finishReason: string | undefined;
    const report = (closedEarly: boolean) => {
      if (!diagnostic) return;
      try {
        diagnostic({
          requestId, snapshotVersion: value.version, alias: route.alias, protocol, path,
          incoming: requestShape(body as Json), outgoing: outbound,
          upstreamStatus, upstreamFormat, downstreamStatus: reply.raw.headersSent ? reply.raw.statusCode : null,
          result, finishReason, closedEarly, elapsedMs: Math.round(performance.now() - started),
        });
      } catch { /* 诊断不可影响推理请求 */ }
    };
    const abort = new AbortController();
    let timedOut = false;
    let released = false;
    let stream: Readable | undefined;
    const timeout = () => { timedOut = true; result = 'UPSTREAM_TIMEOUT'; stream?.destroy(new AppError('UPSTREAM_TIMEOUT', '上游请求超时', 504)); abort.abort(); if (reply.raw.headersSent) reply.raw.destroy(); };
    const headerTimer = setTimeout(timeout, headersTimeoutMs);
    const requestTimer = setTimeout(timeout, requestTimeoutMs);
    const entry = { abort: () => { abort.abort(); stream?.destroy(); } };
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
    if (diagnostic) {
      reply.raw.once('finish', () => report(false));
      reply.raw.once('close', () => { if (!reply.raw.writableFinished) report(true); });
    }

    try {
      const headers = new Headers(provider.credentials.headers);
      // Provider 自定义 User-Agent 优先；默认值不代表每个上游都接受。
      if (!headers.has('user-agent')) headers.set('user-agent', 'Claude-Code/2.0');
      headers.set('content-type', 'application/json');
      if (provider.credentials.apiKey) headers.set('authorization', `Bearer ${provider.credentials.apiKey}`);
      const upstreamBody = convertRequest(protocol, body as Json, route.upstreamModelId);
      if (diagnostic) outbound = requestShape(upstreamBody);
      result = 'awaiting_upstream';
      const response = await fetch(`${provider.endpoint.replace(/\/+$/, '')}${path}`, {
        method: 'POST', headers, body: JSON.stringify(upstreamBody), signal: abort.signal, redirect: 'error',
      });
      upstreamStatus = response.status;
      clearTimeout(headerTimer);
      const contentType = response.headers.get('content-type') ?? '';
      upstreamFormat = /^text\/event-stream(?:\s*;|$)/i.test(contentType) ? 'sse' : /^application\/json(?:\s*;|$)/i.test(contentType) ? 'json' : 'other';
      if (!response.ok) {
        const detail = await upstreamDetail(response, value.token, provider.credentials.apiKey, provider.credentials.headers);
        result = 'UPSTREAM_ERROR';
        release();
        return fail(reply, response.status >= 400 && response.status <= 599 ? response.status : 502, 'UPSTREAM_ERROR', detail ? `上游请求失败：${detail}` : '上游请求失败');
      }
      if (upstreamFormat === 'other' || !response.body) {
        await response.body?.cancel();
        throw new AppError('UPSTREAM_PROTOCOL_ERROR', '上游响应格式无效', 502);
      }
      const isStream = upstreamFormat === 'sse';
      // Responses 协议：非流式解析后转成 Chat 结构；流式把上游 SSE 事件流转成 Chat chunk 流。
      if (protocol === 'responses' && !isStream) {
        let payload: unknown;
        try { payload = await response.json(); }
        catch (error) { if (timedOut) throw error; throw new AppError('UPSTREAM_PROTOCOL_ERROR', '上游响应格式无效', 502); }
        const converted = convertResponse(protocol, payload, route.alias);
        if ((body as Json).stream === true) throw new AppError('UPSTREAM_PROTOCOL_ERROR', '请求了流式，但上游返回了非流式 JSON', 502);
        result = 'converted_json';
        return reply.code(response.status).type('application/json').send(converted);
      }
      if (protocol === 'responses' && (body as Json).stream !== true) {
        await response.body.cancel();
        throw new AppError('UPSTREAM_PROTOCOL_ERROR', '请求了非流式，但上游返回了 SSE', 502);
      }
      reply.code(response.status).header('content-type', contentType);
      if (isStream) reply.header('cache-control', 'no-cache').header('x-accel-buffering', 'no');
      upstreamStreaming.add(request);
      let source: ReadableStream<Uint8Array> = response.body as unknown as ReadableStream<Uint8Array>;
      if (protocol === 'responses' && isStream) source = source.pipeThrough(responsesStreamToChat(route.alias, reason => {
        finishReason = reason;
        result = 'converted_sse';
      }));
      result = protocol === 'responses' ? 'converting_sse' : 'passthrough';
      stream = Readable.fromWeb(source as unknown as Parameters<typeof Readable.fromWeb>[0]);
      stream.once('error', error => {
        result = timedOut ? 'UPSTREAM_TIMEOUT' : error instanceof AppError ? error.code : 'UPSTREAM_UNAVAILABLE';
        abort.abort(); release();
        // 首个下游字节写出后，HTTP 状态不可改写；关闭流，不补 [DONE] 或混入 JSON。
        if (reply.raw.headersSent) reply.raw.destroy();
      });
      return reply.send(stream);
    } catch (error) {
      if (diagnostic && !(error instanceof AppError)) {
        try { diagnostic({ requestId, note: 'route_exception', name: error instanceof Error ? error.name : shape(error), message: error instanceof Error ? error.message.slice(0, 100) : undefined }); } catch { /* 忽略诊断故障 */ }
      }
      const failure = timedOut ? new AppError('UPSTREAM_TIMEOUT', '上游请求超时', 504)
        : error instanceof AppError ? error : new AppError('UPSTREAM_UNAVAILABLE', '上游暂不可用', 502);
      result = failure.code;
      release();
      if (reply.raw.destroyed || reply.raw.headersSent) { reply.raw.destroy(); return; }
      return fail(reply, failure.statusCode, failure.code, failure.message);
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
