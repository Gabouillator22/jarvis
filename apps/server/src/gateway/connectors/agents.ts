import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { agentBase, agentIds, agentName, agents } from '../../agents.js';
import { tool, type ConnectorFactory } from '../types.js';

/** Au-delà, l'outil rend la main : la réponse sera annoncée quand elle arrive. */
const WAIT_MS = 90_000;
const LIMIT_MS = 20 * 60_000;

/** Les autres agents Hermes de Gabriel : leur confier une demande et rapporter leur réponse. */
const factory: ConnectorFactory = (deps) => {
  const { config, env, fetch } = deps;
  const ids = agentIds(config);
  const missing = config.brain !== 'hermes' ? ['JARVIS_BRAIN=hermes'] : env.HERMES_API_KEY ? [] : ['HERMES_API_KEY'];
  /** Fil suivi avec chaque agent, pour qu'une relance ait son contexte. */
  const previous = new Map<string, string>();

  async function ask(id: string, message: string): Promise<string> {
    const key = env[`JARVIS_AGENT_KEY_${id.toUpperCase().replaceAll('-', '_')}`] || env.HERMES_API_KEY;
    const res = await fetch(`${agentBase(config)}/p/${id}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'x-hermes-session-key': 'jarvis' },
      body: JSON.stringify({ input: message, instructions: 'La demande vient de Jarvis, pour Gabriel. Réponds court, avec le résultat.', previous_response_id: previous.get(id), stream: true, store: true }),
      signal: AbortSignal.timeout(LIMIT_MS),
    });
    if (res.status === 401 || res.status === 403) throw new Error(`${agentName(id)} refuse la clé de Jarvis : relancer deploy/agents-setup.sh`);
    if (!res.ok || !res.body) throw new Error(`${agentName(id)} répond ${res.status}`);
    let text = '';
    let done = false;
    let buffer = '';
    const decoder = new TextDecoder();
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        let e: any;
        try { e = JSON.parse(line.slice(5)); } catch { continue; }
        if (e.type === 'response.output_text.delta') text += e.delta;
        else if (e.type === 'response.completed') { previous.set(id, e.response?.id); done = true; }
        else if (e.type === 'response.failed') throw new Error(e.response?.error?.message ?? `${agentName(id)} a échoué`);
      }
    }
    if (!done) { previous.delete(id); throw new Error(`Réponse de ${agentName(id)} interrompue`); }
    return text.trim() || '(aucune réponse écrite)';
  }

  const said = (id: string, text: string) => `${agentName(id)} : ${text.slice(0, 4000)}`;
  const agent = z.enum(ids.length ? (ids as [string, ...string[]]) : ['aucun']);

  return {
    id: 'agents',
    label: 'Agents',
    missing,
    tools: [
      tool({
        name: 'agent_list', description: `Agents de Gabriel (${ids.map(agentName).join(', ')}) et s'ils répondent.`, level: 0, input: z.object({}),
        run: async () => ({ data: await agents(config, fetch) }),
      }),
      tool({
        name: 'agent_ask',
        description: `Confier une demande à un agent de Gabriel (${ids.map(agentName).join(', ')}) et obtenir sa réponse. Écris une demande complète : l'agent ne voit pas la conversation.`,
        level: 1, untrusted: true, filler: 'Let me check with the team.',
        input: z.object({ agent, message: z.string().min(1).max(4000) }),
        title: (a) => `Demande à ${agentName(a.agent)} : ${a.message.slice(0, 80)}`,
        label: (a) => a.agent,
        report: (data) => (data as { reponse?: string }).reponse,
        run: async ({ agent: id, message }) => {
          const answer = ask(id, message);
          const waiting = new AbortController();
          const first = await Promise.race([answer, sleep(deps.agentWaitMs ?? WAIT_MS, undefined, { signal: waiting.signal })]).finally(() => waiting.abort());
          if (first !== undefined) return { data: { agent: id, reponse: said(id, first) } };
          void answer.then((t) => deps.tell?.(said(id, t)), (e: Error) => deps.tell?.(`${agentName(id)} n'a pas terminé : ${e.message}`));
          return { data: { agent: id, etat: 'toujours au travail ; la réponse sera annoncée à Gabriel dès qu\'elle arrive' } };
        },
      }),
    ],
  };
};
export default factory;
