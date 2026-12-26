import type { Kind } from '@jarvis/shared';

/** Seuils provisoires : à régler sur les réponses de Gabriel pendant l'essai silencieux. */
export const NOW = 2.2;
export const HOLD = 1.2;
export const PER_DAY = 3;
const SPACING_MS = 90 * 60_000;
const WEIGHT: Record<Kind, number> = { money: 1.5, client: 1.5, deadline: 1.3, waiting: 1.2, personal: 0.8 };
const BRIEFS = [8 * 60, 18 * 60];

export interface Told { kind: string; entity: string; fact: string; versions: Record<string, string> }
export interface GateContext {
  now: Date; minutes: number; muted: { scope: string; value: string }[]; told: boolean;
  /** Part des messages de ce genre que Gabriel a jugés utiles, 0,5 au départ. */
  rate: number; sentToday: number; lastSent?: Date; occupied: boolean;
}
export interface Verdict { decision: 'now' | 'hold' | 'drop'; reason: string; score: number }

const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
const overlap = (a: string, b: string) => {
  const [x, y] = [words(a), words(b)];
  const common = [...x].filter((w) => y.has(w)).length;
  return common / Math.max(1, x.size + y.size - common);
};
/** Déjà dit : même sujet et même source inchangée, ou même phrase à peu près. */
export const sameTopic = (c: { kind: string; entity: string; fact: string }, versions: Record<string, string>, t: Told) => {
  const same = overlap(c.entity, t.entity) >= 0.5;
  const unchanged = Object.keys(versions).some((k) => k in t.versions) && Object.entries(versions).every(([k, v]) => t.versions[k] === undefined || t.versions[k] === v);
  return (unchanged && (same || c.kind === t.kind)) || (same && overlap(c.fact, t.fact) > 0.6 && !Object.entries(versions).some(([k, v]) => k in t.versions && t.versions[k] !== v));
};

/** Décide sans modèle : maintenant, au prochain brief, ou jamais. */
export function decide(c: { kind: Kind; entity: string; value: number; confidence: number; urgent: boolean; deadline?: string | null }, g: GateContext): Verdict {
  const score = Math.round(c.value * g.rate * WEIGHT[c.kind] * 100) / 100;
  const out = (decision: Verdict['decision'], reason: string) => ({ decision, reason, score });
  if (g.muted.some((m) => (m.scope === 'kind' ? m.value === c.kind : overlap(m.value, c.entity) >= 0.5))) return out('drop', 'sujet que tu as fait taire');
  if (g.told) return out('drop', 'déjà dit, rien de neuf');
  if (c.confidence < 0.6) return out('drop', 'pas assez sûr');
  if (score < HOLD) return out('drop', 'pas assez important');

  const left = c.deadline ? Date.parse(c.deadline) - g.now.getTime() : NaN;
  const next = BRIEFS.map((b) => (b - g.minutes + 1440) % 1440 || 1440).sort((a, b) => a - b)[0]! * 60_000;
  // Une date sans heure vaut pour toute la journée.
  const pressing = left > -864e5 && left <= Math.max(next, 864e5 / 2);
  if (score < NOW) return out('hold', 'utile, peut attendre le prochain brief');
  if (!pressing && !(c.urgent && c.kind !== 'personal')) return out('hold', 'important, mais attendre ne coûte rien');
  if (g.minutes < 8 * 60 || g.minutes >= 22 * 60) return out('hold', 'heures calmes');
  if (g.occupied) return out('hold', 'tu es occupé');
  if (g.sentToday >= PER_DAY) return out('hold', `déjà ${PER_DAY} messages aujourd'hui`);
  if (g.lastSent && g.now.getTime() - g.lastSent.getTime() < SPACING_MS) return out('hold', 'trop proche du message précédent');
  return out('now', pressing ? "l'échéance tombe avant le prochain brief" : 'attendre coûterait quelque chose');
}
