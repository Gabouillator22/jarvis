import assert from 'node:assert';
import { describe, it } from 'vitest';
import factory from '../src/gateway/connectors/agents.js';
import type { ConnectorDeps } from '../src/gateway/types.js';

const sse = (text: string) => new Response([
  `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: text })}`,
  `data: ${JSON.stringify({ type: 'response.completed', response: { id: 'r1' } })}`, '',
].join('\n'));

const setup = (reply: () => Promise<Response>, extra: Partial<ConnectorDeps> = {}, env: Record<string, string> = {}) => {
  const calls: { url: string; auth: string; body: any }[] = [];
  const deps = {
    config: { brain: 'hermes', env: {} }, env: { HERMES_API_KEY: 'jarvis-test', ...env },
    fetch: (async (url: any, init: any) => { calls.push({ url: String(url), auth: init.headers.authorization, body: JSON.parse(init.body) }); return reply(); }) as typeof fetch,
    ...extra,
  } as unknown as ConnectorDeps;
  const tool = factory(deps).tools.find((t) => t.name === 'agent_ask')!;
  return { calls, tool };
};

describe('agent_ask', () => {
  it('appelle le bon profil avec sa clé et suit le fil', async () => {
    const { calls, tool } = setup(async () => sse('Done.'), {}, { JARVIS_AGENT_KEY_FRIDAY: 'friday-test' });
    const out = await tool.run({ agent: 'friday', message: 'status?' });
    assert.equal((out.data as any).reponse, 'Friday : Done.');
    await tool.run({ agent: 'friday', message: 'and now?' });
    assert.ok(calls[0]!.url.endsWith('/p/friday/v1/responses'));
    assert.equal(calls[0]!.auth, 'Bearer friday-test');
    assert.equal(calls[1]!.body.previous_response_id, 'r1');
  });

  it('refuse un agent inconnu', () => {
    const { tool } = setup(async () => sse(''));
    assert.equal(tool.input.safeParse({ agent: 'jarvis', message: 'x' }).success, false);
    assert.equal(tool.input.safeParse({ agent: '../default', message: 'x' }).success, false);
  });

  it('rend la main si l’agent est long, puis annonce la réponse', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let announce!: (t: string) => void;
    const told = new Promise<string>((r) => { announce = r; });
    const { tool } = setup(async () => { await gate; return sse('Built.'); }, { agentWaitMs: 5, tell: (t) => announce(t) });
    const out = await tool.run({ agent: 'ultron', message: 'build' });
    assert.ok((out.data as any).etat);
    release();
    assert.equal(await told, 'Ultron : Built.');
  });
});
