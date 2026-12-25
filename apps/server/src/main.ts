import { randomBytes } from 'node:crypto';
import { buildApp } from './app.js';
import { ApiBrain } from './brain/api.js';
import { CodexBrain } from './brain/codex.js';
import type { Brain } from './brain/types.js';
import { loadConfig } from './config.js';
import { Conversation } from './conversation.js';
import { Costs } from './costs.js';
import { openDb } from './db.js';
import { Gateway } from './gateway/gateway.js';
import { loadConnectors } from './gateway/load.js';
import { Memories } from './memory.js';
import { instructions } from './persona.js';
import { Scheduler } from './scheduler.js';
import { ElevenLabsTts } from './speech/elevenlabs.js';
import { OpenAiStt } from './speech/openai-stt.js';
import { Telegram } from './telegram.js';

const config = loadConfig();
const db = openDb(config.dbPath, config.migrationsDir);
const costs = new Costs(db, config.prices);
const memories = new Memories(db);
const gateway = new Gateway(db, await loadConnectors({ config, env: config.env, memories, fetch }));
const mcpToken = randomBytes(32).toString('hex');
const brain: Brain = config.brain === 'api'
  ? new ApiBrain(config, costs, () => instructions(config))
  : new CodexBrain({ config, mcpToken, mcpUrl: `http://127.0.0.1:${config.port}/mcp`, instructions: () => instructions(config) });
const stt = new OpenAiStt(config, costs);
const tts = new ElevenLabsTts(config, costs);
const conversation = new Conversation(db, brain, gateway, memories, tts, config.tz);
let pageCount = () => 0;
const telegram = new Telegram({ token: config.env.TELEGRAM_BOT_TOKEN, ownerId: config.env.TELEGRAM_OWNER_ID, conversation, gateway, pageOpen: () => pageCount() > 0 });
const { app, clientCount } = await buildApp({ config, brain, conversation, gateway, memories, costs, stt, tts, mcpToken, telegram: () => telegram.ready() });
pageCount = clientCount;

// Boucle locale uniquement : l'accès distant passe par tailscale serve.
await app.listen({ host: '127.0.0.1', port: config.port });
console.log(`Jarvis écoute sur http://127.0.0.1:${config.port}`);
void gateway.probe();
brain.prewarm().catch((e: Error) => console.error(`Cerveau : ${e.message}`));
telegram.start();
const scheduler = new Scheduler(db, gateway, conversation, brain, config.tz);
if (config.scheduler) scheduler.start();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    scheduler.stop();
    telegram.stop();
    brain.close();
    void app.close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
