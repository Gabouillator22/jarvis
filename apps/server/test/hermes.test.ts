import { expect, it } from 'vitest';
import { FallbackBrain } from '../src/brain/fallback.js';
import { HermesBrain } from '../src/brain/hermes.js';
import type { Brain } from '../src/brain/types.js';
import { world } from './helpers.js';

const sse = (...events: object[]) => new Response(events.map((e: any) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
const input = { text: 'hello', mode: 'fast' as const, history: () => 'PAST' };

it('lit le flux Hermes et enchaîne la conversation', async () => {
  const w = await world();
  w.env.HERMES_API_KEY = 'cle';
  const bodies: any[] = [];
  const brain = new HermesBrain(w.config, () => 'RULES', (async (_u: string, init: any) => {
    bodies.push(JSON.parse(init.body));
    return sse({ type: 'response.output_item.added', item: { type: 'function_call', name: 'web_search' } }, { type: 'response.output_text.delta', delta: 'Yes, ' }, { type: 'response.output_text.delta', delta: 'sir.' }, { type: 'response.completed', response: { id: 'r1' } });
  }) as typeof fetch);
  let web = 0;
  const deltas: string[] = [];
  const events = { onDelta: (t: string) => deltas.push(t), onWebSearch: () => web++ };
  expect((await brain.run(input, events, new AbortController().signal)).text).toBe('Yes, sir.');
  await brain.run(input, events, new AbortController().signal);
  expect(deltas.slice(0, 2)).toEqual(['Yes, ', 'sir.']);
  expect(web).toBe(2);
  expect(bodies[0]).toMatchObject({ input: 'PAST\n\nhello', stream: true });
  expect(bodies[1]).toMatchObject({ input: 'hello', previous_response_id: 'r1' });
});

it('bascule sur le secours seulement si rien n’a été dit', async () => {
  const make = (words: string, fail: boolean): Brain => ({
    status: () => ({ ok: !fail }), quota: () => undefined, prewarm: async () => {}, reset() {}, close() {},
    run: async (_i, e) => { if (words) e.onDelta(words); if (fail) throw new Error('panne'); return { text: words, interrupted: false }; },
  });
  const events = { onDelta: () => {}, onWebSearch: () => {} };
  const signal = new AbortController().signal;
  expect((await new FallbackBrain(make('', true), make('secours', false)).run(input, events, signal)).text).toBe('secours');
  await expect(new FallbackBrain(make('début', true), make('secours', false)).run(input, events, signal)).rejects.toThrow('panne');
});
