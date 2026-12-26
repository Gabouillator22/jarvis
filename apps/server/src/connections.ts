import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Connection } from '@jarvis/shared';

interface Field { env: string; label: string; secret?: boolean; optional?: boolean; pattern?: RegExp; error?: string }
interface Entry { id: string; label: string; help: string; url?: string; fields: Field[]; oauth?: 'google' }

/** Ce que le menu Connexions peut écrire. Toute variable hors de cette liste est refusée. */
export const CATALOG: Entry[] = [
  { id: 'google', label: 'Google (Gmail, Agenda, Drive)', oauth: 'google', url: 'https://console.cloud.google.com/apis/credentials',
    help: 'Crée un client OAuth « Application Web » avec l’URI de redirection ci-dessous, active les API Gmail, Calendar et Drive, colle l’ID et le secret, puis clique sur « Se connecter avec Google ».',
    fields: [{ env: 'GOOGLE_CLIENT_ID', label: 'ID client' }, { env: 'GOOGLE_CLIENT_SECRET', label: 'Secret client', secret: true }] },
  { id: 'github', label: 'GitHub', url: 'https://github.com/settings/personal-access-tokens/new',
    help: 'Jeton « fine-grained » : Issues en lecture et écriture, Pull requests et Metadata en lecture.',
    fields: [{ env: 'GITHUB_TOKEN', label: 'Jeton', secret: true }] },
  { id: 'airtable', label: 'CRM (Airtable)', url: 'https://airtable.com/create/tokens',
    help: 'Droits data.records:read, data.records:write, schema.bases:read, limités à tes bases CRM.',
    fields: [{ env: 'AIRTABLE_TOKEN', label: 'Jeton', secret: true }, { env: 'AIRTABLE_BASE_IDS', label: 'Bases autorisées (vide = celles du jeton)', optional: true }] },
  { id: 'notion', label: 'Notion', url: 'https://www.notion.so/profile/integrations',
    help: 'Crée une intégration interne, puis partage avec elle les pages que Jarvis peut lire.',
    fields: [{ env: 'NOTION_TOKEN', label: 'Jeton', secret: true }] },
  { id: 'endurance', label: 'Endurance', help: 'Jeton du serveur MCP Endurance.', fields: [{ env: 'ENDURANCE_MCP_TOKEN', label: 'Jeton', secret: true }] },
  { id: 'stripe', label: 'Stripe (lecture seule)', url: 'https://dashboard.stripe.com/apikeys',
    help: 'Uniquement une clé restreinte en lecture (rk_…). La clé secrète est refusée.',
    fields: [{ env: 'STRIPE_RESTRICTED_KEY', label: 'Clé restreinte', secret: true, pattern: /^rk_(live|test)_\w+$/, error: 'Il faut une clé restreinte qui commence par rk_' }] },
  { id: 'telegram', label: 'Telegram', url: 'https://t.me/BotFather',
    help: 'Crée un bot avec @BotFather. Ton identifiant numérique est donné par @userinfobot.',
    fields: [{ env: 'TELEGRAM_BOT_TOKEN', label: 'Jeton du bot', secret: true }, { env: 'TELEGRAM_OWNER_ID', label: 'Ton identifiant', pattern: /^\d+$/, error: 'Identifiant numérique attendu' }] },
  { id: 'groq', label: 'Cerveau de secours (Groq)', url: 'https://console.groq.com/keys',
    help: 'Prend le relais quand le quota ChatGPT est épuisé. Les demandes, et ce qu’il lit pour y répondre, passent alors par Groq.',
    fields: [{ env: 'GROQ_API_KEY', label: 'Clé API', secret: true, pattern: /^gsk_\w+$/, error: 'Une clé Groq commence par gsk_' }] },
  { id: 'openai', label: 'Transcription (OpenAI)', url: 'https://platform.openai.com/api-keys',
    help: 'Nécessaire pour te comprendre à la voix. Fixe un plafond de 4 $ par mois.',
    fields: [{ env: 'OPENAI_API_KEY', label: 'Clé API', secret: true }] },
  { id: 'elevenlabs', label: 'Voix (ElevenLabs)', url: 'https://elevenlabs.io/app/settings/api-keys',
    help: 'Sert à sa voix et à la transcription de la tienne (droits Text to Speech, Speech to Text, Voices). La voix par défaut est « Daniel », britannique.',
    fields: [{ env: 'ELEVENLABS_API_KEY', label: 'Clé API', secret: true }, { env: 'ELEVENLABS_VOICE_ID', label: 'Identifiant de voix', optional: true, pattern: /^\w+$/ }] },
];

const fieldOf = (id: string, env: string) => CATALOG.find((e) => e.id === id)?.fields.find((f) => f.env === env);
/** Obtenu par OAuth, jamais saisi à la main. */
const EXTRA: Record<string, string[]> = { google: ['GOOGLE_REFRESH_TOKEN'] };

/** Clés saisies dans la page : écrites sur le serveur (fichier 600), jamais renvoyées au navigateur. */
export class Connections {
  private file: string;
  private stored: Record<string, string> = {};
  private base: Record<string, string | undefined> = {};

  constructor(dataDir: string, private env: NodeJS.ProcessEnv) {
    this.file = join(dataDir, 'connections.json');
    if (existsSync(this.file)) this.stored = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, string>;
    for (const [name, value] of Object.entries(this.stored)) this.apply(name, value);
  }

  private apply(name: string, value: string | undefined) {
    if (!(name in this.base)) this.base[name] = this.env[name];
    const next = value ?? this.base[name];
    if (next) this.env[name] = next;
    else delete this.env[name];
  }

  private persist() {
    writeFileSync(this.file, JSON.stringify(this.stored), { mode: 0o600 });
    chmodSync(this.file, 0o600);
  }

  set(id: string, values: Record<string, string>) {
    const clean = Object.entries(values).map(([name, raw]) => [name, raw.trim()] as const).filter(([, v]) => v);
    if (!clean.length) throw new Error('Rien à enregistrer');
    for (const [name, value] of clean) {
      const field = fieldOf(id, name);
      if (!field) throw new Error('Champ inconnu');
      if (/[\r\n]/.test(value) || value.length > 500 || (field.pattern && !field.pattern.test(value))) throw new Error(field.error ?? `${field.label} : valeur invalide`);
    }
    for (const [name, value] of clean) { this.stored[name] = value; this.apply(name, value); }
    this.persist();
  }

  setToken(name: 'GOOGLE_REFRESH_TOKEN', value: string) {
    this.stored[name] = value;
    this.apply(name, value);
    this.persist();
  }

  /** Efface aussi la valeur venue du fichier d'environnement, jusqu'au prochain démarrage. */
  remove(id: string) {
    const entry = CATALOG.find((e) => e.id === id);
    if (!entry) throw new Error('Connexion inconnue');
    for (const name of [...entry.fields.map((f) => f.env), ...(EXTRA[id] ?? [])]) {
      delete this.stored[name];
      delete this.env[name];
      delete this.base[name];
    }
    this.persist();
  }

  list(): Connection[] {
    return CATALOG.map((e) => {
      const required = [...e.fields.filter((f) => !f.optional).map((f) => f.env), ...(EXTRA[e.id] ?? [])];
      return {
        id: e.id, label: e.label, help: e.help, url: e.url, oauth: e.oauth,
        connected: required.every((name) => Boolean(this.env[name])),
        fields: e.fields.map((f) => ({ env: f.env, label: f.label, secret: Boolean(f.secret), set: Boolean(this.env[f.env]) })),
      };
    });
  }
}
