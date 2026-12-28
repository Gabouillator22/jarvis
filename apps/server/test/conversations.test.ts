import type { ServerMessage } from '@jarvis/shared';
import { expect, it } from 'vitest';
import { agents } from '../src/agents.js';
import { command } from '../src/commands.js';
import { Conversation } from '../src/conversation.js';
import { world } from './helpers.js';

const reply = (text: string) => async (_i: unknown, e: { onDelta: (t: string) => void }) => { e.onDelta(text); return text; };

it('garde les anciennes conversations et repart d’un fil neuf', async () => {
  const w = await world(reply('Very good, sir.'));
  let resets = 0;
  w.brain.reset = () => { resets++; };
  const seen: ServerMessage[] = [];
  w.conversation.on('broadcast', (m) => seen.push(m));
  await w.conversation.submit({ text: 'First topic', channel: 'text' });
  const first = w.conversation.id;
  w.conversation.start(true);
  expect(w.conversation.id).not.toBe(first);
  expect(w.conversation.history()).toEqual([]);
  expect(resets).toBe(1);
  await w.conversation.submit({ text: 'Second topic', channel: 'text' });
  expect(w.conversation.list().map((c) => c.title)).toEqual(['Second topic', 'First topic']);
  expect(w.conversation.recent(10)).toHaveLength(4);
  w.conversation.open(first);
  expect(seen.at(-1)).toMatchObject({ t: 'conversation', id: first });
  expect(w.conversation.history()[0]!.text).toBe('First topic');
  expect(() => w.conversation.open('absente')).toThrow();
  // Rouvrir la page commence une conversation neuve.
  w.conversation.start(true);
  expect(w.conversation.history()).toEqual([]);
  // Après un redémarrage, la plus récente revient.
  expect(new Conversation(w.db, w.brain, w.gateway, w.memories, w.tts, 'UTC').id).toBe(w.conversation.id);
});

it('une réponse interrompue par un changement de fil reste dans son fil', async () => {
  const w = await world((_i, e, signal) => new Promise((done) => { e.onDelta('Partial answer.'); signal.addEventListener('abort', () => done('')); }));
  const turn = w.conversation.submit({ text: 'Old one', channel: 'text' });
  await new Promise((r) => setTimeout(r, 10));
  const old = w.conversation.id;
  // Une page ouverte pendant la réponse ne la coupe pas.
  w.conversation.start(true);
  expect(w.conversation.id).toBe(old);
  w.conversation.start();
  await turn;
  expect(w.conversation.history()).toEqual([]);
  w.conversation.open(old);
  expect(w.conversation.history().map((m) => m.text)).toEqual(['Old one', 'Partial answer.']);
});

it('dit qu’il réfléchit quand la réponse tarde, jamais après avoir commencé à répondre', async () => {
  const slow = await world(async (_i, e) => { await new Promise((r) => setTimeout(r, 1350)); e.onDelta('Forty-two, sir.'); return ''; });
  const quick = await world(async (_i, e) => { e.onDelta('Forty-two, sir. '); await new Promise((r) => setTimeout(r, 1350)); return ''; });
  const ask = (w: typeof slow) => w.conversation.submit({ text: 'What is the meaning of life?', channel: 'voice', sink: () => {} });
  await Promise.all([ask(slow), ask(quick)]);
  expect(slow.spoken).toEqual(['Let me think about that.', 'Forty-two, sir.']);
  expect(quick.spoken).toEqual(['Forty-two, sir.']);
});

it('montre les sous-agents et les referme avec le tour', async () => {
  const w = await world(async (_i, e) => { e.onStep?.({ id: 's1', connector: 'subagent', phase: 'start', agent: true, label: 'Find leads' }); e.onDelta('Done.'); return ''; });
  const tools: ServerMessage[] = [];
  w.conversation.on('broadcast', (m) => m.t === 'tool' && tools.push(m));
  await w.conversation.submit({ text: 'Go', channel: 'text' });
  expect(tools).toMatchObject([{ phase: 'start', agent: true, label: 'Find leads' }, { phase: 'end', connector: 'subagent' }]);
});

it('n’affiche que les agents Hermes qui existent', async () => {
  const w = await world(undefined, { env: { JARVIS_BRAIN: 'hermes', JARVIS_AGENTS: 'edith,ghost,ultron' } });
  const f = (async (url: string) => new Response('{}', { status: url.includes('ghost') ? 404 : url.includes('ultron') ? 503 : 200 })) as typeof fetch;
  expect(await agents(w.config, f)).toEqual([{ id: 'edith', name: 'Edith', ok: true }, { id: 'ultron', name: 'Ultron', ok: false }]);
});

it('comprend « new chat » et « show me the agents »', () => {
  expect(command('Jarvis, new chat')).toBe('new');
  expect(command('Show me the agents.')).toBe('agents');
  expect(command('What did my agents do today?')).toBeUndefined();
});
