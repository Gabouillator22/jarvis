import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Connector, ConnectorDeps, ConnectorFactory } from './types.js';

/** Ajouter un connecteur = ajouter un fichier dans connectors/ (export default une ConnectorFactory). */
/** Un connecteur ChatGPT remplace celui à clés tant que ses clés manquent. */
export function preferKeys(keyed: Connector[], fallback: Connector[]): Connector[] {
  const ready = new Set(keyed.filter((c) => !c.missing.length).map((c) => c.id));
  const extra = fallback.filter((c) => !ready.has(c.id));
  const replaced = new Set(extra.map((c) => c.id));
  return [...keyed.filter((c) => !replaced.has(c.id)), ...extra];
}

export async function loadConnectors(deps: ConnectorDeps): Promise<Connector[]> {
  const dir = join(dirname(fileURLToPath(import.meta.url)), 'connectors');
  const files = readdirSync(dir).filter((f) => /\.(js|ts)$/.test(f) && !f.endsWith('.d.ts')).sort();
  const out: Connector[] = [];
  for (const file of files) {
    const mod = (await import(pathToFileURL(join(dir, file)).href)) as { default: ConnectorFactory };
    out.push(mod.default(deps));
  }
  return out;
}
