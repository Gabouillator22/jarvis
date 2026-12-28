import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from './app.js';
import { ApiBrain } from './brain/api.js';
import { CodexBrain } from './brain/codex.js';
import type { Brain } from './brain/types.js';
import { loadConfig, root } from './config.js';
import { Connections } from './connections.js';
import { PHRASES } from './fillers.js';
import { Conversation } from './conversation.js';
import { Costs } from './costs.js';
import { openDb } from './db.js';
import { ChatGptApps } from './gateway/apps.js';
import { chatgptConnectors } from './gateway/chatgpt.js';
import { Gateway } from './gateway/gateway.js';
import { GoogleOAuth } from './google-oauth.js';
import { loadConnectors, preferKeys } from './gateway/load.js';
import type { ConnectorDeps } from './gateway/types.js';
import { Memories } from './memory.js';
import { instructions } from './persona.js';
import { Scheduler } from './scheduler.js';
import { ElevenLabsTts } from './speech/elevenlabs.js';
import { KokoroTts } from './speech/kokoro.js';
import { ElevenLabsStt, firstReady } from './speech/elevenlabs-stt.js';
import { FallbackBrain } from './brain/fallback.js';
import { SpareBrain } from './brain/spare.js';
import { HermesBrain } from './brain/hermes.js';
import { Initiatives, thinking } from './initiative.js';
import { MacHub } from './mac.js';
import { OpenAiStt } from './speech/openai-stt.js';
import { Telegram } from './telegram.js';

const config = loadConfig();
const db = openDb(config.dbPath, config.migrationsDir);
const costs = new Costs(db, config.prices);
const memories = new Memories(db);
// Profil de départ, fourni hors git : l'entretien le remplace ensuite.
const seed = join(root, 'apps/server/profile.seed.md');
if (!existsSync(config.profilePath) && existsSync(seed)) copyFileSync(seed, config.profilePath);
// Avant les connecteurs : les clés saisies dans la page complètent l'environnement.
const connections = new Connections(config.dataDir, config.env);
const mac = new MacHub(config.dataDir);
const connectorDeps: ConnectorDeps = { config, env: config.env, memories, fetch, mac };
const gateway = new Gateway(db, await loadConnectors(connectorDeps));
// Fixe quand Hermes est le cerveau : son profil doit retrouver la gateway après un redémarrage.
const mcpToken = config.env.JARVIS_MCP_TOKEN || randomBytes(32).toString('hex');
const codex = () => new CodexBrain({ config, mcpToken, mcpUrl: `http://127.0.0.1:${config.port}/mcp`, instructions: () => instructions(config) });
/** Réfléchit seul en arrière-plan : aucun outil, aucune gateway, aucun web. */
const thinker = new CodexBrain({ config, mcpToken: '', mcpUrl: '', isolated: true, instructions: () => thinking(config) });
const primary: Brain = config.brain === 'api'
  ? new ApiBrain(config, costs, () => instructions(config))
  : config.brain === 'hermes' && config.env.HERMES_API_KEY
    ? new FallbackBrain(new HermesBrain(config, () => instructions(config)), codex(), () => thinker.quota())
    : codex();
/** Quota épuisé ou cerveau en panne : Groq prend le relais, avec la même personnalité et la même gateway. */
const brain: Brain = new FallbackBrain(primary, new SpareBrain(config, gateway, () => instructions(config)), () => thinker.quota());
const stt = firstReady(new OpenAiStt(config, costs), new ElevenLabsStt(config, costs));
/** Voix gratuite du serveur si elle est installée ; JARVIS_TTS=elevenlabs pour revenir à ElevenLabs. */
const kokoro = new KokoroTts({ dir: config.env.JARVIS_KOKORO_DIR ?? '/opt/jarvis-voice', voice: config.env.JARVIS_KOKORO_VOICE });
const tts = config.env.JARVIS_TTS !== 'elevenlabs' && kokoro.installed() ? kokoro : new ElevenLabsTts(config, costs);
const conversation = new Conversation(db, brain, gateway, memories, tts, config.tz);
connectorDeps.tell = (text) => conversation.tell(text);
gateway.on('report', connectorDeps.tell);
/** Pages au premier plan : un onglet oublié ne fait pas taire Telegram. */
let pagesVisible = () => 0;
const initiative = new Initiatives({ db, gateway, conversation, memories, thinker, tz: config.tz });
const telegram = new Telegram({ token: config.env.TELEGRAM_BOT_TOKEN, ownerId: config.env.TELEGRAM_OWNER_ID, conversation, gateway, pageOpen: () => pagesVisible() > 0 });
const apps = new ChatGptApps(config);
/** Ce qui est déjà branché sur le compte ChatGPT n'a besoin d'aucune clé. */
const connectAll = async () => {
  const keyed = await loadConnectors(connectorDeps);
  const available = await apps.available().catch((e: Error) => { console.error(`Connecteurs ChatGPT : ${e.message}`); return new Set<string>(); });
  gateway.load(preferKeys(keyed, chatgptConnectors(apps, available, config.tz)));
};
const reload = async () => {
  apps.close();
  await connectAll();
  tts.notice = undefined;
  telegram.configure(config.env.TELEGRAM_BOT_TOKEN, config.env.TELEGRAM_OWNER_ID);
  await gateway.probe();
  // Le cerveau redémarre pour voir la nouvelle liste d'outils.
  brain.close();
  brain.prewarm().catch((e: Error) => console.error(`Cerveau : ${e.message}`));
};
const oauth = new GoogleOAuth(config.env);
const { app, visibleCount } = await buildApp({ config, brain, conversation, gateway, memories, costs, stt, tts, mcpToken, telegram: () => telegram.ready(), connections, oauth, reload, mac, initiative });
mac.onChange = () => { void gateway.probe(); };
pagesVisible = visibleCount;

// Boucle locale uniquement : l'accès distant passe par tailscale serve.
await app.listen({ host: '127.0.0.1', port: config.port });
console.log(`Jarvis écoute sur http://127.0.0.1:${config.port}`);
void connectAll().then(() => { brain.reset(); return gateway.probe(); }).then(() => brain.prewarm()).catch((e: Error) => console.error(e.message));
brain.prewarm().catch((e: Error) => console.error(`Cerveau : ${e.message}`));
telegram.start();
if (tts === kokoro) kokoro.prewarm(PHRASES).catch((e: Error) => console.error(`Voix : ${e.message}`));
const scheduler = new Scheduler(db, gateway, conversation, brain, config.tz, undefined, Number(config.env.JARVIS_WATCH_MINUTES ?? 30));
if (config.scheduler) { scheduler.start(); initiative.start(); }

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    scheduler.stop();
    initiative.stop();
    telegram.stop();
    kokoro.close();
    brain.close();
    apps.close();
    void app.close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
