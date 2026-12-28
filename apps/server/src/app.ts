import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import type { ClientMessage, Dashboard, ServerMessage, Status } from '@jarvis/shared';
import Fastify, { type FastifyRequest } from 'fastify';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { agents } from './agents.js';
import type { Brain } from './brain/types.js';
import { command } from './commands.js';
import type { Initiatives } from './initiative.js';
import type { MacHub } from './mac.js';
import type { Config } from './config.js';
import type { Connections } from './connections.js';
import type { GoogleOAuth } from './google-oauth.js';
import type { Conversation } from './conversation.js';
import type { Costs } from './costs.js';
import { dashboard } from './dashboard.js';
import type { Gateway } from './gateway/gateway.js';
import { mountMcp } from './gateway/mcp.js';
import type { Memories } from './memory.js';
import type { SpeechToText, TextToSpeech } from './speech/types.js';

export interface AppDeps {
  config: Config;
  brain: Brain;
  conversation: Conversation;
  gateway: Gateway;
  memories: Memories;
  costs: Costs;
  stt: SpeechToText;
  tts: TextToSpeech;
  mcpToken: string;
  telegram: () => boolean;
  connections: Connections;
  oauth: GoogleOAuth;
  /** Recharge connecteurs, Telegram et cerveau après un changement de clé. */
  reload: () => Promise<void>;
  mac?: MacHub;
  initiative?: Initiatives;
}

const clientMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('text'), text: z.string().trim().min(1).max(8000), voice: z.boolean().optional() }),
  z.object({ t: z.literal('wake') }),
  z.object({ t: z.literal('interrupt') }),
  z.object({ t: z.literal('mute'), value: z.boolean() }),
  z.object({ t: z.literal('voice'), local: z.boolean() }),
  z.object({ t: z.literal('approve'), id: z.string(), hash: z.string() }),
  z.object({ t: z.literal('reject'), id: z.string() }),
  z.object({ t: z.literal('edit'), id: z.string(), args: z.record(z.string(), z.unknown()) }),
  z.object({ t: z.literal('undo'), id: z.string() }),
  z.object({ t: z.literal('forget'), id: z.number().int() }),
  z.object({ t: z.literal('visible'), value: z.boolean() }),
  z.object({ t: z.literal('new_chat'), auto: z.boolean().optional() }),
  z.object({ t: z.literal('open_chat'), id: z.string().max(60) }),
  z.object({ t: z.literal('audio_started'), messageId: z.string(), ms: z.number().min(0).max(120_000) }),
]);

/** Le début de l'énoncé peut contenir la fin du mot d'éveil. */
export const withoutWake = (text: string) => text.replace(/^\s*(?:(?:hey|h[ée]|eh|et|ok)[\s,]+)?(?:d?jarvis|djarvis|jarvi|jervis|javis)\b[\s,.!?…]*/i, '').trim();

export async function buildApp(d: AppDeps) {
  const { config } = d;
  const app = Fastify({ logger: false, bodyLimit: 200_000 });
  const clients = new Set<(m: ServerMessage) => void>();
  const visible = new Set<unknown>();
  const broadcast = (m: ServerMessage) => clients.forEach((send) => send(m));
  const hosts = new Set([...config.origins.map((o) => new URL(o).host), `127.0.0.1:${config.port}`, `localhost:${config.port}`]);
  let board: Dashboard = { updatedAt: new Date(0).toISOString(), priorities: [] };

  const status = (): Status => ({
    brain: d.brain.status(),
    stt: d.stt.ready(),
    tts: d.tts.ready() ? d.tts.name ?? 'elevenlabs' : 'browser',
    ttsNotice: d.tts.notice,
    telegram: d.telegram(),
    live: false,
    quota: d.brain.quota(),
    cost: { monthUsd: d.costs.monthUsd(), capUsd: config.prices.apiCapUsd, ttsChars: d.costs.ttsChars(), ttsCharCap: config.prices.ttsCharCapPerMonth },
    connectors: d.gateway.statuses(),
  });
  const pushStatus = () => broadcast({ t: 'status', status: status() });
  let refreshing: Promise<void> | undefined;
  const refreshBoard = (maxAgeMs = 5 * 60_000) => {
    if (Date.now() - new Date(board.updatedAt).getTime() < maxAgeMs) return;
    refreshing ??= dashboard(d.gateway, config.tz).then((b) => { board = b; broadcast({ t: 'dashboard', dashboard: b }); }).finally(() => { refreshing = undefined; });
  };

  d.conversation.on('broadcast', (m: ServerMessage) => {
    broadcast(m);
    if (m.t === 'message' && m.message.role === 'assistant') { pushStatus(); refreshBoard(30_000); }
  });
  d.conversation.on('tts_fallback', pushStatus);
  d.gateway.on('action', (action) => {
    broadcast({ t: 'action', action });
    broadcast({ t: 'memories', memories: d.memories.list() });
    if (action.tool === 'profile_save') d.brain.reset();
  });
  d.gateway.on('health', pushStatus);

  // Accès : un code saisi une fois, pour que les autres programmes de la machine ne puissent pas valider à la place de Gabriel.
  const cookieValue = () => createHmac('sha256', config.accessCode!).update('jarvis-session').digest('hex');
  const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const authed = (req: FastifyRequest) => {
    if (!config.accessCode) return true;
    const value = /(?:^|;\s*)jarvis=([0-9a-f]+)/.exec(req.headers.cookie ?? '')?.[1];
    return Boolean(value && same(value, cookieValue()));
  };
  const originOk = (req: FastifyRequest) => Boolean(req.headers.origin && config.origins.includes(req.headers.origin));

  // Protection contre le DNS rebinding.
  app.addHook('onRequest', async (req, reply) => {
    if (!hosts.has(req.headers.host ?? '')) return reply.code(421).send({ error: 'hôte non autorisé' });
    // La gateway MCP ne passe jamais par le proxy du tailnet.
    if (req.url.startsWith('/mcp') && req.headers['x-forwarded-for']) return reply.code(404).send();
    reply.header('x-content-type-options', 'nosniff').header('referrer-policy', 'no-referrer').header('x-frame-options', 'DENY')
      .header('content-security-policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co; frame-ancestors 'none'");
  });

  app.get('/api/health', async () => ({ ok: true, brain: d.brain.status().ok }));
  app.get('/api/session', async (req) => ({ authed: authed(req) }));
  let attempts: number[] = [];
  app.post('/api/login', async (req, reply) => {
    if (!originOk(req)) return reply.code(403).send({ error: 'origine refusée' });
    attempts = attempts.filter((t) => t > Date.now() - 60_000);
    if (attempts.length >= 5) return reply.code(429).send({ error: 'trop d’essais, attends une minute' });
    attempts.push(Date.now());
    const code = String((req.body as any)?.code ?? '');
    if (!config.accessCode || !same(createHmac('sha256', code).update('jarvis-session').digest('hex'), cookieValue())) return reply.code(401).send({ error: 'code refusé' });
    const secure = req.headers.origin!.startsWith('https:') ? '; Secure' : '';
    reply.header('set-cookie', `jarvis=${cookieValue()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure}`);
    return { ok: true };
  });

  // Menu Connexions : les clés entrent, aucune ne ressort.
  const apply = () => d.reload().then(pushStatus).catch((e: Error) => console.error(`Rechargement : ${e.message}`));
  const guarded = async (req: FastifyRequest, reply: any) => {
    if (!originOk(req)) return reply.code(403).send({ error: 'origine refusée' });
    if (!authed(req)) return reply.code(401).send({ error: 'non autorisé' });
  };
  const view = () => ({ connections: d.connections.list(), connectors: d.gateway.statuses() });
  app.get('/api/connections', async (req, reply) => (authed(req) ? view() : reply.code(401).send({ error: 'non autorisé' })));
  app.post<{ Params: { id: string } }>('/api/connections/:id', { preHandler: guarded }, async (req, reply) => {
    const values = z.record(z.string(), z.string()).safeParse((req.body as any)?.values);
    try {
      if (!values.success) throw new Error('Valeurs invalides');
      d.connections.set(req.params.id, values.data);
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
    await apply();
    return view();
  });
  app.delete<{ Params: { id: string } }>('/api/connections/:id', { preHandler: guarded }, async (req, reply) => {
    try { d.connections.remove(req.params.id); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    await apply();
    return view();
  });
  app.get('/api/conversations', async (req, reply) => (authed(req) ? { conversations: d.conversation.list() } : reply.code(401).send({ error: 'non autorisé' })));
  app.get('/api/agents', async (req, reply) => (authed(req) ? { agents: await agents(config) } : reply.code(401).send({ error: 'non autorisé' })));
  // Initiative : ce que Jarvis aurait dit, à noter par Gabriel.
  const initiative = () => d.initiative!.view();
  app.get('/api/initiative', async (req, reply) => {
    if (!authed(req)) return reply.code(401).send({ error: 'non autorisé' });
    return d.initiative ? initiative() : reply.code(404).send({ error: 'indisponible' });
  });
  app.post('/api/initiative/look', { preHandler: guarded }, async (_req, reply) => {
    try { await d.initiative!.look(); return initiative(); } catch (e) { return reply.code(502).send({ error: (e as Error).message }); }
  });
  app.post<{ Params: { id: string } }>('/api/initiative/ideas/:id', { preHandler: guarded }, async (req, reply) => {
    const outcome = z.enum(['yes', 'no']).nullable().safeParse((req.body as any)?.outcome);
    if (!outcome.success) return reply.code(400).send({ error: 'Valeur invalide' });
    d.initiative!.rate(Number(req.params.id), outcome.data);
    return initiative();
  });
  app.delete<{ Params: { id: string } }>('/api/initiative/notes/:id', { preHandler: guarded }, async (req) => {
    d.initiative!.forgetNote(Number(req.params.id));
    return initiative();
  });

  // Choix de la voix : écoute puis sélection, la clé reste sur le serveur.
  app.get('/api/voices', async (req, reply) => {
    if (!authed(req)) return reply.code(401).send({ error: 'non autorisé' });
    if (!config.env.ELEVENLABS_API_KEY || !d.tts.voices) return { voices: [] };
    try { return { voices: await d.tts.voices(), current: d.tts.voiceId?.() }; } catch (e) { return reply.code(502).send({ error: (e as Error).message }); }
  });
  app.post<{ Params: { id: string } }>('/api/voices/:id/preview', { preHandler: guarded }, async (req, reply) => {
    if (!/^\w+$/.test(req.params.id)) return reply.code(400).send({ error: 'Voix inconnue' });
    try {
      const { mime, audio } = await d.tts.speak('Bonjour Gabriel. Trois relances ce matin, et une seule est urgente. Je commence ?', AbortSignal.timeout(20_000), { voice: req.params.id });
      return reply.type(mime).send(audio);
    } catch (e) { return reply.code(502).send({ error: (e as Error).message }); }
  });
  app.post<{ Params: { id: string } }>('/api/voices/:id/select', { preHandler: guarded }, async (req, reply) => {
    try { d.connections.set('elevenlabs', { ELEVENLABS_VOICE_ID: req.params.id }); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    pushStatus();
    return { current: req.params.id };
  });
  app.post('/api/oauth/google/start', { preHandler: guarded }, async (req, reply) => {
    try { return { url: d.oauth.start(req.headers.origin!) }; } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });
  // Retour de Google : navigation sans Origin, protégée par le `state` à usage unique.
  app.get<{ Querystring: { state?: string; code?: string } }>('/api/oauth/google/callback', async (req, reply) => {
    try {
      d.connections.setToken('GOOGLE_REFRESH_TOKEN', await d.oauth.finish(String(req.query.state ?? ''), String(req.query.code ?? '')));
    } catch (e) {
      return reply.code(400).type('text/plain; charset=utf-8').send((e as Error).message);
    }
    await apply();
    return reply.redirect('/?connexions=1');
  });

  mountMcp(app, d.gateway, d.mcpToken);
  app.get('/api/mac', async (req, reply) => {
    if (!authed(req)) return reply.code(401).send({ error: 'non autorisé' });
    if (!d.mac) return { connected: false, command: '' };
    const url = config.origins.find((o) => o.startsWith('https:')) ?? config.origins[0]!;
    return { connected: d.mac.connected(), command: `curl -fsS ${url}/companion.mjs -o ~/jarvis-companion.mjs && JARVIS_URL=${url} JARVIS_TOKEN=${d.mac.token} node ~/jarvis-companion.mjs` };
  });

  await app.register(websocket, { options: { maxPayload: 3_000_000 } });
  app.get('/ws', {
    websocket: true,
    preValidation: async (req, reply) => {
      if (!originOk(req)) return reply.code(403).send({ error: 'origine refusée' });
      if (!authed(req)) return reply.code(401).send({ error: 'non autorisé' });
    },
  }, (socket) => {
    let muted = false;
    let localVoice = false;
    const send = (m: ServerMessage) => { if (socket.readyState === 1) socket.send(JSON.stringify(m)); };
    clients.add(send);
    socket.on('close', () => { clients.delete(send); visible.delete(send); });
    send({ t: 'snapshot', conversationId: d.conversation.id, messages: d.conversation.history(), actions: d.gateway.actions(), memories: d.memories.list(), status: status(), dashboard: board, state: d.conversation.getState() });
    refreshBoard();
    // Fil préchauffé dès l'ouverture de la page.
    d.brain.prewarm().then(pushStatus).catch(pushStatus);

    const turn = async (text: string, channel: 'voice' | 'text', latency?: Record<string, number>) => {
      const name = command(text);
      if (name) {
        if (!['orb', 'chat', 'agents'].includes(name)) d.conversation.interrupt();
        if (name === 'new') d.conversation.start();
        send({ t: 'command', name });
        return send({ t: 'state', state: 'idle' });
      }
      await d.conversation.submit({ text, channel, latency, sink: send, muted: () => muted, localVoice: () => localVoice });
    };
    const report = (r: { ok: boolean; message: string }) => { if (!r.ok) send({ t: 'error', message: r.message }); };
    let listening: AbortController | undefined;

    socket.on('message', (raw, isBinary) => {
      void (async () => {
        if (isBinary) {
          // Un énoncé complet (WAV 16 kHz).
          listening?.abort();
          listening = new AbortController();
          const { signal } = listening;
          d.conversation.interrupt();
          send({ t: 'state', state: 'thinking' });
          const started = Date.now();
          const heard = await d.stt.transcribe(raw as Buffer, signal);
          if (!heard && !signal.aborted) send({ t: 'error', message: 'I did not catch that. Please try again.' });
          const text = withoutWake(heard);
          if (signal.aborted) return;
          if (!text) return send({ t: 'state', state: 'idle' });
          await turn(text, 'voice', { stt: Date.now() - started });
          return;
        }
        const m: ClientMessage = clientMessage.parse(JSON.parse(String(raw)));
        switch (m.t) {
          case 'text': {
            const text = m.voice ? withoutWake(m.text) : m.text;
            if (text) await turn(text, m.voice ? 'voice' : 'text');
            else send({ t: 'state', state: 'idle' });
            break;
          }
          case 'wake': await d.brain.prewarm(); break;
          case 'interrupt': listening?.abort(); d.conversation.interrupt(); break;
          case 'mute': muted = m.value; break;
          case 'voice': localVoice = m.local; break;
          case 'visible': if (m.value) visible.add(send); else visible.delete(send); break;
          case 'approve': report(await d.gateway.approve(m.id, m.hash)); break;
          case 'reject': d.gateway.reject(m.id); break;
          case 'edit': report(d.gateway.edit(m.id, m.args)); break;
          case 'undo': report(await d.gateway.undo(m.id)); break;
          case 'forget': d.memories.forget(m.id); broadcast({ t: 'memories', memories: d.memories.list() }); break;
          case 'new_chat': d.conversation.start(m.auto); break;
          case 'open_chat': d.conversation.open(m.id); break;
          case 'audio_started': d.conversation.audioStarted(m.messageId, m.ms); break;
        }
      })().catch((e: Error) => {
        if (e.name === 'AbortError') return;
        send({ t: 'error', message: e instanceof z.ZodError ? 'Message invalide' : e.message });
        send({ t: 'state', state: 'error' });
      });
    });
  });

  // Le compagnon du Mac se présente avec son jeton dans son premier message.
  app.get('/companion', { websocket: true }, (socket) => d.mac?.attach(socket));
  if (existsSync(config.webDir)) await app.register(fastifyStatic, { root: config.webDir });
  return { app, visibleCount: () => visible.size, status };
}
