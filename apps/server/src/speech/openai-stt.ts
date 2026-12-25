import type { Config } from '../config.js';
import type { Costs } from '../costs.js';
import type { SpeechToText } from './types.js';

/** Durée d'un WAV PCM 16 bits mono 16 kHz produit par le navigateur. */
export const wavSeconds = (wav: Buffer) => Math.max(0, wav.length - 44) / 32_000;

export class OpenAiStt implements SpeechToText {
  constructor(private config: Config, private costs: Costs, private f: typeof fetch = fetch) {}
  ready() { return Boolean(this.config.env.OPENAI_API_KEY); }

  async transcribe(wav: Buffer, signal?: AbortSignal) {
    if (!this.ready()) throw new Error('Transcription non connectée (OPENAI_API_KEY).');
    const minutes = wavSeconds(wav) / 60;
    const usd = minutes * this.config.prices.sttUsdPerMinute;
    if (!this.costs.canSpend(usd)) throw new Error('Plafond API du mois atteint : transcription coupée. Le chat texte reste actif.');
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
    form.set('model', this.config.env.JARVIS_STT_MODEL || 'gpt-transcribe');
    // gpt-transcribe attend languages[] (et refuse language).
    form.append('languages[]', 'fr');
    form.append('languages[]', 'en');
    const res = await this.f('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST', headers: { authorization: `Bearer ${this.config.env.OPENAI_API_KEY}` }, body: form,
      signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]),
    });
    if (!res.ok) throw new Error(`Transcription refusée (${res.status})`);
    this.costs.add('openai', 'stt_minutes', minutes, usd);
    return ((await res.json()) as { text: string }).text.trim();
  }
}
