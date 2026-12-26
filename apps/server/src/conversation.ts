import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Channel, ChatMessage, OrbState, ServerMessage } from '@jarvis/shared';
import type { Brain, Mode } from './brain/types.js';
import { now, type DB } from './db.js';
import type { Gateway } from './gateway/gateway.js';
import type { Memories } from './memory.js';
import { Sentences } from './sentences.js';
import type { TextToSpeech } from './speech/types.js';

export interface TurnRequest {
  text: string;
  channel: Channel;
  /** Destinataire de l'audio ; absent = réponse écrite seule, aucun appel TTS. */
  sink?: (m: ServerMessage) => void;
  muted?: () => boolean;
  /** Voix fabriquée par la page : aucun appel TTS côté serveur. */
  localVoice?: () => boolean;
  latency?: Record<string, number>;
  /** Le texte contient des données de tiers (tâches planifiées). */
  untrusted?: boolean;
  /** Ce qui est affiché à la place du texte envoyé au modèle. */
  display?: string;
  /** Réponse exacte « RIEN » : ne rien publier. */
  optional?: boolean;
}

const DEEP = /(draft|write|rewrite|analy[sz]e|strategy|proposal|prepare|debrief|rédige|réécris|écris|analyse|compare|stratégie|propose|prépare|fiche|débrief|entretien|proposition)/i;
export const modeFor = (text: string): Mode => (DEEP.test(text) ? 'deep' : 'fast');

/** Demandes qui obligent à consulter un outil : Jarvis accuse réception avant de réfléchir. */
const LOOKUP = /\b(calendar|agenda|schedule|meetings?|appointments?|e-?mails?|mails?|inbox|drive|files?|documents?|notion|github|slack|tasks?|endurance|search|look up|find|check|news|weather|rendez-vous|réunion|cherche|vérifie)\b/i;
export const ACKS = ['One moment, sir.', 'Let me check.', 'Looking now, sir.'] as const;

/** Un seul fil partagé entre voix, chat, Telegram et tâches planifiées : un tour à la fois. */
export class Conversation extends EventEmitter {
  private current?: { abort: AbortController; done: Promise<unknown>; channel: Channel };
  private state: OrbState = 'idle';
  readonly id: string;
  private acks = 0;

  constructor(private db: DB, private brain: Brain, private gateway: Gateway, private memories: Memories,
    private tts: TextToSpeech, private tz: string, private fillerDelayMs = 2000) {
    super();
    const row = db.prepare('select id from conversations order by created_at limit 1').get();
    this.id = row ? String(row.id) : randomUUID();
    if (!row) db.prepare('insert into conversations values (?, ?)').run(this.id, now());
  }

  /** Issue du dernier tour, pour ne rien marquer traité à tort. */
  lastOutcome?: 'done' | 'failed' | 'interrupted';

  getState() { return this.state; }
  busy() { return Boolean(this.current); }
  private broadcast(m: ServerMessage) { this.emit('broadcast', m); }
  private setState(state: OrbState) {
    this.state = state;
    this.broadcast({ t: 'state', state });
  }

  history(limit = 60): ChatMessage[] {
    return this.db.prepare('select * from messages order by created_at desc, rowid desc limit ?').all(limit).reverse().map((r) => ({
      id: String(r.id), role: r.role as 'user' | 'assistant', channel: r.channel as Channel, text: String(r.text), createdAt: String(r.created_at),
      latency: r.latency ? JSON.parse(String(r.latency)) : undefined, interrupted: Boolean(r.interrupted),
    }));
  }

  private save(message: ChatMessage) {
    this.db.prepare(`insert into messages(id,conversation_id,role,channel,text,latency,interrupted,created_at) values (?,?,?,?,?,?,?,?)
      on conflict(id) do update set text=excluded.text, latency=excluded.latency, interrupted=excluded.interrupted`)
      .run(message.id, this.id, message.role, message.channel, message.text, message.latency ? JSON.stringify(message.latency) : null, message.interrupted ? 1 : 0, message.createdAt);
    this.broadcast({ t: 'message', message });
  }

  /** Délai entre la fin de parole et le premier son, rapporté par la page. */
  audioStarted(messageId: string, ms: number) {
    const r = this.db.prepare('select latency from messages where id=?').get(messageId);
    if (!r) return;
    this.db.prepare('update messages set latency=? where id=?').run(JSON.stringify({ ...JSON.parse(String(r.latency ?? '{}')), firstAudio: Math.round(ms) }), messageId);
  }

  interrupt() {
    if (!this.current) return;
    this.current.abort.abort();
    this.broadcast({ t: 'stop_audio' });
  }

  submit(request: TurnRequest): Promise<ChatMessage | undefined> {
    // Une tâche planifiée n'interrompt jamais Gabriel : elle attend son tour.
    if (request.channel !== 'schedule') this.interrupt();
    const previous = this.current?.done ?? Promise.resolve();
    const abort = new AbortController();
    const done = previous.catch(() => {}).then(() => this.run(request, abort.signal));
    const entry = { abort, done, channel: request.channel };
    this.current = entry;
    return done.finally(() => { if (this.current === entry) this.current = undefined; });
  }

  private context(text: string): string {
    const when = new Intl.DateTimeFormat('fr-FR', { timeZone: this.tz, dateStyle: 'full', timeStyle: 'short' }).format(new Date());
    const facts = this.memories.search(text).map((m) => `- ${m.content} (${m.source}, ${m.createdAt.slice(0, 10)})`);
    return `<contexte>\nNous sommes ${when} (${this.tz}).${facts.length ? `\nFaits retenus :\n${facts.join('\n')}` : ''}\n</contexte>`;
  }

  private async run(request: TurnRequest, signal: AbortSignal): Promise<ChatMessage | undefined> {
    const started = Date.now();
    const latency: Record<string, number> = { ...request.latency };
    const offset = latency.stt ?? 0;
    const mark = (k: string) => { latency[k] ??= offset + Date.now() - started; };
    const shown = request.display ?? request.text;
    const user: ChatMessage = { id: randomUUID(), role: 'user', channel: request.channel, text: shown, createdAt: now() };
    const history = () => {
      const past = this.history(9).filter((m) => m.id !== user.id).map((m) => `${m.role === 'user' ? 'Gabriel' : 'Jarvis'} : ${m.text.slice(0, 500)}`);
      return past.length ? `<historique_recent>\n${past.join('\n')}\n</historique_recent>` : '';
    };
    if (!request.optional) this.save(user);
    // Interrompu avant même de commencer : la demande reste dans le fil, sans réponse.
    if (signal.aborted) return undefined;
    const reply: ChatMessage = { id: randomUUID(), role: 'assistant', channel: request.channel, text: '', createdAt: now() };
    this.setState('thinking');
    this.gateway.beginTurn();
    if (request.untrusted) this.gateway.taint();

    // Voix : une file, phrase par phrase, dans l'ordre. Le muet est relu à chaque phrase.
    let seq = 0;
    let spoken = '';
    let speech: Promise<void> = Promise.resolve();
    const speak = (sentence: string, kind = 'firstSentence') => {
      const sink = request.sink;
      if (!sink || request.muted?.() || signal.aborted) return;
      const n = seq++;
      const pending = this.tts.ready() && !request.localVoice?.() ? this.tts.speak(sentence, signal, { previous: spoken }) : undefined;
      spoken = `${spoken} ${sentence}`.trim().slice(-300);
      pending?.catch(() => {});
      mark(kind);
      speech = speech.then(async () => {
        if (signal.aborted || request.muted?.()) return;
        try {
          if (!pending) throw new Error('voix navigateur');
          const { mime, audio } = await pending;
          if (signal.aborted || request.muted?.()) return;
          mark('ttsFirst');
          sink({ t: 'audio', messageId: reply.id, seq: n, mime, data: audio.toString('base64') });
        } catch {
          if (signal.aborted) return;
          mark('ttsFirst');
          sink({ t: 'say', messageId: reply.id, seq: n, text: sentence });
          if (pending) this.emit('tts_fallback');
        }
      });
    };

    // Réplique immédiate : on entend Jarvis pendant qu'il consulte.
    if (request.channel === 'voice' && LOOKUP.test(request.text)) speak(ACKS[this.acks++ % ACKS.length]!, 'ack');

    const running = new Map<string, NodeJS.Timeout>();
    let filled = false;
    const onTool = (e: { callId: string; connector: string; tool: string; phase: 'start' | 'end'; ok?: boolean }) => {
      this.broadcast({ t: 'tool', callId: e.callId, connector: e.connector, phase: e.phase, ok: e.ok });
      if (e.phase === 'start') {
        this.setState('working');
        const filler = this.gateway.filler(e.tool);
        running.set(e.callId, setTimeout(() => { if (!filled && filler && !seq) { filled = true; speak(filler); } }, this.fillerDelayMs));
      } else {
        clearTimeout(running.get(e.callId));
        running.delete(e.callId);
        if (!running.size) this.setState('thinking');
      }
    };
    this.gateway.on('tool', onTool);
    const sentences = new Sentences();
    let failed = false;
    try {
      const result = await this.brain.run(
        { text: `${this.context(request.text)}\n\n${request.text}`, mode: modeFor(shown), history },
        {
          onDelta: (delta) => {
            mark('firstToken');
            reply.text += delta;
            if (!request.optional) this.broadcast({ t: 'delta', id: reply.id, text: delta });
            sentences.push(delta).forEach((s) => speak(s));
          },
          onWebSearch: () => this.gateway.taint(),
        },
        signal,
      );
      reply.interrupted = result.interrupted;
      if (!result.interrupted) sentences.flush().forEach((s) => speak(s));
    } catch (e) {
      failed = true;
      reply.text ||= `Je n'ai pas pu répondre : ${(e as Error).message}`;
      this.broadcast({ t: 'error', message: (e as Error).message });
    } finally {
      this.gateway.off('tool', onTool);
      running.forEach(clearTimeout);
    }
    await speech;
    mark('total');
    reply.latency = latency;
    const silent = request.optional && (failed || /^\s*RIEN\.?\s*$/i.test(reply.text));
    if (!silent && reply.text) {
      if (request.optional) this.save(user);
      this.save(reply);
    }
    this.lastOutcome = failed ? 'failed' : reply.interrupted ? 'interrupted' : 'done';
    this.setState(failed ? 'error' : 'idle');
    return silent || !reply.text ? undefined : reply;
  }
}
