import type { Config } from '../config.js';
import type { Costs } from '../costs.js';
import type { TextToSpeech, Voice } from './types.js';

const FRENCH = /[éèêàçùœ]|\b(je|tu|vous|monsieur|le|les|une|des|est|pas|pour|dans|bonjour)\b/i;

/** Voix par défaut « Daniel » (grave, posée, parle français avec Flash) : à confirmer à l'oreille. */
export const DEFAULT_VOICE = 'onwK4e9ZLuTAKqWW03F9';

export class ElevenLabsTts implements TextToSpeech {
  /** Raison affichée quand on retombe sur la voix du navigateur. */
  notice?: string;
  constructor(private config: Config, private costs: Costs, private f: typeof fetch = fetch) {}
  ready() { return Boolean(this.config.env.ELEVENLABS_API_KEY) && !this.notice; }

  voiceId() { return this.config.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE; }

  async voices(): Promise<Voice[]> {
    const res = await this.f('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': this.config.env.ELEVENLABS_API_KEY! }, signal: AbortSignal.timeout(10_000) });
    if (res.status === 401) throw new Error('Liste des voix refusée : active « Voices : Read » sur ta clé ElevenLabs.');
    if (!res.ok) throw new Error(`Liste des voix refusée par ElevenLabs (${res.status})`);
    const { voices } = (await res.json()) as { voices: { voice_id: string; name: string; labels?: Record<string, string>; verified_languages?: { language: string }[] }[] };
    return voices.map((v) => ({
      id: v.voice_id, name: v.name,
      detail: [v.labels?.gender, v.labels?.accent, v.labels?.description ?? v.labels?.descriptive].filter(Boolean).join(' · '),
      french: v.labels?.language === 'fr' || Boolean(v.verified_languages?.some((l) => l.language === 'fr')),
    })).sort((a, b) => Number(b.french) - Number(a.french) || Number(/^male/.test(b.detail)) - Number(/^male/.test(a.detail)));
  }

  async speak(text: string, signal: AbortSignal, options: { voice?: string; previous?: string } = {}) {
    if (!this.costs.canSpeak(text.length)) {
      this.notice = 'Quota voix du mois épuisé : voix du navigateur.';
      throw new Error(this.notice);
    }
    const voice = options.voice ?? this.voiceId();
    const res = await this.f(`https://api.elevenlabs.io/v1/text-to-speech/${voice}/stream?output_format=mp3_44100_128`, {
      method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      headers: { 'xi-api-key': this.config.env.ELEVENLABS_API_KEY!, 'content-type': 'application/json' },
      body: JSON.stringify({
        text, model_id: this.config.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5',
        // Langue imposée : sinon une phrase courte peut partir avec le mauvais accent.
        language_code: FRENCH.test(text) ? 'fr' : 'en',
        ...(options.previous ? { previous_text: options.previous } : {}),
        voice_settings: { stability: 0.45, similarity_boost: 0.8 },
      }),
    });
    if (!res.ok) {
      if ([401, 402, 429].includes(res.status)) this.notice = `ElevenLabs indisponible (${res.status}) : voix du navigateur.`;
      throw new Error(`ElevenLabs ${res.status}`);
    }
    const audio = Buffer.from(await res.arrayBuffer());
    // Forfait fixe : compté en caractères, hors plafond à l'usage.
    this.costs.add('elevenlabs', 'tts_chars', text.length, 0, false);
    return { mime: 'audio/mpeg', audio };
  }
}
