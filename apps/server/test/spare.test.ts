import { expect, it } from 'vitest';
import { FallbackBrain } from '../src/brain/fallback.js';
import { HermesBrain } from '../src/brain/hermes.js';
import { SpareBrain } from '../src/brain/spare.js';
import type { Brain } from '../src/brain/types.js';
import { world } from './helpers.js';

const sse = (...deltas: object[]) => new Response(deltas.map((delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`).join('') + 'data: [DONE]\n\n');
const input = { text: '<contexte>\nagenda mail\n</contexte>\n\nWhat is on my calendar today?', mode: 'fast' as const, history: () => '' };
const signal = () => new AbortController().signal;

it('appelle les outils par la gateway, avec la même personnalité et une liste réduite', async () => {
  const w = await world();
  w.env.GROQ_API_KEY = 'gsk_test';
  const bodies: any[] = [];
  const brain = new SpareBrain(w.config, w.gateway, () => 'PERSONA', (async (_u: string, init: any) => {
    bodies.push(JSON.parse(init.body));
    return bodies.length === 1
      ? sse({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'calendar_events', arguments: '{"from":"2026-12-27T00:00:00Z",' } }] }, { tool_calls: [{ index: 0, function: { arguments: '"to":"2026-12-28T00:00:00Z"}' } }] })
      : sse({ content: 'Nothing today, ' }, { content: 'sir.' });
  }) as typeof fetch);
  const used: string[] = [];
  w.gateway.on('tool', (e) => used.push(`${e.tool}:${e.phase}`));
  const out = await brain.run(input, { onDelta: () => {}, onWebSearch: () => {} }, signal());
  expect(out.text).toBe('Nothing today, sir.');
  expect(used).toEqual(['calendar_events:start', 'calendar_events:end']);
  expect(bodies[0].messages[0].content).toContain('PERSONA');
  const names = bodies[0].tools.map((t: any) => t.function.name);
  expect(names).toContain('calendar_events');
  expect(names.some((n: string) => n.startsWith('gmail'))).toBe(false);
  expect(bodies[1].messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1' });
});

it('sans clé, l’erreur du cerveau principal est conservée ; avec clé, le secours répond', async () => {
  const w = await world();
  const dead: Brain = { status: () => ({ ok: false }), quota: () => undefined, prewarm: async () => {}, reset() {}, close() {}, run: async () => { throw new Error('usage limit'); } };
  const spare = new SpareBrain(w.config, w.gateway, () => '', (async () => sse({ content: 'Still with you.' })) as typeof fetch);
  const brain = new FallbackBrain(dead, spare);
  const events = { onDelta: () => {}, onWebSearch: () => {} };
  await expect(brain.run(input, events, signal())).rejects.toThrow('usage limit');
  w.env.GROQ_API_KEY = 'gsk_test';
  expect((await brain.run(input, events, signal())).text).toBe('Still with you.');
  expect(brain.status().model).toContain('secours');
});

it('une erreur de quota qu’Hermes renvoie comme réponse n’est jamais dite : Groq répond, et reste en tête cinq minutes', async () => {
  const w = await world();
  Object.assign(w.env, { GROQ_API_KEY: 'gsk_test', HERMES_API_KEY: 'cle' });
  const quota = 'ChatGPT or Codex Subscription rate-limited every one of 3 attempts — its usage limit resets in ~2h. Send /retry after that.\n\nProvider said: HTTP 429: The usage limit has been reached';
  const events = (name: string) => `data: ${JSON.stringify(name === 'delta' ? { type: 'response.output_text.delta', delta: quota } : { type: 'response.failed', response: { error: { message: 'HTTP 429' } } })}\n\n`;
  for (const last of ['failed', 'completed']) {
    let asked = 0;
    const hermes = new HermesBrain(w.config, () => '', (async () => {
      asked++;
      return new Response(events('delta') + (last === 'failed' ? events('failed') : `data: ${JSON.stringify({ type: 'response.completed', response: { id: 'r' } })}\n\n`));
    }) as typeof fetch);
    const brain = new FallbackBrain(hermes, new SpareBrain(w.config, w.gateway, () => '', (async () => sse({ content: 'Groq here.' })) as typeof fetch));
    const heard: string[] = [];
    const listen = { onDelta: (t: string) => heard.push(t), onWebSearch: () => {} };
    await brain.run(input, listen, signal());
    await brain.run(input, listen, signal());
    expect(heard).toEqual(['Groq here.', 'Groq here.']);
    expect(asked).toBe(1);
  }
});

it('cherche sur le web en n’envoyant que la question, et garde « my … » pour les comptes', async () => {
  const w = await world(undefined, { env: { NOTION_TOKEN: 'test' } });
  w.env.GROQ_API_KEY = 'gsk_test';
  const bodies: any[] = [];
  const brain = new SpareBrain(w.config, w.gateway, () => 'PROFIL PRIVÉ', (async (_u: string, init: any) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    return body.stream ? sse({ content: 'From Notion.' }) : Response.json({ choices: [{ message: { content: 'Rain in Bangkok【2†L1-L4】, sir.' } }] });
  }) as typeof fetch);
  let web = 0;
  const events = { onDelta: () => {}, onWebSearch: () => web++ };
  const ask = (text: string) => brain.run({ ...input, text, history: () => 'SECRET' }, events, signal());
  expect((await ask('What is the weather in Bangkok?')).text).toBe('Rain in Bangkok, sir.');
  expect(web).toBe(1);
  expect(bodies[0].tools).toEqual([{ type: 'browser_search' }]);
  expect(JSON.stringify(bodies[0])).not.toMatch(/PRIVÉ|SECRET/);
  await ask('Search for La Forge in my Notion');
  expect(web).toBe(1);
  expect(bodies[1].tools.map((t: any) => t.function?.name)).toContain('notion_search');
});
