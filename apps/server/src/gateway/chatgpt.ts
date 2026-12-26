import { z } from 'zod';
import type { Apps } from './apps.js';
import { tool, type Connector, type Tool } from './types.js';

const iso = z.iso.datetime({ offset: true });
const oneLine = z.string().max(300).regex(/^[^\r\n]*$/, 'Une seule ligne');
const mail = z.object({ to: z.array(z.email()).min(1).max(10), subject: oneLine.min(1), body: z.string().min(1).max(20_000), threadId: z.string().max(100).optional(), replyMessageId: z.string().max(200).optional() });
const clip = (v: unknown, max = 12_000) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > max ? s.slice(0, max) : v; };

/**
 * Mêmes noms d'outils et mêmes formes que les connecteurs à clés : le reste de Jarvis ne voit pas la différence.
 * Toute lecture est du contenu tiers ; tout envoi est de niveau 2.
 */
export function chatgptConnectors(apps: Apps, available: Set<string>, timeZone: string): Connector[] {
  const call = (name: string, args: Record<string, unknown>) => apps.call(name, args);
  const sendMail = (name: 'gmail.send_email' | 'gmail.create_draft', a: z.infer<typeof mail>) =>
    call(name, { to: a.to.join(', '), subject: a.subject, payload: { mime_type: 'text/plain', body: { content: a.body } }, ...(a.replyMessageId ? { reply_message_id: a.replyMessageId } : {}) });

  const connector = (id: string, label: string, needs: string, tools: [string, Tool][]): Connector | null =>
    available.has(needs) ? { id, label, via: 'via ChatGPT', missing: [], tools: tools.filter(([n]) => available.has(n)).map(([, t]) => t) } : null;

  return [
    connector('gmail', 'Gmail', 'gmail.search_emails', [
      ['gmail.search_emails', tool({
        name: 'gmail_search', level: 0, untrusted: true, filler: 'Je regarde tes mails.', description: 'Chercher des mails (syntaxe de recherche Gmail).',
        input: z.object({ query: z.string().max(300).default('newer_than:7d in:inbox'), max: z.number().int().min(1).max(15).default(8) }),
        run: async (a) => ({ data: ((await call('gmail.search_emails', { query: a.query, max_results: a.max })).emails ?? []).map((e: any) => ({ threadId: e.thread_id, messages: e.id, de: e.from_, a: e.to, objet: e.subject, date: e.email_ts, extrait: e.snippet })) }),
      })],
      ['gmail.read_email_thread', tool({
        name: 'gmail_read', level: 0, untrusted: true, filler: 'Je lis le fil.', description: 'Lire un fil Gmail.',
        input: z.object({ threadId: z.string().min(1).max(100) }),
        run: async (a) => ({ data: clip(await call('gmail.read_email_thread', { thread_id: a.threadId, max_messages: 6 })) }),
      })],
      ['gmail.create_draft', tool({
        name: 'gmail_create_draft', level: 1, filler: 'Je prépare le brouillon.', description: 'Créer un brouillon Gmail (rien n’est envoyé).',
        input: mail, title: (a) => `Brouillon à ${a.to.join(', ')} : ${a.subject}`,
        run: async (a) => { await sendMail('gmail.create_draft', a); return { data: { ok: true } }; },
      })],
      ['gmail.send_email', tool({
        name: 'gmail_send', level: 2, description: 'Proposer l’envoi d’un mail. Rien ne part sans le clic de Gabriel.',
        input: mail, title: (a) => `Envoyer à ${a.to.join(', ')} : ${a.subject}`,
        run: async (a) => { await sendMail('gmail.send_email', a); return { data: { ok: true } }; },
      })],
    ]),
    connector('calendar', 'Agenda', 'google_calendar.search', [
      ['google_calendar.search', tool({
        name: 'calendar_events', level: 0, filler: 'Je regarde ton agenda.', description: 'Événements Google Agenda entre deux dates ISO 8601 avec fuseau.',
        input: z.object({ from: iso, to: iso, q: z.string().max(100).optional() }),
        run: async (a) => {
          const events = (await call('google_calendar.search', { time_min: a.from, time_max: a.to, max_results: 30, ...(a.q ? { query: a.q } : {}) })).events ?? [];
          return {
            data: events.map((e: any) => ({ id: e.id, titre: e.summary, debut: e.start, fin: e.end, lieu: e.location, description: e.description?.slice(0, 500), participants: Array.isArray(e.attendees) ? e.attendees.map((p: any) => p.email) : undefined })),
            untrusted: events.some((e: any) => e.organizer && !e.organizer.is_self),
          };
        },
      })],
      ['google_calendar.create_event', tool({
        name: 'calendar_create_event', filler: "J'ajoute à l'agenda.", description: 'Créer un événement. Avec des participants (invitation), Gabriel doit valider.',
        level: (a) => (a.attendees?.length ? 2 : 1),
        input: z.object({ summary: z.string().min(1).max(200), start: iso, end: iso, description: z.string().max(4000).optional(), attendees: z.array(z.email()).max(20).optional() }),
        title: (a) => (a.attendees?.length ? `Inviter ${a.attendees.join(', ')} : ${a.summary}` : `Événement : ${a.summary}`),
        run: async (a) => ({ data: clip(await call('google_calendar.create_event', { title: a.summary, start_time: a.start, end_time: a.end, timezone_str: timeZone, description: a.description, attendees: a.attendees ?? [], notify: Boolean(a.attendees?.length) })) }),
      })],
    ]),
    connector('drive', 'Drive', 'google_drive.search', [
      ['google_drive.search', tool({
        name: 'drive_search', level: 0, untrusted: true, filler: 'Je cherche dans Drive.', description: 'Chercher des fichiers Drive.',
        input: z.object({ query: z.string().min(1).max(200) }),
        run: async (a) => ({ data: ((await call('google_drive.search', { query: a.query, topn: 10 })).results ?? []).map((f: any) => ({ titre: f.title, type: f.mime_type, modifie: f.updated_at, url: f.url })) }),
      })],
      ['google_drive.fetch', tool({
        name: 'drive_read', level: 0, untrusted: true, description: 'Lire un fichier Drive à partir de son url.',
        input: z.object({ url: z.url().refine((u) => /^https:\/\/(docs|drive)\.google\.com\//.test(u), 'URL Google Drive attendue') }),
        run: async (a) => ({ data: clip(await call('google_drive.fetch', { url: a.url }), 8000) }),
      })],
    ]),
    connector('github', 'GitHub', 'github.search_issues', [
      ['github.search_issues', tool({
        name: 'github_search', level: 0, untrusted: true, filler: 'Je regarde GitHub.', description: 'Issues et pull requests (syntaxe de recherche GitHub).',
        input: z.object({ query: z.string().max(300).default('involves:@me is:open'), max: z.number().int().min(1).max(30).default(10) }),
        run: async (a) => ({ data: ((await call('github.search_issues', { query: a.query, topn: a.max, sort: 'updated' })).issues ?? []).map((i: any) => ({ id: i.id ?? i.url, titre: i.title, numero: i.number, etat: i.state, modifie: i.updated_at, url: i.html_url ?? i.url })) }),
      })],
      ['github.create_issue', tool({
        name: 'github_create_issue', level: 2, description: 'Proposer la création d’une issue. Gabriel valide.',
        input: z.object({ repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/), title: z.string().min(1).max(200), body: z.string().max(10_000).default('') }),
        title: (a) => `Issue dans ${a.repo} : ${a.title}`,
        run: async (a) => ({ data: clip(await call('github.create_issue', { repository_full_name: a.repo, title: a.title, body: a.body })) }),
      })],
    ]),
    connector('notion', 'Notion', 'notion.search', [
      ['notion.search', tool({
        name: 'notion_search', level: 0, untrusted: true, filler: 'Je cherche dans Notion.', description: 'Chercher des pages Notion.',
        input: z.object({ query: z.string().min(1).max(200) }),
        run: async (a) => ({ data: clip(await call('notion.search', { query: a.query, page_size: 8 })) }),
      })],
      ['notion.fetch', tool({
        name: 'notion_read', level: 0, untrusted: true, description: 'Lire une page Notion (identifiant ou url).',
        input: z.object({ pageId: z.string().min(10).max(300) }),
        run: async (a) => ({ data: clip(await call('notion.fetch', { id: a.pageId }), 8000) }),
      })],
    ]),
    connector('slack', 'Slack', 'slack.slack_search_public_and_private', [
      ['slack.slack_search_public_and_private', tool({
        name: 'slack_search', level: 0, untrusted: true, filler: 'Je regarde Slack.', description: 'Chercher des messages Slack.',
        input: z.object({ query: z.string().min(1).max(300) }),
        run: async (a) => ({ data: clip(await call('slack.slack_search_public_and_private', { natural_language_query: a.query, limit: 10 }), 8000) }),
      })],
      ['slack.slack_send_message', tool({
        name: 'slack_send', level: 2, description: 'Proposer un message Slack. Rien ne part sans le clic de Gabriel.',
        input: z.object({ channelId: z.string().regex(/^[A-Z0-9]{6,}$/), message: z.string().min(1).max(4000) }),
        title: (a) => `Slack ${a.channelId}`,
        run: async (a) => ({ data: clip(await call('slack.slack_send_message', { channel_id: a.channelId, message: a.message })) }),
      })],
    ]),
  ].filter((c): c is Connector => c !== null);
}
