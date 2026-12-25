import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Connector, ConnectorDeps, ConnectorFactory } from './types.js';

/** Ajouter un connecteur = ajouter un fichier dans connectors/ (export default une ConnectorFactory). */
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
