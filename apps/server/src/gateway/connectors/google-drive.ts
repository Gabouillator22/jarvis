import { z } from 'zod';
import { googleClient } from '../google.js';
import { tool, type ConnectorFactory } from '../types.js';

const base = 'https://www.googleapis.com/drive/v3/files';

const factory: ConnectorFactory = ({ env, fetch }) => {
  const google = googleClient(env, fetch);
  return {
    id: 'drive',
    label: 'Drive',
    missing: google.missing,
    probe: async () => { await google.api(`${base}?pageSize=1`); },
    tools: [
      tool({
        name: 'drive_search', level: 0, untrusted: true, filler: 'Je cherche dans Drive.', description: 'Chercher des fichiers Drive par mots contenus.',
        input: z.object({ query: z.string().min(1).max(200) }),
        run: async (a) => {
          const q = `fullText contains '${a.query.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}' and trashed = false`;
          return { data: (await google.api(`${base}?${new URLSearchParams({ q, pageSize: '10', fields: 'files(id,name,mimeType,modifiedTime,webViewLink)' })}`)).files };
        },
      }),
      tool({
        name: 'drive_read', level: 0, untrusted: true, description: 'Lire le texte d’un Google Doc ou d’un Google Sheet (première feuille).',
        input: z.object({ fileId: z.string().regex(/^[\w-]{10,}$/) }),
        run: async (a) => {
          const file = await google.api(`${base}/${a.fileId}?fields=name,mimeType`);
          const type = file.mimeType === 'application/vnd.google-apps.spreadsheet' ? 'text/csv' : 'text/plain';
          if (!String(file.mimeType).startsWith('application/vnd.google-apps.')) throw new Error('Seuls les Google Docs et Sheets sont lisibles.');
          return { data: { nom: file.name, texte: (await google.text(`${base}/${a.fileId}/export?${new URLSearchParams({ mimeType: type })}`)).slice(0, 8000) } };
        },
      }),
    ],
  };
};
export default factory;
