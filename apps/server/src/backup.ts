import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MAGIC = Buffer.from('JARVISB1');
const KEEP = 14;

/** Copie cohérente de la base (VACUUM INTO) et du profil, chiffrée en AES-256-GCM. 14 fichiers gardés. */
export function backup(dataDir: string, outDir: string, passphrase: string, date = new Date()): string {
  if (passphrase.length < 16) throw new Error('JARVIS_BACKUP_KEY : 16 caractères au minimum');
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const copy = join(outDir, `.tmp-${process.pid}.sqlite`);
  rmSync(copy, { force: true });
  const db = new DatabaseSync(join(dataDir, 'jarvis.sqlite'));
  try {
    db.exec(`vacuum into '${copy.replaceAll("'", "''")}'`);
  } finally {
    db.close();
  }
  const profile = join(dataDir, 'PROFILE.md');
  const plain = Buffer.from(JSON.stringify({ db: readFileSync(copy).toString('base64'), profile: existsSync(profile) ? readFileSync(profile, 'utf8') : null }));
  rmSync(copy);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(passphrase, salt, 32), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  const file = join(outDir, `jarvis-${date.toISOString().replace(/[:.]/g, '-')}.enc`);
  writeFileSync(file, Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]), { mode: 0o600 });
  const all = readdirSync(outDir).filter((f) => /^jarvis-.*\.enc$/.test(f)).sort();
  for (const old of all.slice(0, -KEEP)) rmSync(join(outDir, old));
  return file;
}

export function restore(file: string, targetDir: string, passphrase: string) {
  const raw = readFileSync(file);
  if (!raw.subarray(0, 8).equals(MAGIC)) throw new Error('Fichier de sauvegarde inconnu');
  const decipher = createDecipheriv('aes-256-gcm', scryptSync(passphrase, raw.subarray(8, 24), 32), raw.subarray(24, 36));
  decipher.setAuthTag(raw.subarray(36, 52));
  const { db, profile } = JSON.parse(Buffer.concat([decipher.update(raw.subarray(52)), decipher.final()]).toString());
  mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  const target = join(targetDir, 'jarvis.sqlite');
  if (existsSync(target)) throw new Error(`${target} existe déjà : restaurer dans un dossier vide`);
  writeFileSync(target, Buffer.from(db, 'base64'), { mode: 0o600 });
  if (profile !== null) writeFileSync(join(targetDir, 'PROFILE.md'), profile, { mode: 0o600 });
  return target;
}

// node apps/server/dist/backup.js backup | restore <fichier> <dossier vide>
if (process.argv[1]?.endsWith('backup.js')) {
  const { loadConfig } = await import('./config.js');
  const config = loadConfig();
  const key = config.env.JARVIS_BACKUP_KEY ?? '';
  const [command, file, target] = process.argv.slice(2);
  if (command === 'backup') console.log(backup(config.dataDir, config.env.JARVIS_BACKUP_DIR ?? join(config.dataDir, 'backups'), key));
  else if (command === 'restore' && file && target) console.log(restore(file, target, key));
  else { console.error('usage : backup.js backup | restore <fichier> <dossier>'); process.exit(1); }
}
