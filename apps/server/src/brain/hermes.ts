import type { Config } from '../config.js';
import type { Brain, TurnEvents, TurnInput } from './types.js';

const HERMES = `Tu tournes dans Hermes : tes skills, ta mémoire et tes agents sont autorisés. Tout ce qui touche aux comptes de Gabriel (mails, agenda, documents, CRM, envois) passe uniquement par les outils jarvis-gateway.`;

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
          if (e.type === 'response.output_text.delta') { text += e.delta; events.onDelta(e.delta); }
          // Tout contenu venu du web rend le tour méfiant, comme avec la recherche de Codex.
          else if (e.type === 'response.output_item.added' && e.item?.type === 'function_call' && /web|browser|^mcp_+(?!jarvis)/i.test(e.item.name ?? '')) events.onWebSearch();
          else if (e.type === 'response.completed') { this.previous = e.response?.id; done = true; }
          else if (e.type === 'response.failed') throw new Error(e.response?.error?.message ?? 'Hermes a échoué');
        }
      }
      if (!done && !signal.aborted) throw new Error('Réponse Hermes interrompue');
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
