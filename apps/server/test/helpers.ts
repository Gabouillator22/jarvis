import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Brain, TurnEvents, TurnInput } from '../src/brain/types.js';
import { loadConfig } from '../src/config.js';
import { Conversation } from '../src/conversation.js';
import { Costs } from '../src/costs.js';
import { openDb } from '../src/db.js';
import { Gateway } from '../src/gateway/gateway.js';
import { loadConnectors } from '../src/gateway/load.js';
import { Memories } from '../src/memory.js';
import type { TextToSpeech } from '../src/speech/types.js';

export const fakeEnv = () => ({
  JARVIS_DATA_DIR: mkdtempSync(join(tmpdir(), 'jarvis-test-')),
  JARVIS_ENV_FILE: '/dev/null',
  GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test', GOOGLE_REFRESH_TOKEN: 'test',
}) as NodeJS.ProcessEnv;

/** Faux Google : enregistre chaque appel. */
export function fakeGoogle(mailText = 'Bonjour') {
  const calls: { method: string; url: string; body?: string }[] = [];
  const f = (async (input: any, init: any = {}) => {
    const url = String(input);
    calls.push({ method: init.method ?? 'GET', url, body: typeof init.body === 'string' ? init.body : undefined });
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (url.includes('oauth2')) return json({ access_token: 'x', expires_in: 3600 });
    if (url.includes('/threads/')) return json({ messages: [{ snippet: mailText, payload: { mimeType: 'text/plain', headers: [], body: { data: Buffer.from(mailText).toString('base64url') } } }] });
    return json({ id: 'fake-id' });
  }) as typeof fetch;
  const writes = () => calls.filter((c) => c.method !== 'GET' && !c.url.includes('oauth2'));
  return { f, calls, writes };
}

export type Script = (input: TurnInput, events: TurnEvents, signal: AbortSignal, gateway: Gateway) => Promise<string>;

export function fakeBrain(script: Script, gateway: () => Gateway): Brain {
  return {
    status: () => ({ ok: true, model: 'faux' }),
    quota: () => undefined,
    prewarm: async () => {},
    reset: () => {},
    close: () => {},
    run: async (input, events, signal) => {
      const text = await script(input, events, signal, gateway());
      return { text, interrupted: signal.aborted };
    },
  };
}

export function fakeTts() {
  const spoken: string[] = [];
  const tts: TextToSpeech = { ready: () => true, speak: async (text) => { spoken.push(text); return { mime: 'audio/mpeg', audio: Buffer.from(text) }; } };
  return { tts, spoken };
}

export async function world(script: Script = async () => 'ok', options: { mail?: string; env?: NodeJS.ProcessEnv; fillerDelayMs?: number } = {}) {
  const env = { ...fakeEnv(), ...options.env };
  const config = loadConfig(env);
  const db = openDb(config.dbPath, config.migrationsDir);
  const google = fakeGoogle(options.mail);
  const memories = new Memories(db);
  const gateway = new Gateway(db, await loadConnectors({ config, env, memories, fetch: google.f }));
  const costs = new Costs(db, config.prices);
  const brain = fakeBrain(script, () => gateway);
  const voice = fakeTts();
  const conversation = new Conversation(db, brain, gateway, memories, voice.tts, config.tz, options.fillerDelayMs);
  return { config, env, db, google, memories, gateway, costs, brain, conversation, ...voice };
}
