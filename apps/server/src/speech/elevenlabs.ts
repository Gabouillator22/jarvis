import type { Config } from '../config.js';
import type { Costs } from '../costs.js';
import type { TextToSpeech } from './types.js';

/** Voix par défaut « Daniel » (grave, posée, parle français avec Flash) : à confirmer à l'oreille. */
export const DEFAULT_VOICE = 'onwK4e9ZLuTAKqWW03F9';

export class ElevenLabsTts implements TextToSpeech {
  /** Raison affichée quand on retombe sur la voix du navigateur. */
  notice?: string;
  constructor(private config: Config, private costs: Costs, private f: typeof fetch = fetch) {}
  ready() { return Boolean(this.config.env.ELEVENLABS_API_KEY) && !this.notice; }

  async speak(text: string, signal: AbortSignal) {
    if (!this.costs.canSpeak(text.length)) {
      this.notice = 'Quota voix du mois épuisé : voix du navigateur.';
      throw new Error(this.notice);
    }
    const voice = this.config.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE;
    const res = await this.f(`https://api.elevenlabs.io/v1/text-to-speech/${voice}/stream?output_format=mp3_44100_64`, {
      method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      headers: { 'xi-api-key': this.config.env.ELEVENLABS_API_KEY!, 'content-type': 'application/json' },
      body: JSON.stringify({ text, model_id: 'eleven_flash_v2_5', language_code: 'fr' }),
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
