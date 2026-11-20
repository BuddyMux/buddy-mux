import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

export async function createMockUpstream() {
  const server = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.method === 'GET' && request.url === '/v1/models') {
      response.end(JSON.stringify({ object: 'list', data: [
        { id: 'gpt-6.2-sol', object: 'model' },
        { id: 'demo/tool-model', object: 'model', capabilities: { tools: true } },
        { id: 'gpt-4o', object: 'model', capabilities: { tools: false } },
      ] })); return;
    }
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404); response.end(JSON.stringify({ error: { message: '演示接口不存在' } })); return;
    }
    try {
      let text = '';
      for await (const chunk of request) {
        text += chunk.toString();
        if (Buffer.byteLength(text) > 1_048_576) { response.writeHead(413); response.end('{}'); return; }
      }
      const body = JSON.parse(text);
      const id = `chatcmpl-demo-${randomUUID()}`;
      const tools = Array.isArray(body.tools) && body.tools.length > 0 && body.tool_choice !== 'none';
      const name = body.tools?.[0]?.function?.name;
      const toolCalls = tools && typeof name === 'string' ? [{ id: 'call_demo', type: 'function', function: { name, arguments: '{}' } }] : undefined;
      const content = '这是 BuddyMux 隔离演示响应，未请求真实上游。能力仅为样例，不代表真实模型能力。';
      if (body.stream) {
        response.setHeader('Content-Type', 'text/event-stream');
        const delta = toolCalls ? { role: 'assistant', tool_calls: toolCalls.map((call, index) => ({ index, ...call })) } : { role: 'assistant', content };
        response.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
        response.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: {}, finish_reason: toolCalls ? 'tool_calls' : 'stop' }] })}\n\n`);
        response.end('data: [DONE]\n\n'); return;
      }
      response.end(JSON.stringify({ id, object: 'chat.completion', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: toolCalls ? null : content, ...(toolCalls ? { tool_calls: toolCalls } : {}) }, finish_reason: toolCalls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }));
    } catch { if (!response.writableEnded) { response.writeHead(400); response.end(JSON.stringify({ error: { message: '演示请求格式无效' } })); } }
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); }); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('演示服务初始化失败');
  let closed = false;
  return {
    endpoint: `http://127.0.0.1:${address.port}/v1`,
    async close() {
      if (closed) return; closed = true;
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}
