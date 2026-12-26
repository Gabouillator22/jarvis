import { z } from 'zod';
import { tool, type ConnectorFactory } from '../types.js';

/** Ouvrir et lire sur le Mac. Ouvrir est une écriture : après du contenu tiers, il faut un clic. */
const mac: ConnectorFactory = ({ mac }) => {
  const run = (method: string) => async (args: Record<string, unknown>) => ({ data: await mac!.call(method, args) });
  return {
    id: 'mac', label: 'Mac', missing: mac ? [] : ['compagnon Mac'],
    probe: mac ? async () => { await mac.call('ping', {}, 4000); } : undefined,
    tools: [
      tool({ name: 'mac_open_url', level: 1, description: 'Ouvrir une page web dans le navigateur du Mac (ex. https://calendar.google.com).', input: z.object({ url: z.url({ protocol: /^https?$/ }).max(2000) }), title: (a) => `Ouvrir ${a.url}`, run: run('open_url') }),
      tool({ name: 'mac_open_app', level: 1, description: 'Ouvrir une application du Mac par son nom.', input: z.object({ name: z.string().regex(/^[\p{L}\p{N} .&+-]{1,60}$/u) }), title: (a) => `Ouvrir ${a.name}`, run: run('open_app') }),
      tool({ name: 'mac_find_files', level: 0, untrusted: true, description: 'Chercher des fichiers par nom dans Documents, Bureau et Téléchargements du Mac.', input: z.object({ query: z.string().min(2).max(100) }), run: run('find_files') }),
      tool({ name: 'mac_read_file', level: 0, untrusted: true, description: 'Lire un fichier texte du Mac (chemin donné par mac_find_files).', input: z.object({ path: z.string().min(1).max(500) }), run: run('read_file') }),
      tool({ name: 'mac_open_file', level: 1, description: 'Ouvrir un document du Mac dans son application.', input: z.object({ path: z.string().min(1).max(500) }), title: (a) => `Ouvrir ${a.path}`, run: run('open_file') }),
    ],
  };
};
export default mac;
