import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '@buddymux/core/errors';

function equal(input: unknown, expected: string): boolean {
  if (typeof input !== 'string') return false;
  const actual = Buffer.from(input), target = Buffer.from(expected);
  return actual.length === target.length && timingSafeEqual(actual, target);
}
function cookie(request: FastifyRequest, cookieName: string): string | undefined {
  const values = request.headers.cookie?.split(';').map(value => value.trim()).filter(value => value.startsWith(`${cookieName}=`));
  return values?.length === 1 ? values[0].slice(cookieName.length + 1) : undefined;
}
export function createSecurity(origin: string, bootstrapToken: string) {
  const expected = new URL(origin);
  if (expected.protocol !== 'http:' || expected.hostname !== '127.0.0.1' || expected.pathname !== '/' || expected.search || expected.hash) throw new AppError('INVALID_ORIGIN', '管理地址必须是本机回环 HTTP 源');
  const cookieName = `buddymux_session_${expected.port}`;
  const session = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(32).toString('base64url');
  function checkBoundary(request: Pick<FastifyRequest, 'headers'>) {
    if (request.headers.host !== expected.host) throw new AppError('FORBIDDEN_HOST', '管理请求 Host 无效', 403);
    if (request.headers.origin !== undefined && request.headers.origin !== expected.origin) throw new AppError('FORBIDDEN_ORIGIN', '拒绝跨源管理请求', 403);
    const site = request.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') throw new AppError('FORBIDDEN_SITE', '拒绝跨站管理请求', 403);
  }
  function boundary(request: FastifyRequest, reply: FastifyReply) {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer').header('X-Content-Type-Options', 'nosniff');
    checkBoundary(request);
  }
  function authenticated(request: FastifyRequest) { return equal(cookie(request, cookieName), session); }
  function authorize(request: FastifyRequest) {
    if (!authenticated(request)) throw new AppError('UNAUTHENTICATED', '请使用命令行提供的一次性登录链接', 401);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      if (!equal(request.headers['x-csrf-token'], csrfToken)) throw new AppError('CSRF_REJECTED', '管理请求缺少有效 CSRF 校验', 403);
      // 无 Origin 的本地客户端仍必须同时持有不可读会话和独立随机 CSRF；跨站 Fetch Metadata 始终拒绝。
      if (request.headers.origin === undefined && request.headers['sec-fetch-site'] !== undefined && request.headers['sec-fetch-site'] !== 'same-origin' && request.headers['sec-fetch-site'] !== 'none') throw new AppError('CSRF_REJECTED', '拒绝跨站管理请求', 403);
    }
  }
  function exchange(request: FastifyRequest, reply: FastifyReply) {
    const bootstrap = (request.query as { bootstrap?: unknown }).bootstrap;
    if (authenticated(request)) return { csrfToken };
    // 壳适配（ADR-010）：本机桌面壳与用户同 uid、链接只落 0600 文件，令牌在服务存活期内可重复交换——
    // 壳重启/会话失效后重开管理台时幂等重建会话；服务重启会重新生成令牌并重写 login-url.txt。
    if (!equal(bootstrap, bootstrapToken)) throw new AppError('UNAUTHENTICATED', '登录链接无效，请从命令行入口或桌面托盘重新获取', 401);
    reply.header('Set-Cookie', `${cookieName}=${session}; HttpOnly; SameSite=Strict; Path=/`);
    return { csrfToken };
  }
  return { boundary, checkBoundary, authorize, exchange };
}
