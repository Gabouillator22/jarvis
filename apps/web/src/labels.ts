import type { OrbState, Status } from '@jarvis/shared';
import type { Tool } from './store';

export const LABELS: Record<OrbState, string> = { idle: '', listening: 'Je t’écoute', thinking: 'Je réfléchis', working: 'Je m’en occupe', speaking: '', confirm: 'J’attends ta validation', error: 'Quelque chose a échoué' };
const OWN: Record<string, string> = { web: 'Web', subagent: 'Sous-agent', skills: 'Compétences', memory: 'Mémoire' };
export const toolName = (t: Tool, status?: Status) => (t.agent && t.label) || (status?.connectors.find((c) => c.id === t.connector)?.label ?? OWN[t.connector] ?? t.connector);

/** Ce que Jarvis fait à l'instant, en clair. */
export function activity(state: OrbState, tools: Tool[], status?: Status) {
  const tool = tools.at(-1);
  if (!tool || (state !== 'working' && state !== 'thinking')) return LABELS[state];
  if (tool.agent) return tool.label ? `Un sous-agent s’en charge : ${tool.label}` : 'Un sous-agent s’en charge';
  if (tool.connector === 'web') return 'Je cherche sur le web';
  return `Je consulte ${toolName(tool, status)}`;
}
