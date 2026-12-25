import type { Action, ServerMessage } from '@jarvis/shared';
import type { Conversation } from './conversation.js';
import type { Gateway } from './gateway/gateway.js';

export interface TelegramDeps {
  token?: string;
  ownerId?: string;
  conversation: Conversation;
  gateway: Gateway;
  /** Vrai si une page est ouverte : inutile de doubler les cartes venues d'ailleurs. */
  pageOpen: () => boolean;
  fetch?: typeof fetch;
}

/** Chat Telegram pour Gabriel seul. Une action de niveau 2 se valide par un bouton lié à l'empreinte. */
export class Telegram {
  private offset = 0;
  private stopped = false;
  private sent = new Map<string, string>();
  private fromTelegram = false;

  private generation = 0;
  private wired = false;

  constructor(private d: TelegramDeps) {}
  ready() { return Boolean(this.d.token && this.d.ownerId); }

  private async api(method: string, body: unknown, timeoutMs = 20_000): Promise<any> {
    const res = await (this.d.fetch ?? fetch)(`https://api.telegram.org/bot${this.d.token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await res.json()) as any;
    // Le message d'erreur ne reprend jamais l'URL, qui contient le jeton.
    if (!json.ok) throw new Error(`Telegram ${method} : ${json.description ?? res.status}`);
    return json.result;
  }

  async send(text: string, extra: Record<string, unknown> = {}) {
    if (!this.ready()) return;
    const parts = text.match(/[\s\S]{1,3900}/g) ?? [];
    for (const [i, part] of parts.entries()) {
      await this.api('sendMessage', { chat_id: this.d.ownerId, text: part, ...(i === parts.length - 1 ? extra : {}) });
    }
  }

  /** La carte montre le contenu exact, puis les boutons. */
  async card(action: Action) {
    if (!this.ready() || action.status !== 'proposed' || this.sent.get(action.id) === action.hash) return;
    if (!this.fromTelegram && this.d.pageOpen()) return;
    this.sent.set(action.id, action.hash);
    const content = Object.entries(action.args).map(([k, v]) => `${k} : ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n');
    await this.send(`À VALIDER — ${action.title}\n\n${content}`, {
      reply_markup: { inline_keyboard: [[
        { text: 'Valider', callback_data: `a:${action.id}:${action.hash.slice(0, 16)}` },
        { text: 'Refuser', callback_data: `r:${action.id}` },
      ]] },
    });
  }

  async handle(update: any) {
    const owner = String(this.d.ownerId);
    const callback = update.callback_query;
    if (callback) {
      if (String(callback.from?.id) !== owner) return;
      const [kind, id, hash] = String(callback.data).split(':');
      let message = 'Inconnu';
      if (kind === 'a' && id && hash) message = (await this.d.gateway.approve(id, hash)).message;
      else if (kind === 'r' && id) message = this.d.gateway.reject(id) ? 'Refusée' : 'Déjà traitée';
      await this.api('answerCallbackQuery', { callback_query_id: callback.id, text: message.slice(0, 190) });
      await this.send(message);
      return;
    }
    const msg = update.message;
    // Seul l'identifiant de Gabriel, en conversation privée.
    if (!msg?.text || String(msg.from?.id) !== owner || msg.chat?.type !== 'private') return;
    this.fromTelegram = true;
    try {
      const reply = await this.d.conversation.submit({ text: msg.text, channel: 'telegram' });
      if (reply) await this.send(reply.text);
    } finally {
      this.fromTelegram = false;
    }
  }

  start() {
    if (!this.ready()) return;
    const generation = ++this.generation;
    this.stopped = false;
    void this.poll(generation);
    if (this.wired) return;
    this.wired = true;
    this.d.gateway.on('action', (a: Action) => void this.card(a).catch((e) => console.error(e.message)));
    this.d.conversation.on('broadcast', (m: ServerMessage) => {
      // Les tâches planifiées arrivent sur Telegram quand aucune page n'est ouverte.
      if (m.t === 'message' && m.message.channel === 'schedule' && m.message.role === 'assistant' && !this.d.pageOpen()) void this.send(m.message.text).catch(() => {});
    });
  }
  stop() { this.stopped = true; this.generation++; }

  /** Nouveau jeton saisi dans le menu Connexions. */
  configure(token?: string, ownerId?: string) {
    if (token === this.d.token && ownerId === this.d.ownerId) return;
    this.stop();
    this.d.token = token;
    this.d.ownerId = ownerId;
    this.offset = 0;
    this.start();
  }

  private async poll(generation: number) {
    while (!this.stopped && generation === this.generation) {
      try {
        const updates = await this.api('getUpdates', { offset: this.offset, timeout: 30, allowed_updates: ['message', 'callback_query'] }, 40_000);
        if (generation !== this.generation) return;
        for (const update of updates) {
          this.offset = update.update_id + 1;
          // Sans attendre : un bouton doit répondre même pendant un tour.
          void this.handle(update).catch((e) => console.error(e.message));
        }
      } catch (e) {
        console.error((e as Error).message);
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }
}
