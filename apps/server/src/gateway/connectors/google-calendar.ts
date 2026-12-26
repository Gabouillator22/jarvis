import { z } from 'zod';
import { googleClient } from '../google.js';
import { tool, type ConnectorFactory } from '../types.js';

const iso = z.iso.datetime({ offset: true });
const base = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

const factory: ConnectorFactory = ({ env, fetch, config }) => {
  const google = googleClient(env, fetch);
  return {
    id: 'calendar',
    label: 'Agenda',
    missing: google.missing,
    probe: async () => { await google.api(`${base}?maxResults=1`); },
    tools: [
      tool({
        name: 'calendar_events', level: 0, filler: 'Checking your calendar.',
        description: 'Événements Google Agenda entre deux dates ISO 8601 avec fuseau.',
        input: z.object({ from: iso, to: iso, q: z.string().max(100).optional() }),
        run: async ({ from, to, q }) => {
          const params = new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: 'true', orderBy: 'startTime', maxResults: '30', timeZone: config.tz });
          if (q) params.set('q', q);
          const body = await google.api(`${base}?${params}`);
          const events = (body.items ?? []).map((e: any) => ({
            id: e.id, titre: e.summary, debut: e.start?.dateTime ?? e.start?.date, fin: e.end?.dateTime ?? e.end?.date,
            lieu: e.location, description: e.description?.slice(0, 500), participants: e.attendees?.map((a: any) => a.email),
          }));
          // Une invitation reçue d'un tiers est un texte hostile possible.
          return { data: events, untrusted: (body.items ?? []).some((e: any) => e.organizer && !e.organizer.self) };
        },
      }),
      tool({
        name: 'calendar_create_event', filler: 'Adding it to your calendar.',
        description: 'Créer un événement. Avec des participants (invitation), Gabriel doit valider.',
        level: (a) => (a.attendees?.length ? 2 : 1),
        input: z.object({ summary: z.string().min(1).max(200), start: iso, end: iso, description: z.string().max(4000).optional(), attendees: z.array(z.email()).max(20).optional() }),
        title: (a) => (a.attendees?.length ? `Inviter ${a.attendees.join(', ')} : ${a.summary}` : `Événement : ${a.summary}`),
        run: async ({ summary, start, end, description, attendees }) => {
          const event = await google.api(`${base}?sendUpdates=${attendees?.length ? 'all' : 'none'}`, {
            method: 'POST',
            body: { summary, description, start: { dateTime: start }, end: { dateTime: end }, attendees: attendees?.map((email) => ({ email })) },
          });
          return { data: { id: event.id, lien: event.htmlLink }, undo: attendees?.length ? undefined : { id: event.id } };
        },
        undo: async ({ id }) => { await google.api(`${base}/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
      }),
    ],
  };
};
export default factory;
