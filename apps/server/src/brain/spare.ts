import type { Config } from '../config.js';
import type { Gateway } from '../gateway/gateway.js';
import type { Brain, TurnEvents, TurnInput } from './types.js';

const NOTE = `Tu es en mode secours : le quota principal est épuisé ou indisponible. Même personnalité, mêmes règles. Pas de recherche web ni de skills. Si l'outil qu'il faudrait n'est pas dans ta liste, dis-le en une phrase.`;

/** Groq compte les jetons à la minute : on n'envoie que les outils utiles à la demande. */
const TOPICS: [prefix: RegExp, words: RegExp][] = [
  [/^gmail/, /mail|inbox|draft|reply|send|message|thread|relance|brouillon/i],
  [/^calendar/, /calendar|agenda|meeting|appointment|schedule|event|today|tomorrow|week|rendez|réunion|demain|aujourd/i],
  [/^drive/, /drive|file|document|sheet|fichier/i],
  [/^notion/, /notion|page|note/i],
  [/^endurance/, /endurance|task|goal|project|priorit|tâche|objectif/i],
  [/^github/, /github|issue|pull request|repo/i],
  [/^slack/, /slack|channel/i],
  [/^(airtable|crm)/, /crm|airtable|prospect|lead|client|pipeline|deal/i],
  [/^stripe/, /stripe|payment|invoice|revenue|paiement|facture/i],
  [/^mac/, /\bmac\b|open|app|browser|desktop|ouvre/i],
];
const ALWAYS = /^(memory|profile)/;

type Message = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_calls?: unknown[]; tool_call_id?: string };
type Call = { id: string; type: 'function'; function: { name: string; arguments: string } };

/** Secours par une API compatible OpenAI (Groq). Les outils passent par la même gateway, donc mêmes droits et mêmes validations. */
export class SpareBrain implements Brain {
  private turns: Message[] = [];
  private state: { ok: boolean; detail?: string } = { ok: true };

  constructor(private config: Config, private gateway: Gateway, private instructions: () => string, private f: typeof fetch = fetch) {}

  private get model() { return this.config.env.GROQ_MODEL || 'openai/gpt-oss-120b'; }
  /** Sans clé, il n'y a pas de secours. */
  ready() { return Boolean(this.config.env.GROQ_API_KEY); }
  status() { return { ...this.state, model: `secours ${this.model}` }; }
  quota() { return undefined; }
  async prewarm() { if (!this.ready()) throw new Error('Secours non configuré'); }
  reset() { this.turns = []; }
  close() {}

  private tools(asked: string) {
    const wanted = TOPICS.filter(([, words]) => words.test(asked)).map(([prefix]) => prefix);
    return this.gateway.list()
      .filter((t) => ALWAYS.test(t.name) || wanted.some((p) => p.test(t.name)))
      .map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
  }

  async run(input: TurnInput, events: TurnEvents, signal: AbortSignal) {
    const asked = input.text.replace(/<contexte>[\s\S]*?<\/contexte>/, '').trim();
    const history = this.turns.length ? '' : input.history();
    const messages: Message[] = [
      { role: 'system', content: `${this.instructions()}\n\n${NOTE}` },
      ...this.turns.slice(-6),
      { role: 'user', content: history ? `${history}\n\n${input.text}` : input.text },
    ];
    // La demande précédente compte aussi : « and tomorrow? » parle toujours d'agenda.
    const previous = [...this.turns].reverse().find((m) => m.role === 'user')?.content ?? '';
    const tools = this.tools(`${previous}\n${asked}`);
    let text = '';
    try {
      // Quatre allers-retours au plus : de quoi lire puis agir, pas de boucle.
      for (let round = 0; round < 4; round++) {
        const calls = await this.stream(messages, round < 3 ? tools : [], signal, (delta) => { text += delta; events.onDelta(delta); });
        if (!calls.length) break;
        messages.push({ role: 'assistant', content: '', tool_calls: calls });
        for (const c of calls) {
          let args: unknown;
          try { args = JSON.parse(c.function.arguments || '{}'); } catch { args = c.function.arguments; }
          const out = await this.gateway.call(c.function.name, args);
          messages.push({ role: 'tool', tool_call_id: c.id, content: out.text.slice(0, 4000) });
        }
      }
    } catch (e) {
      if (signal.aborted) return { text, interrupted: true };
      this.state = { ok: false, detail: (e as Error).message };
      throw e;
    }
    this.state = { ok: true };
    this.turns = [...this.turns, { role: 'user' as const, content: asked }, { role: 'assistant' as const, content: text }].slice(-6);
    return { text, interrupted: signal.aborted };
  }

  private async stream(messages: Message[], tools: unknown[], signal: AbortSignal, onText: (t: string) => void): Promise<Call[]> {
    const res = await this.f('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      headers: { authorization: `Bearer ${this.config.env.GROQ_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.model, messages, stream: true, max_completion_tokens: 700,
        ...(this.model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
        ...(tools.length ? { tools } : {}),
      }),
    });
    if (res.status === 429) throw new Error('Secours Groq : limite atteinte, réessaie dans une minute.');
    if (!res.ok || !res.body) throw new Error(`Secours Groq : erreur ${res.status}`);
    const calls: Call[] = [];
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        let delta: any;
        try { delta = JSON.parse(line.slice(5)).choices?.[0]?.delta; } catch { continue; }
        if (delta?.content) onText(delta.content);
        for (const part of delta?.tool_calls ?? []) {
          const call = (calls[part.index ?? 0] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
          if (part.id) call.id = part.id;
          if (part.function?.name) call.function.name = part.function.name;
          call.function.arguments += part.function?.arguments ?? '';
        }
      }
    }
    return calls.filter(Boolean);
  }
}
