import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { tool, type ConnectorFactory } from '../types.js';

/** Mémoire et profil : locaux, toujours disponibles. */
const factory: ConnectorFactory = ({ memories, config }) => ({
  id: 'memory',
  label: 'Mémoire',
  missing: [],
  tools: [
    tool({
      name: 'memory_recall', level: 0, description: 'Chercher dans les faits retenus (8 au maximum).',
      input: z.object({ query: z.string().min(1).max(200) }),
      run: async (a) => ({ data: memories.search(a.query) }),
    }),
    tool({
      name: 'memory_remember', level: 1,
      description: 'Retenir un fait durable sur Gabriel. Jamais une donnée vivante (tâche, agenda, CRM).',
      input: z.object({ content: z.string().min(3).max(500), type: z.enum(['fait', 'preference', 'client', 'objectif']).default('fait'), source: z.string().max(100).default('conversation') }),
      title: (a) => `Retenu : ${a.content}`,
      run: async (a) => { const m = memories.add(a.content, a.type, a.source); return { data: m, undo: { id: m.id } }; },
      undo: async ({ id }) => memories.forget(id),
    }),
    tool({
      name: 'profile_save', level: 1,
      description: 'Écrire PROFILE.md (environ 800 mots) après l’entretien : activité, offre, clients, objectifs chiffrés, horaires, ton, interdits. Fournir le document complet.',
      input: z.object({ markdown: z.string().min(100).max(8000) }),
      title: () => 'Profil mis à jour',
      run: async (a) => {
        const previous = existsSync(config.profilePath) ? readFileSync(config.profilePath, 'utf8') : '';
        writeFileSync(config.profilePath, a.markdown, { mode: 0o600 });
        return { data: { ok: true }, undo: { previous } };
      },
      undo: async ({ previous }) => writeFileSync(config.profilePath, previous, { mode: 0o600 }),
    }),
  ],
});
export default factory;
