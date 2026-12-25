import type { Dashboard } from '@jarvis/shared';
import type { Gateway } from './gateway/gateway.js';

export const dayIn = (tz: string, date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(date);
const ACQUISITION = /prospect|relanc|client|vente|sales|outreach|\bdm\b|appel|devis|propal|closing|pipeline/i;
const RANK: Record<string, number> = { Urgent: 0, High: 1, Normal: 2, Low: 3 };

/** Calculé sans modèle, uniquement à partir de données réelles. */
export async function dashboard(gateway: Gateway, tz: string): Promise<Dashboard> {
  const today = dayIn(tz);
  const [week, events] = await Promise.all([
    gateway.read('endurance_get_week'),
    gateway.read('calendar_events', { from: new Date().toISOString(), to: new Date(Date.now() + 7 * 864e5).toISOString() }),
  ]);
  const open = ((week?.tasks ?? []) as any[]).filter((t) => !['Done', 'Cancelled', 'Archived'].includes(t.status));
  const score = (t: any) => [ACQUISITION.test(t.title) ? 0 : 1, (t.planned && t.planned <= today) || (t.due && t.due <= today) ? 0 : 1, RANK[t.priority] ?? 2, t.due ?? '9999'].join('|');
  const priorities = open.sort((a, b) => score(a).localeCompare(score(b))).slice(0, 3)
    .map((t) => ({ title: String(t.title), meta: t.due ? `échéance ${t.due}` : (t.planned ? `prévu ${t.planned}` : undefined), source: 'Endurance' }));

  const event = (events as any[] | null)?.[0];
  const due = open.filter((t) => t.due && t.due >= today).sort((a, b) => a.due.localeCompare(b.due))[0];
  const next = event
    ? { title: String(event.titre ?? 'Sans titre'), when: String(event.debut), source: 'Agenda' }
    : due ? { title: String(due.title), when: String(due.due), source: 'Endurance' } : undefined;
  return { updatedAt: new Date().toISOString(), next, priorities };
}
