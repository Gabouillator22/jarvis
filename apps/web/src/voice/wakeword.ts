/**
 * openWakeWord « hey_jarvis » et VAD Silero, portés du pipeline Python :
 * audio 16 kHz → mel (8 trames par 80 ms) → embeddings (76 trames) → score (16 embeddings).
 * Indépendant du navigateur : testé sous Node avec de la vraie voix de synthèse.
 */
import type * as Ort from 'onnxruntime-web';

export const CHUNK = 1280;
export interface Models { mel: Ort.InferenceSession; embedding: Ort.InferenceSession; wake: Ort.InferenceSession }

export class WakeWord {
  private raw = new Float32Array(CHUNK + 480);
  private mel: Float32Array[] = [];
  private features: Float32Array[] = [];
  private seen = 0;
  /** Dernier embedding calculé, partagé avec le wake word personnel. */
  get latest() { return this.features.at(-1); }

  constructor(private ort: typeof Ort, private models: Models) {}

  async reset() {
    this.raw.fill(0);
    this.mel = Array.from({ length: 76 }, () => new Float32Array(32).fill(1));
    this.features = [];
    this.seen = 0;
    // Amorçage avec du bruit faible, comme la version Python.
    for (let i = 0; i < 20; i++) await this.process(Float32Array.from({ length: CHUNK }, () => (Math.random() - 0.5) * 0.002));
    this.seen = 0;
  }

  /** `chunk` : 1280 échantillons en [-1, 1]. Retourne le score 0..1. */
  async process(chunk: Float32Array): Promise<number> {
    if (!this.mel.length) await this.reset();
    this.raw.copyWithin(0, CHUNK);
    for (let i = 0; i < CHUNK; i++) this.raw[480 + i] = chunk[i]! * 32767;
    const melOut = await this.models.mel.run({ input: new this.ort.Tensor('float32', this.raw.slice(), [1, this.raw.length]) });
    const data = melOut[this.models.mel.outputNames[0]!]!.data as Float32Array;
    for (let f = 0; f + 32 <= data.length; f += 32) this.mel.push(Float32Array.from(data.subarray(f, f + 32), (x) => x / 10 + 2));
    this.mel = this.mel.slice(-76);

    const window = new Float32Array(76 * 32);
    this.mel.forEach((row, i) => window.set(row, i * 32));
    const emb = await this.models.embedding.run({ input_1: new this.ort.Tensor('float32', window, [1, 76, 32, 1]) });
    this.features.push(Float32Array.from(emb[this.models.embedding.outputNames[0]!]!.data as Float32Array));
    this.features = this.features.slice(-16);
    this.seen++;
    if (this.features.length < 16) return 0;

    const input = new Float32Array(16 * 96);
    this.features.forEach((f, i) => input.set(f, i * 96));
    const out = await this.models.wake.run({ [this.models.wake.inputNames[0]!]: new this.ort.Tensor('float32', input, [1, 16, 96]) });
    // Les premières prédictions sont ignorées (tampons pas encore remplis).
    return this.seen < 5 ? 0 : (out[this.models.wake.outputNames[0]!]!.data as Float32Array)[0]!;
  }
}

export class Vad {
  private h!: Ort.Tensor;
  private c!: Ort.Tensor;
  constructor(private ort: typeof Ort, private session: Ort.InferenceSession) { this.reset(); }
  reset() {
    this.h = new this.ort.Tensor('float32', new Float32Array(128), [2, 1, 64]);
    this.c = new this.ort.Tensor('float32', new Float32Array(128), [2, 1, 64]);
  }
  /** Probabilité de parole sur un bloc de 1280 échantillons (deux trames de 640). */
  async process(chunk: Float32Array): Promise<number> {
    let best = 0;
    for (let i = 0; i + 640 <= chunk.length; i += 640) {
      const out = await this.session.run({
        input: new this.ort.Tensor('float32', chunk.slice(i, i + 640), [1, 640]),
        sr: new this.ort.Tensor('int64', BigInt64Array.from([16000n]), []),
        h: this.h, c: this.c,
      });
      this.h = out.hn as Ort.Tensor;
      this.c = out.cn as Ort.Tensor;
      best = Math.max(best, (out.output!.data as Float32Array)[0]!);
    }
    return best;
  }
}

/** WAV PCM 16 bits mono 16 kHz. */
export function encodeWav(chunks: Float32Array[]): ArrayBuffer {
  const length = chunks.reduce((n, c) => n + c.length, 0);
  const view = new DataView(new ArrayBuffer(44 + length * 2));
  const text = (offset: number, s: string) => [...s].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + length * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, length * 2, true);
  let offset = 44;
  for (const c of chunks) for (const s of c) { view.setInt16(offset, Math.max(-1, Math.min(1, s)) * 32767, true); offset += 2; }
  return view.buffer;
}
