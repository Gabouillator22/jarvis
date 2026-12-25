import type { Config } from '../config.js';
import type { Costs } from '../costs.js';
import type { Brain, TurnEvents, TurnInput } from './types.js';

/** Repli par API, désactivé par défaut (JARVIS_BRAIN=api). Sans outils, sous plafond. */
export class ApiBrain implements Brain {
  private history: { role: 'user' | 'assistant'; content: string }[] = [];
  constructor(private config: Config, private costs: Costs, private instructions: () => string, private f: typeof fetch = fetch) {}

  status() {
    const ok = Boolean(this.config.env.OPENAI_API_KEY && this.config.env.JARVIS_API_MODEL);
    return { ok, detail: ok ? 'repli API, sans connecteurs' : 'manque OPENAI_API_KEY ou JARVIS_API_MODEL', model: this.config.env.JARVIS_API_MODEL };
  }
  quota() { return undefined; }
  async prewarm() {}
  reset() { this.history = []; }
  close() {}

  async run(input: TurnInput, events: TurnEvents, signal: AbortSignal) {
    const key = this.config.env.OPENAI_API_KEY;
    const model = this.config.env.JARVIS_API_MODEL;
    if (!key || !model) throw new Error('Repli API non configuré (OPENAI_API_KEY, JARVIS_API_MODEL)');
    if (!this.costs.canSpend(0.02)) throw new Error('Plafond API du mois atteint : aucun appel payant.');
    this.history.push({ role: 'user', content: input.text });
    const res = await this.f('https://api.openai.com/v1/responses', {
      method: 'POST', signal,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model, instructions: this.instructions(), input: this.history.slice(-12), stream: true, max_output_tokens: 800 }),
    });
    if (!res.ok || !res.body) throw new Error(`API ${res.status}`);
    let text = '';
    let buffer = '';
    const decoder = new TextDecoder();
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop()!;
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const e = JSON.parse(line.slice(6));
          if (e.type === 'response.output_text.delta') { text += e.delta; events.onDelta(e.delta); }
          if (e.type === 'response.completed') {
            const u = e.response.usage;
            const p = this.config.prices;
            this.costs.add('openai', 'tokens', u.input_tokens + u.output_tokens, (u.input_tokens * p.apiBrainUsdPerMTokIn + u.output_tokens * p.apiBrainUsdPerMTokOut) / 1e6);
          }
        }
      }
    } catch (e) {
      if (!signal.aborted) throw e;
    }
    this.history.push({ role: 'assistant', content: text });
    return { text, interrupted: signal.aborted };
  }
}
