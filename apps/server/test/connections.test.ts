import { describe, expect, it } from 'vitest';
import { statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { Connections } from '../src/connections.js';
import { loadConnectors } from '../src/gateway/load.js';
import { GoogleOAuth } from '../src/google-oauth.js';
import { Scheduler } from '../src/scheduler.js';
import { OpenAiStt } from '../src/speech/openai-stt.js';
import { world } from './helpers.js';

const host = 'localhost:3300';
const origin = `http://${host}`;

async function server() {
  const w = await world();
  const connections = new Connections(w.config.dataDir, w.env);
  const oauth = new GoogleOAuth(w.env, w.google.f);
  const reload = async () => w.gateway.load(await loadConnectors({ config: w.config, env: w.env, memories: w.memories, fetch: w.google.f }));
  const { app } = await buildApp({ ...w, stt: new OpenAiStt(w.config, w.costs), mcpToken: 'm', telegram: () => false, connections, oauth, reload });
  const post = (url: string, payload: unknown, headers: Record<string, string> = { origin }) => app.inject({ method: 'POST', url, headers: { host, ...headers }, payload: payload as object });
  return { ...w, app, connections, post };
}

describe('menu Connexions', () => {
  it('enregistre, active les outils et ne renvoie jamais la clé', async () => {
    const s = await server();
    expect(s.gateway.has('github')).toBe(false);
    const res = await s.post('/api/connections/github', { values: { GITHUB_TOKEN: 'ghp_secret_123' } });
    expect(res.statusCode).toBe(200);
    expect(s.gateway.has('github')).toBe(true);
    const list = await s.app.inject({ url: '/api/connections', headers: { host } });
    expect(res.body + list.body).not.toContain('ghp_secret_123');
    const file = join(s.config.dataDir, 'connections.json');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, 'utf8')).toContain('ghp_secret_123');
    await s.app.inject({ method: 'DELETE', url: '/api/connections/github', headers: { host, origin } });
    expect(s.gateway.has('github')).toBe(false);
  });

  it('refuse une autre origine, un champ inconnu et une clé Stripe secrète', async () => {
    const s = await server();
    expect((await s.post('/api/connections/github', { values: { GITHUB_TOKEN: 'x' } }, { origin: 'https://pirate.example' })).statusCode).toBe(403);
    expect((await s.post('/api/connections/github', { values: { PATH: '/tmp' } })).statusCode).toBe(400);
    expect((await s.post('/api/connections/stripe', { values: { STRIPE_RESTRICTED_KEY: 'sk_live_abc' } })).statusCode).toBe(400);
    expect(s.env.STRIPE_RESTRICTED_KEY).toBeUndefined();
  });

  it('Google : un retour sans demande est refusé, un `state` ne sert qu’une fois', async () => {
    const s = await server();
    expect((await s.app.inject({ url: '/api/oauth/google/callback?state=faux&code=c', headers: { host } })).statusCode).toBe(400);
    const { url } = (await s.post('/api/oauth/google/start', {})).json();
    expect(url).toContain(encodeURIComponent(`${origin}/api/oauth/google/callback`));
    const state = new URL(url).searchParams.get('state')!;
    const back = `/api/oauth/google/callback?state=${state}&code=c`;
    // Le faux Google ne renvoie pas de jeton : refusé, et la demande est consommée.
    expect((await s.app.inject({ url: back, headers: { host } })).body).toContain('Google a refusé');
    expect((await s.app.inject({ url: back, headers: { host } })).body).toContain('expirée');
  });
});

describe('veille', () => {
  it('ne réveille le modèle que pour du nouveau', async () => {
    const w = await world(async () => 'RIEN');
    let turns = 0;
    const submit = w.conversation.submit.bind(w.conversation);
    w.conversation.submit = (r) => { turns++; return submit(r); };
    w.gateway.read = async (name) => (name === 'gmail_search' ? [{ threadId: 't1', messages: 1 }] : null);
    const scheduler = new Scheduler(w.db, w.gateway, w.conversation, w.brain, 'UTC', [], 30);
    await scheduler.tick(new Date('2026-12-26T09:00:00Z'));
    await scheduler.tick(new Date('2026-12-26T09:31:00Z'));
    await scheduler.tick(new Date('2026-12-26T23:00:00Z'));
    expect(turns).toBe(1);
    expect(w.conversation.history()).toEqual([]);
  });
});
