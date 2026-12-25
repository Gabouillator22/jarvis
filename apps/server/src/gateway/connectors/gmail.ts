import { z } from 'zod';
import { googleClient } from '../google.js';
import { tool, type ConnectorFactory } from '../types.js';

const base = 'https://gmail.googleapis.com/gmail/v1/users/me';
const oneLine = z.string().max(300).regex(/^[^\r\n]*$/, 'Une seule ligne');
const mail = z.object({
  to: z.array(z.email()).min(1).max(10),
  subject: oneLine.min(1),
  body: z.string().min(1).max(20_000),
  threadId: z.string().max(100).optional(),
  inReplyTo: oneLine.optional(),
});
type Mail = z.infer<typeof mail>;

export function rfc822(m: Mail): string {
  const subject = `=?UTF-8?B?${Buffer.from(m.subject).toString('base64')}?=`;
  const headers = [`To: ${m.to.join(', ')}`, `Subject: ${subject}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'];
  if (m.inReplyTo) headers.push(`In-Reply-To: ${m.inReplyTo}`, `References: ${m.inReplyTo}`);
  return Buffer.from(`${headers.join('\r\n')}\r\n\r\n${Buffer.from(m.body).toString('base64')}`).toString('base64url');
}

const header = (msg: any, name: string) => msg.payload?.headers?.find((h: any) => h.name.toLowerCase() === name)?.value;
const plain = (part: any): string => {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body?.data) return Buffer.from(part.body.data, 'base64url').toString('utf8');
  return (part.parts ?? []).map(plain).join('');
};

const factory: ConnectorFactory = ({ env, fetch }) => {
  const google = googleClient(env, fetch);
  const message = (m: Mail) => ({ raw: rfc822(m), threadId: m.threadId });
  return {
    id: 'gmail',
    label: 'Gmail',
    missing: google.missing,
    probe: async () => { await google.api(`${base}/profile`); },
    tools: [
      tool({
        name: 'gmail_search', level: 0, untrusted: true, filler: 'Je regarde tes mails.',
        description: 'Chercher des fils Gmail (syntaxe de recherche Gmail). Vide = fils récents.',
        input: z.object({ query: z.string().max(300).default('newer_than:7d in:inbox'), max: z.number().int().min(1).max(15).default(8) }),
        run: async ({ query, max }) => {
          const list = await google.api(`${base}/threads?${new URLSearchParams({ q: query, maxResults: String(max) })}`);
          const threads = await Promise.all((list.threads ?? []).map(async (t: any) => {
            const full = await google.api(`${base}/threads/${t.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`);
            const last = full.messages.at(-1);
            return { threadId: t.id, de: header(last, 'from'), a: header(last, 'to'), objet: header(last, 'subject'), date: header(last, 'date'), extrait: last.snippet, messages: full.messages.length };
          }));
          return { data: threads };
        },
      }),
      tool({
        name: 'gmail_read', level: 0, untrusted: true, filler: 'Je lis le fil.',
        description: 'Lire un fil Gmail.',
        input: z.object({ threadId: z.string().min(1).max(100) }),
        run: async ({ threadId }) => {
          const full = await google.api(`${base}/threads/${encodeURIComponent(threadId)}?format=full`);
          return { data: full.messages.slice(-6).map((m: any) => ({ messageId: header(m, 'message-id'), de: header(m, 'from'), objet: header(m, 'subject'), date: header(m, 'date'), texte: (plain(m.payload) || m.snippet).slice(0, 4000) })) };
        },
      }),
      tool({
        name: 'gmail_create_draft', level: 1, filler: 'Je prépare le brouillon.',
        description: 'Créer un brouillon Gmail (rien n’est envoyé).',
        input: mail,
        title: (a) => `Brouillon à ${a.to.join(', ')} : ${a.subject}`,
        run: async (a) => { const d = await google.api(`${base}/drafts`, { method: 'POST', body: { message: message(a) } }); return { data: { draftId: d.id }, undo: { id: d.id } }; },
        undo: async ({ id }) => { await google.api(`${base}/drafts/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
      }),
      tool({
        name: 'gmail_send', level: 2,
        description: 'Proposer l’envoi d’un mail. Rien ne part sans le clic de Gabriel.',
        input: mail,
        title: (a) => `Envoyer à ${a.to.join(', ')} : ${a.subject}`,
        run: async (a) => { const r = await google.api(`${base}/messages/send`, { method: 'POST', body: message(a) }); return { data: { id: r.id } }; },
      }),
    ],
  };
};
export default factory;
