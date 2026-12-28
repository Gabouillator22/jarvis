import type { Config } from '../config.js';
import type { Brain, TurnEvents, TurnInput } from './types.js';

const HERMES = `Tu tournes dans Hermes : tes skills, ta mémoire et tes agents sont autorisés. Tout ce qui touche aux comptes de Gabriel (mails, agenda, documents, CRM, envois) passe uniquement par les outils jarvis-gateway.`;

/** Hermes renvoie une panne du fournisseur comme si c'était la réponse : on la reconnaît avant qu'elle soit dite. */
const PROVIDER_ERROR = /rate.?limited every one of|usage limit has been reached|Provider said:\s*HTTP \d{3}|hermes fallback add/i;
const HELD_CHARS = 120;

/** Outils propres à Hermes, traduits pour l'écran. Ceux de la gateway s'annoncent eux-mêmes. */
function step(item: any, events: TurnEvents) {
  const id = item?.call_id ?? item?.id;
  if (!id || !events.onStep) return;
  if (item.type === 'function_call_output') return events.onStep({ id, connector: '', phase: 'end' });
  const name = String(item.name ?? '');
  if (item.type !== 'function_call' || !name || /^mcp_+jarvis/i.test(name)) return;
  if (/delegate/i.test(name)) {
    let goal: unknown;
    try { const a = JSON.parse(item.arguments || '{}'); goal = a.goal ?? a.tasks?.[0]?.goal; } catch { /* arguments encore incomplets */ }
    return events.onStep({ id, connector: 'subagent', phase: 'start', agent: true, label: typeof goal === 'string' ? goal.slice(0, 80) : undefined });
  }
  const mcp = /^mcp_+([a-z]+)/i.exec(name)?.[1]?.toLowerCase();
  events.onStep({ id, connector: mcp ?? (/web|browser/i.test(name) ? 'web' : /skill/i.test(name) ? 'skills' : /memory|session/i.test(name) ? 'memory' : name), phase: 'start' });
}

/** Hermes comme cerveau, par son API locale /v1/responses en flux. */
export class HermesBrain implements Brain {
  private previous?: string;
  private state: { ok: boolean; detail?: string } = { ok: false, detail: 'démarrage' };

  constructor(private config: Config, private instructions: () => string, private f: typeof fetch = fetch) {}

  private get url() { return (this.config.env.HERMES_URL ?? 'http://127.0.0.1:8642/p/jarvis').replace(/\/$/, ''); }
  private headers() {
    return { authorization: `Bearer ${this.config.env.HERMES_API_KEY}`, 'content-type': 'application/json', 'x-hermes-session-key': 'jarvis' };
  }

  status() { return { ...this.state, model: 'hermes' }; }
  quota() { return undefined; }
  reset() { this.previous = undefined; }
  close() {}

  async prewarm() {
    try {
      const res = await this.f(`${this.url}/v1/models`, { headers: this.headers(), signal: AbortSignal.timeout(4000) });
      if (!res.ok) throw new Error(`Hermes répond ${res.status}`);
      this.state = { ok: true };
    } catch (e) {
      this.state = { ok: false, detail: (e as Error).message };
      throw e;
    }
  }

  async run(input: TurnInput, events: TurnEvents, signal: AbortSignal) {
    const history = this.previous ? '' : input.history();
    let text = '';
    // Le début est retenu jusqu'à la première phrase : de quoi voir qu'il ne s'agit pas d'une erreur.
    let held: string | undefined = '';
    const release = () => {
      if (held === undefined) return;
      const start = held;
      held = undefined;
      if (PROVIDER_ERROR.test(start)) throw new Error('Hermes : limite d’utilisation du fournisseur atteinte (429)');
      if (start) events.onDelta(start);
    };
    const receive = (delta: string) => {
      text += delta;
      if (held === undefined) return events.onDelta(delta);
      held += delta;
      if (held.length >= HELD_CHARS || (held.length >= 12 && /[.!?…]\s|\n/.test(held))) release();
    };
    try {
      const res = await this.f(`${this.url}/v1/responses`, {
        method: 'POST', signal, headers: this.headers(),
        body: JSON.stringify({
          input: history ? `${history}\n\n${input.text}` : input.text,
          instructions: `${this.instructions()}\n\n${HERMES}`,
          previous_response_id: this.previous,
          stream: true, store: true,
          model_options: { reasoning_effort: input.mode === 'deep' ? 'medium' : 'low' },
        }),
      });
      if (!res.ok || !res.body) throw new Error(`Hermes répond ${res.status}`);
      let buffer = '';
      let done = false;
      const decoder = new TextDecoder();
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop()!;
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          let e: any;
          try { e = JSON.parse(line.slice(5)); } catch { continue; }
          if (/^response\.output_item\./.test(e.type ?? '')) step(e.item, events);
          if (e.type === 'response.output_text.delta') receive(e.delta);
          // Tout contenu venu du web rend le tour méfiant, comme avec la recherche de Codex.
          else if (e.type === 'response.output_item.added' && e.item?.type === 'function_call' && /web|browser|^mcp_+(?!jarvis)/i.test(e.item.name ?? '')) events.onWebSearch();
          else if (e.type === 'response.completed') { this.previous = e.response?.id; done = true; }
          else if (e.type === 'response.failed') throw new Error(e.response?.error?.message ?? 'Hermes a échoué');
        }
      }
      if (!done && !signal.aborted) throw new Error('Réponse Hermes interrompue');
      if (!signal.aborted) release();
      this.state = { ok: true };
      return { text, interrupted: signal.aborted };
    } catch (e) {
      if (signal.aborted) return { text, interrupted: true };
      this.previous = undefined;
      this.state = { ok: false, detail: (e as Error).message };
      throw e;
    }
  }
}
