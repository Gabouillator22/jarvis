import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export interface Prices {
  sttUsdPerMinute: number;
  apiCapUsd: number;
  ttsCharCapPerMonth: number;
  ttsFlatUsdPerMonth: number;
  apiBrainUsdPerMTokIn: number;
  apiBrainUsdPerMTokOut: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const envFile = env.JARVIS_ENV_FILE ?? join(homedir(), '.jarvis', 'jarvis.env');
  // systemd injecte déjà les variables en production ; ce fichier sert au local.
  if (env === process.env && existsSync(envFile)) process.loadEnvFile(envFile);
  const dataDir = env.JARVIS_DATA_DIR ?? join(homedir(), '.jarvis', 'data');
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const port = Number(env.JARVIS_PORT ?? 3300);
  return {
    env,
    port,
    dataDir,
    workDir: join(dataDir, 'workdir'),
    dbPath: join(dataDir, 'jarvis.sqlite'),
    profilePath: join(dataDir, 'PROFILE.md'),
    webDir: join(root, 'apps/web/dist'),
    migrationsDir: join(root, 'apps/server/migrations'),
    tz: env.JARVIS_TZ ?? 'Asia/Bangkok',
    accessCode: env.JARVIS_ACCESS_CODE || undefined,
    origins: (env.JARVIS_ALLOWED_ORIGINS ?? `http://localhost:${port},http://127.0.0.1:${port},http://localhost:5173`).split(',').map((s) => s.trim()).filter(Boolean),
    scheduler: env.JARVIS_SCHEDULER === 'on',
    brain: (env.JARVIS_BRAIN === 'api' || env.JARVIS_BRAIN === 'hermes' ? env.JARVIS_BRAIN : 'codex') as 'api' | 'codex' | 'hermes',
    fastModel: env.JARVIS_MODEL_FAST ?? 'gpt-5.6-luna',
    deepModel: env.JARVIS_MODEL_DEEP ?? 'gpt-6-astra',
    codexBin: env.JARVIS_CODEX_BIN ?? join(root, 'node_modules/.bin/codex'),
    codexHome: env.JARVIS_CODEX_HOME || undefined,
    prices: JSON.parse(readFileSync(join(root, 'apps/server/prices.json'), 'utf8')) as Prices,
  };
}
export type Config = ReturnType<typeof loadConfig>;
