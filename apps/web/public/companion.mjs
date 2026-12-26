#!/usr/bin/env node
// Compagnon Mac de Jarvis. Liste fermée d'actions : ouvrir une page, une application ou un document, chercher et lire un fichier.
// Aucun shell, aucune écriture, aucune suppression. Ctrl+C l'arrête. Node 22 ou plus.
import { execFile } from 'node:child_process';
import { readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, join, sep } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const ROOTS = (process.env.JARVIS_DIRS?.split(',') ?? ['Documents', 'Desktop', 'Downloads'].map((d) => join(homedir(), d)));
const SECRET = /secret|passw|mot.?de.?passe|credential|token|id_rsa|id_ed25519|\.env|\.pem$|\.key$|\.p12$|auth\.json|recovery|seed.?phrase/i;
const READABLE = new Set(['.md', '.txt', '.csv', '.json', '.ts', '.js', '.py', '.css', '.yml', '.yaml', '.log']);
const OPENABLE = new Set([...READABLE].filter((e) => !['.js', '.py'].includes(e)).concat(['.pdf', '.png', '.jpg', '.jpeg', '.docx', '.xlsx', '.pptx', '.pages', '.numbers', '.mp4', '.mov']));

/** Un chemin est permis s'il est réellement (liens suivis) dans un dossier autorisé et n'a rien de sensible. */
export async function allowed(path, roots = ROOTS) {
  const real = await realpath(path);
  for (const root of roots) {
    const base = await realpath(root).catch(() => undefined);
    if (!base || !real.startsWith(base + sep)) continue;
    const inside = real.slice(base.length + 1);
    if (inside.split(sep).some((part) => part.startsWith('.') || part === 'node_modules') || SECRET.test(inside)) break;
    return real;
  }
  throw new Error('Fichier hors des dossiers autorisés ou sensible');
}

export const actions = {
  ping: async () => 'ok',
  open_url: async ({ url }) => {
    const u = new URL(url);
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Adresse refusée');
    await run('open', [u.href]);
    return 'ouvert';
  },
  open_app: async ({ name }) => {
    if (!/^[\p{L}\p{N} .&+-]{1,60}$/u.test(name) || /^-/.test(name)) throw new Error('Nom refusé');
    await run('open', ['-a', name]);
    return 'ouverte';
  },
  find_files: async ({ query }) => {
    const found = [];
    for (const root of ROOTS) {
      const { stdout } = await run('mdfind', ['-onlyin', root, '-name', String(query)], { maxBuffer: 4e6 }).catch(() => ({ stdout: '' }));
      for (const path of stdout.split('\n').filter(Boolean)) {
        if (found.length >= 25) return found;
        const ok = await allowed(path).catch(() => undefined);
        if (ok) found.push(ok);
      }
    }
    return found;
  },
  read_file: async ({ path }) => {
    const real = await allowed(path);
    if (!READABLE.has(extname(real).toLowerCase())) throw new Error('Seuls les fichiers texte se lisent');
    if ((await stat(real)).size > 300_000) throw new Error('Fichier trop gros');
    return (await readFile(real, 'utf8')).slice(0, 20_000);
  },
  open_file: async ({ path }) => {
    const real = await allowed(path);
    if (!OPENABLE.has(extname(real).toLowerCase())) throw new Error('Ce type de fichier ne s’ouvre pas à distance');
    await run('open', [real]);
    return 'ouvert';
  },
};

function connect(url, token) {
  const ws = new WebSocket(`${url.replace(/^http/, 'ws').replace(/\/$/, '')}/companion`);
  ws.onopen = () => { ws.send(JSON.stringify({ token })); console.log('Jarvis : Mac connecté. Ctrl+C pour couper.'); };
  ws.onmessage = async (e) => {
    const { id, method, params } = JSON.parse(e.data);
    if (method !== 'ping') console.log(new Date().toLocaleTimeString(), method, params?.url ?? params?.name ?? params?.path ?? params?.query ?? '');
    try {
      if (!Object.hasOwn(actions, method)) throw new Error('Action inconnue');
      ws.send(JSON.stringify({ id, result: await actions[method](params ?? {}) }));
    } catch (err) {
      ws.send(JSON.stringify({ id, error: err.message }));
    }
  };
  ws.onclose = () => setTimeout(() => connect(url, token), 5000);
  ws.onerror = () => {};
}

if (process.env.JARVIS_URL && process.env.JARVIS_TOKEN) connect(process.env.JARVIS_URL, process.env.JARVIS_TOKEN);
