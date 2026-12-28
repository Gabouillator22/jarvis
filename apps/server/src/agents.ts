import type { AgentInfo } from '@jarvis/shared';
import type { Config } from './config.js';

const NAMES = 'edith,friday,leaddev,ultron';

export const agentBase = (config: Config) => (config.env.HERMES_URL ?? 'http://127.0.0.1:8642/p/jarvis').replace(/\/p\/[^/]+\/?$/, '').replace(/\/$/, '');
export const agentIds = (config: Config) => (config.env.JARVIS_AGENTS ?? NAMES).split(',').map((s) => s.trim()).filter((s) => /^[\w-]+$/.test(s)).slice(0, 6);
export const agentName = (id: string) => id[0]!.toUpperCase() + id.slice(1);

/** Agents Hermes installés à côté de Jarvis. Ici on demande seulement s'ils répondent. */
export async function agents(config: Config, f: typeof fetch = fetch): Promise<AgentInfo[]> {
  if (config.brain !== 'hermes') return [];
  const base = agentBase(config);
  const ids = agentIds(config);
  const found = await Promise.all(ids.map(async (id): Promise<AgentInfo | undefined> => {
    const name = agentName(id);
    try {
      const res = await f(`${base}/p/${id}/health`, { signal: AbortSignal.timeout(3000) });
      // 404 : ce profil n'existe pas, il n'a rien à faire à l'écran.
      return res.status === 404 ? undefined : { id, name, ok: res.ok };
    } catch { return { id, name, ok: false }; }
  }));
  return found.filter((a) => a !== undefined);
}
