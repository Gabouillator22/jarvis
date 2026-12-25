import type { FastifyInstance } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import type { Gateway } from './gateway.js';

/** Serveur MCP « jarvis-gateway » (HTTP streamable, réponses JSON), réservé au cerveau local. */
export function mountMcp(app: FastifyInstance, gateway: Gateway, token: string) {
  const expected = Buffer.from(`Bearer ${token}`);
  app.get('/mcp', async (_req, reply) => reply.code(405).send());
  app.delete('/mcp', async (_req, reply) => reply.code(405).send());
  app.post('/mcp', async (req, reply) => {
    const given = Buffer.from(req.headers.authorization ?? '');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return reply.code(401).send({ error: 'unauthorized' });
    const msg = req.body as { id?: string | number; method?: string; params?: any };
    if (msg?.id === undefined) return reply.code(202).send();
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id, result });
    switch (msg.method) {
      case 'initialize':
        return ok({ protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'jarvis-gateway', version: '0.1.0' } });
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: gateway.list() });
      case 'tools/call': {
        const out = await gateway.call(String(msg.params?.name), msg.params?.arguments);
        return ok({ content: [{ type: 'text', text: out.text }], isError: out.isError });
      }
      default:
        return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } };
    }
  });
}
