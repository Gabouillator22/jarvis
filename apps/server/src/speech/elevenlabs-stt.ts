import type { Config } from '../config.js';
import type { Costs } from '../costs.js';
import { wavSeconds } from './openai-stt.js';
import type { SpeechToText } from './types.js';

/** Transcription par ElevenLabs Scribe : même clé que la voix, incluse dans le forfait. */
export class ElevenLabsStt implements SpeechToText {
  constructor(private config: Config, private costs: Costs, private f: typeof fetch = fetch) {}
  ready() { return Boolean(this.config.env.ELEVENLABS_API_KEY); }

  async transcribe(wav: Buffer, signal?: AbortSignal) {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
    form.set('model_id', this.config.env.ELEVENLABS_STT_MODEL || 'scribe_v2');
    form.set('tag_audio_events', 'false');
    const res = await this.f('https://api.elevenlabs.io/v1/speech-to-text', {
      method: 'POST', headers: { 'xi-api-key': this.config.env.ELEVENLABS_API_KEY! }, body: form,
      signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]),
    });
    if (res.status === 401) throw new Error('ElevenLabs refuse la transcription : active « Speech to Text » sur ta clé API.');
    if (!res.ok) throw new Error(`Transcription refusée par ElevenLabs (${res.status})`);
    this.costs.add('elevenlabs', 'stt_minutes', wavSeconds(wav) / 60, 0, false);
    return ((await res.json()) as { text: string }).text.trim();
  }
}

/** La première transcription qui a sa clé. */
export const firstReady = (...list: SpeechToText[]): SpeechToText => ({
  ready: () => list.some((s) => s.ready()),
  transcribe: (wav, signal) => (list.find((s) => s.ready()) ?? list[0]!).transcribe(wav, signal),
});
