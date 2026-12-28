import type { ServerMessage } from '@jarvis/shared';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from '../src/app.js';
import { backup, restore } from '../src/backup.js';
import { Connections } from '../src/connections.js';
import { GoogleOAuth } from '../src/google-oauth.js';
import { CodexBrain } from '../src/brain/codex.js';
import { modeFor } from '../src/conversation.js';
import { openDb } from '../src/db.js';
import { Scheduler, JOBS } from '../src/scheduler.js';
import { Sentences } from '../src/sentences.js';
import { OpenAiStt } from '../src/speech/openai-stt.js';
import { Telegram } from '../src/telegram.js';
import { world } from './helpers.js';

const say = (text: string) => async (_i: unknown, events: { onDelta: (d: string) => void }) => { events.onDelta(text); return text; };

describe('voix et muet', () => {
  const reply = 'Tu as trois relances à faire. La première est Paul.\n---\nDétail qui reste à l’écran.';
  const run = async (muted: boolean) => {
    const w = await world(say(reply));
    const audio: ServerMessage[] = [];
    await w.conversation.submit({ text: 'Qui je relance ?', channel: 'voice', sink: (m) => audio.push(m), muted: () => muted });
    return { ...w, audio };
  };
  it('parle phrase par phrase et laisse le détail à l’écran', async () => {
    const { spoken, audio, conversation } = await run(false);
    expect(spoken).toEqual(['Tu as trois relances à faire.', 'La première est Paul.']);
    expect(audio.map((a) => (a as { seq: number }).seq)).toEqual([0, 1]);
    const saved = conversation.history().at(-1)!;
    expect(saved.text).toContain('Détail');
    expect(Object.keys(saved.latency!)).toEqual(expect.arrayContaining(['firstToken', 'firstSentence', 'ttsFirst', 'total']));
  });
  it('en muet : réponse écrite, aucun appel TTS', async () => {
    const { spoken, audio, conversation } = await run(true);
    expect(spoken).toEqual([]);
    expect(audio).toEqual([]);
    expect(conversation.history().at(-1)!.text).toContain('relances');
  });
  it('ne coupe pas les décimales', () => {
    const s = new Sentences();
    expect([...s.push('Le total est 3.5 milliers d’euros. Voi'), ...s.flush()]).toEqual(['Le total est 3.5 milliers d’euros.', 'Voi']);
  });
  it('dit une phrase vraie quand un outil traîne', async () => {
    const w = await world(async (_i, events, _s, g) => {
      await g.call('calendar_events', { from: '2026-12-25T00:00:00Z', to: '2026-12-26T00:00:00Z' });
      events.onDelta('Rien aujourd’hui sur ton agenda.');
      return '';
    }, { fillerDelayMs: 0 });
    const real = w.gateway.connectors.find((c) => c.id === 'calendar')!.tools.find((t) => t.name === 'calendar_events')!;
    const run = real.run;
    real.run = async (a) => { await new Promise((r) => setTimeout(r, 30)); return run(a); };
    await w.conversation.submit({ text: 'Et demain ?', channel: 'voice', sink: () => {} });
    expect(w.spoken).toEqual(['Checking your calendar.', 'Rien aujourd’hui sur ton agenda.']);
  });
  it('accuse réception tout de suite quand il faut consulter un outil', async () => {
    const w = await world(async (_i, events) => { events.onDelta('Two meetings, sir.'); return ''; });
    await w.conversation.submit({ text: 'What is on my calendar today?', channel: 'voice', sink: () => {} });
    expect(w.spoken).toEqual(['Let me look at your calendar.', 'Two meetings, sir.']);
    w.spoken.length = 0;
    await w.conversation.submit({ text: 'What is on my calendar today?', channel: 'text', sink: () => {} });
    expect(w.spoken).toEqual(['Two meetings, sir.']);
  });
  it('choisit le modèle long pour rédiger', () => {
    expect(modeFor('Rédige la relance pour Paul')).toBe('deep');
    expect(modeFor('Qui je relance ?')).toBe('fast');
  });
});

describe('un seul fil', () => {
  it('une nouvelle demande interrompt la précédente, tout reste dans le même fil', async () => {
    const w = await world(async (input, events, signal) => {
      if (input.text.endsWith('long')) await new Promise((r) => signal.addEventListener('abort', r));
      events.onDelta('ok.');
      return 'ok.';
    });
    const first = w.conversation.submit({ text: 'long', channel: 'voice' });
    await new Promise((r) => setTimeout(r, 10));
    await w.conversation.submit({ text: 'court', channel: 'telegram' });
    await first;
    const history = w.conversation.history();
    expect(history.map((m) => `${m.role}:${m.channel}`)).toEqual(['user:voice', 'assistant:voice', 'user:telegram', 'assistant:telegram']);
    expect(history[1]!.interrupted).toBe(true);
  });
});

describe('cerveau app-server', () => {
  const make = async () => {
    const { config } = await world(undefined, { env: { OPENAI_API_KEY: 'sk-test' } });
    return new CodexBrain({ config, mcpUrl: 'http://127.0.0.1:1/mcp', mcpToken: 't', instructions: () => 'i', command: join(import.meta.dirname, 'fake-app-server.mjs') });
  };
  const turn = (brain: CodexBrain, text: string, signal = new AbortController().signal) => brain.run({ text, mode: 'deep', history: () => '' }, { onDelta: () => {}, onWebSearch: () => {} }, signal);

  it('prend un modèle listé, sans donner les secrets au cerveau', async () => {
    const brain = await make();
    const { text } = await turn(brain, 'salut');
    // gpt-6-astra absent de la liste : repli ; seul le jeton de la gateway est transmis.
    expect(text).toBe('gpt-5.6-luna|medium|JARVIS_MCP_TOKEN');
    expect(brain.quota()).toMatchObject({ fiveHourPct: 4, weekPct: 29 });
    brain.close();
  });
  it('s’interrompt immédiatement', async () => {
    const brain = await make();
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 150);
    const started = Date.now();
    expect((await turn(brain, 'lent', abort.signal)).interrupted).toBe(true);
    expect(Date.now() - started).toBeLessThan(2000);
    brain.close();
  });
});

describe('page : accès', () => {
  it('origine, hôte, code d’accès, MCP protégé', async () => {
    const w = await world(undefined, { env: { JARVIS_ACCESS_CODE: 'code-secret-de-test', JARVIS_PORT: '3399' } });
    const { app } = await buildApp({ ...w, stt: new OpenAiStt(w.config, w.costs), mcpToken: 'm', telegram: () => false, connections: new Connections(w.config.dataDir, w.env), oauth: new GoogleOAuth(w.env), reload: async () => {} });
    await app.listen({ host: '127.0.0.1', port: 3399 });
    const origin = 'http://localhost:3399';
    const open = (headers: Record<string, string>) => new Promise<string>((resolve) => {
      const ws = new WebSocket('ws://127.0.0.1:3399/ws', { headers });
      ws.on('message', (d) => { resolve(JSON.parse(String(d)).t); ws.close(); });
      ws.on('error', (e) => resolve(e.message.replace('Unexpected server response: ', '')));
    });
    expect(await open({ origin: 'https://pirate.example' })).toBe('403');
    expect(await open({ origin })).toBe('401');
    const bad = await app.inject({ method: 'POST', url: '/api/login', headers: { host: 'localhost:3399', origin }, payload: { code: 'faux' } });
    expect(bad.statusCode).toBe(401);
    const good = await app.inject({ method: 'POST', url: '/api/login', headers: { host: 'localhost:3399', origin }, payload: { code: 'code-secret-de-test' } });
    expect(await open({ origin, cookie: String(good.headers['set-cookie']).split(';')[0]! })).toBe('snapshot');
    expect((await app.inject({ url: '/api/health', headers: { host: 'rebind.example' } })).statusCode).toBe(421);
    expect((await app.inject({ method: 'POST', url: '/mcp', headers: { host: 'localhost:3399' }, payload: {} })).statusCode).toBe(401);
    const proxied = await app.inject({ method: 'POST', url: '/mcp', headers: { host: 'localhost:3399', authorization: 'Bearer m', 'x-forwarded-for': '100.1.1.1' }, payload: {} });
    expect(proxied.statusCode).toBe(404);
    const tools = await app.inject({ method: 'POST', url: '/mcp', headers: { host: 'localhost:3399', authorization: 'Bearer m' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect(tools.json().result.tools.map((t: { name: string }) => t.name)).toContain('gmail_send');
    await app.close();
  });
});

describe('Telegram', () => {
  const setup = async () => {
    const w = await world(say('Reçu.'));
    const sent: { method: string; body: any }[] = [];
    const bot = new Telegram({
      token: 'T', ownerId: '42', conversation: w.conversation, gateway: w.gateway, pageOpen: () => false,
      fetch: (async (url: string, init: any) => { sent.push({ method: url.split('/').at(-1)!, body: JSON.parse(init.body) }); return new Response('{"ok":true,"result":[]}'); }) as typeof fetch,
    });
    return { ...w, bot, sent };
  };
  const msg = (from: number) => ({ message: { from: { id: from }, chat: { type: 'private' }, text: 'salut' } });

  it('ignore tout autre identifiant', async () => {
    const { bot, sent, conversation } = await setup();
    await bot.handle(msg(666));
    expect(sent).toEqual([]);
    expect(conversation.history()).toEqual([]);
    await bot.handle(msg(42));
    expect(sent.at(-1)!.body.text).toBe('Reçu.');
  });
  it('valide par un bouton lié à l’empreinte, une seule fois', async () => {
    const { bot, sent, gateway, google } = await setup();
    await gateway.call('gmail_send', { to: ['paul@agence.fr'], subject: 'S', body: 'Texte exact' });
    const action = gateway.actions()[0]!;
    await bot.card(action);
    expect(sent[0]!.body.text).toContain('Texte exact');
    const button = sent[0]!.body.reply_markup.inline_keyboard[0][0].callback_data;
    expect(Buffer.byteLength(button)).toBeLessThanOrEqual(64);
    const press = (from: number) => bot.handle({ callback_query: { id: 'c', from: { id: from }, data: button } });
    await press(666);
    expect(gateway.get(action.id)!.status).toBe('proposed');
    gateway.edit(action.id, { to: ['paul@agence.fr'], subject: 'S', body: 'Changé' });
    await press(42);
    expect(google.writes()).toHaveLength(0);
    await bot.card(gateway.get(action.id)!);
    const fresh = sent.filter((s) => s.body.reply_markup).at(-1)!.body.reply_markup.inline_keyboard[0][0].callback_data;
    await Promise.all([1, 2].map(() => bot.handle({ callback_query: { id: 'c', from: { id: 42 }, data: fresh } })));
    expect(google.writes()).toHaveLength(1);
  });
});

describe('planificateur et coûts', () => {
  it('une fois par jour, un seul appel modèle, rien au-dessus de 80 % de quota', async () => {
    let calls = 0;
    const w = await world(async (_i, events) => { calls++; events.onDelta('Voici le brief.'); return ''; });
    const at8 = new Date('2026-12-28T01:05:00Z'); // 08:05 à Bangkok
    const jobs = JOBS.filter((j) => j.name === 'brief');
    const scheduler = new Scheduler(w.db, w.gateway, w.conversation, { ...w.brain, quota: () => undefined }, 'Asia/Bangkok', jobs);
    await scheduler.tick(at8);
    await scheduler.tick(at8);
    expect(calls).toBe(1);
    const busy = new Scheduler(w.db, w.gateway, w.conversation, { ...w.brain, quota: () => ({ fiveHourPct: 85, weekPct: 10 }) }, 'Asia/Bangkok', jobs);
    await busy.tick(new Date('2026-12-29T01:05:00Z'));
    expect(calls).toBe(1);
  });
  it('plafond API : à 100 %, aucun appel payant ne part', async () => {
    const w = await world(undefined, { env: { OPENAI_API_KEY: 'k' } });
    let sent = 0;
    const stt = new OpenAiStt(w.config, w.costs, (async () => { sent++; return new Response('{"text":"salut"}'); }) as unknown as typeof fetch);
    const wav = Buffer.alloc(44 + 32_000 * 3);
    expect(await stt.transcribe(wav)).toBe('salut');
    w.costs.add('openai', 'x', 1, 4);
    await expect(stt.transcribe(wav)).rejects.toThrow('Plafond');
    expect(sent).toBe(1);
  });
});

it('sauvegarde chiffrée, 14 conservées, restauration', async () => {
  const w = await world();
  w.memories.add('Fait à restaurer', 'fait', 'test');
  writeFileSync(w.config.profilePath, 'profil');
  const out = join(w.config.dataDir, 'backups');
  let last = '';
  for (let d = 1; d <= 16; d++) last = backup(w.config.dataDir, out, 'phrase-secrete-de-test', new Date(Date.UTC(2026, 0, d)));
  expect(readdirSync(out)).toHaveLength(14);
  expect(readFileSync(last).includes('Fait à restaurer')).toBe(false);
  const target = join(w.config.dataDir, 'restored');
  expect(() => restore(last, target, 'mauvaise-phrase-secrete')).toThrow();
  const db = openDb(restore(last, target, 'phrase-secrete-de-test'), w.config.migrationsDir);
  expect(db.prepare('select content from memories').get()!.content).toBe('Fait à restaurer');
  expect(readFileSync(join(target, 'PROFILE.md'), 'utf8')).toBe('profil');
});
