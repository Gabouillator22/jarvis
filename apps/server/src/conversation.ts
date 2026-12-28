import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Channel, ChatMessage, ConversationSummary, OrbState, ServerMessage } from '@jarvis/shared';
import type { Brain, Mode, Step } from './brain/types.js';
import { now, type DB } from './db.js';
import { Fillers, THINK_MS, WAIT_MS } from './fillers.js';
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

/** Un fil courant partagé entre voix, chat, Telegram et tâches planifiées : un tour à la fois. Les anciens restent consultables. */
export class Conversation extends EventEmitter {
  private current?: { abort: AbortController; done: Promise<unknown>; channel: Channel };
  private state: OrbState = 'idle';
  id: string;
  private fillers = new Fillers();

  constructor(private db: DB, private brain: Brain, private gateway: Gateway, private memories: Memories,
    private tts: TextToSpeech, private tz: string, private fillerDelayMs = 2000) {
    super();
    // Après un redémarrage, on reprend la conversation la plus récente.
    const row = db.prepare('select c.id from conversations c left join messages m on m.conversation_id = c.id group by c.id order by coalesce(max(m.created_at), c.created_at) desc limit 1').get();
    this.id = row ? String(row.id) : this.create();
  }

  private create() {
    const id = randomUUID();
    this.db.prepare('insert into conversations values (?, ?)').run(id, now());
    return id;
  }

  /** Conversation neuve : le modèle oublie le fil précédent, qui reste dans l'historique. */
  start(auto = false) {
    // Page ouverte pendant une réponse : on ne la coupe pas.
    if ((auto && this.busy()) || !this.history(1).length) return this.show();
    this.switchTo(this.create());
  }

  open(id: string) {
    if (id === this.id) return this.show();
    if (!this.db.prepare('select 1 from conversations where id=?').get(id)) throw new Error('Conversation introuvable');
    this.switchTo(id);
  }

  private switchTo(id: string) {
    this.interrupt();
    this.id = id;
    this.brain.reset();
    this.show();
    this.brain.prewarm().catch(() => {});
  }
  private show() { this.broadcast({ t: 'conversation', id: this.id, messages: this.history() }); }

  list(limit = 80): ConversationSummary[] {
    return this.db.prepare(`select m.conversation_id as id, max(m.created_at) as at,
      coalesce((select text from messages u where u.conversation_id = m.conversation_id and u.role = 'user' order by u.created_at, u.rowid limit 1), 'Message de Jarvis') as title
      from messages m group by m.conversation_id order by at desc limit ?`).all(limit)
      .map((r) => ({ id: String(r.id), at: String(r.at), title: String(r.title).replace(/\s+/g, ' ').slice(0, 90) }));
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
    return this.rows(this.db.prepare('select * from messages where conversation_id=? order by created_at desc, rowid desc limit ?').all(this.id, limit));
  }
  /** Toutes conversations confondues : ce que Gabriel a dit récemment. */
  recent(limit: number): ChatMessage[] {
    return this.rows(this.db.prepare('select * from messages order by created_at desc, rowid desc limit ?').all(limit));
  }
  private rows(rows: Record<string, unknown>[]): ChatMessage[] {
    return rows.reverse().map((r) => ({
      id: String(r.id), role: r.role as 'user' | 'assistant', channel: r.channel as Channel, text: String(r.text), createdAt: String(r.created_at),
      latency: r.latency ? JSON.parse(String(r.latency)) : undefined, interrupted: Boolean(r.interrupted),
    }));
  }

  private save(message: ChatMessage, conversation: string) {
    this.db.prepare(`insert into messages(id,conversation_id,role,channel,text,latency,interrupted,created_at) values (?,?,?,?,?,?,?,?)
      on conflict(id) do update set text=excluded.text, latency=excluded.latency, interrupted=excluded.interrupted`)
      .run(message.id, conversation, message.role, message.channel, message.text, message.latency ? JSON.stringify(message.latency) : null, message.interrupted ? 1 : 0, message.createdAt);
    if (conversation === this.id) this.broadcast({ t: 'message', message });
  }

  /** Message spontané, hors d'un tour : la réponse tardive d'un agent. */
  tell(text: string) {
    this.save({ id: randomUUID(), role: 'assistant', channel: 'schedule', text, createdAt: now() }, this.id);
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
    const conversation = this.id;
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
    if (!request.optional) this.save(user, conversation);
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

    // Pas de blanc : il annonce ce qu'il consulte, sinon qu'il réfléchit, puis donne signe de vie.
    let answered = false;
    let filled = false;
    const answer = (sentence: string) => { answered = true; speak(sentence); };
    const aloud = request.channel === 'voice';
    const topic = aloud ? this.fillers.topic(shown) : undefined;
    if (topic) speak(topic, 'ack');
    const wait = (ms: number, phrase: () => string | undefined) => setTimeout(() => {
      const text = !answered && !signal.aborted && phrase();
      if (text) speak(text, 'ack');
    }, ms);
    const quiet = aloud ? [
      wait(THINK_MS, () => (topic || filled ? undefined : this.fillers.thinking(shown))),
      ...WAIT_MS.map((ms) => wait(ms, () => this.fillers.waiting())),
    ] : [];

    const running = new Map<string, NodeJS.Timeout>();
    const onTool = (e: { callId: string; connector: string; tool: string; phase: 'start' | 'end'; ok?: boolean; label?: string }) => {
      this.broadcast({ t: 'tool', callId: e.callId, connector: e.connector, phase: e.phase, ok: e.ok, label: e.label });
      if (e.phase === 'start') {
        this.setState('working');
        const filler = this.gateway.filler(e.tool);
        running.set(e.callId, setTimeout(() => { if (!filled && filler && !answered && !topic) { filled = true; speak(filler, 'ack'); } }, this.fillerDelayMs));
      } else {
        clearTimeout(running.get(e.callId));
        running.delete(e.callId);
        if (!running.size) this.setState('thinking');
      }
    };
    this.gateway.on('tool', onTool);
    // Web, skills et sous-agents : rien ne garantit un signal de fin, on les ferme avec le tour.
    const steps = new Map<string, Step>();
    const onStep = (step: Step) => {
      if (step.phase === 'end') {
        const open = steps.get(step.id);
        if (!open) return;
        steps.delete(step.id);
        return this.broadcast({ t: 'tool', callId: step.id, connector: open.connector, phase: 'end', ok: true });
      }
      steps.set(step.id, step);
      this.setState('working');
      this.broadcast({ t: 'tool', callId: step.id, connector: step.connector, phase: 'start', agent: step.agent, label: step.label });
    };
    const sentences = new Sentences();
    let failed = false;
    try {
      const result = await this.brain.run(
        { text: `${this.context(request.text)}\n\n${request.text}`, mode: modeFor(shown), history },
        {
          onDelta: (delta) => {
            mark('firstToken');
            reply.text += delta;
            if (!request.optional && conversation === this.id) this.broadcast({ t: 'delta', id: reply.id, text: delta });
            sentences.push(delta).forEach(answer);
          },
          onWebSearch: () => this.gateway.taint(),
          onStep,
        },
        signal,
      );
      reply.interrupted = result.interrupted;
      if (!result.interrupted) sentences.flush().forEach(answer);
    } catch (e) {
      failed = true;
      reply.text ||= `Je n'ai pas pu répondre : ${(e as Error).message}`;
      this.broadcast({ t: 'error', message: (e as Error).message });
    } finally {
      this.gateway.off('tool', onTool);
      running.forEach(clearTimeout);
      quiet.forEach(clearTimeout);
      [...steps.keys()].forEach((id) => onStep({ id, connector: '', phase: 'end' }));
    }
    await speech;
    mark('total');
    reply.latency = latency;
    const silent = request.optional && (failed || /^\s*RIEN\.?\s*$/i.test(reply.text));
    if (!silent && reply.text) {
      if (request.optional) this.save(user, conversation);
      this.save(reply, conversation);
    }
    this.lastOutcome = failed ? 'failed' : reply.interrupted ? 'interrupted' : 'done';
    this.setState(failed ? 'error' : 'idle');
    return silent || !reply.text ? undefined : reply;
  }
}
