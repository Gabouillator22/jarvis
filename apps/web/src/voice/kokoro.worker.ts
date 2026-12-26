/** Kokoro-82M (Apache 2.0) : la voix est calculée sur cet appareil, sans coût. Hors du fil principal pour garder l'orbe fluide. */
import { env, KokoroTTS } from 'kokoro-js';

env.wasmPaths = '/ort-tts/';
let tts: Promise<KokoroTTS> | undefined;

async function load() {
  const gpu = Boolean(await (navigator as any).gpu?.requestAdapter().catch(() => null));
  return KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
    device: gpu ? 'webgpu' : 'wasm', dtype: gpu ? 'fp32' : 'q8',
    progress_callback: (p: any) => { if (p.status === 'progress' && p.file?.endsWith('.onnx')) postMessage({ progress: Math.round(p.progress) }); },
  });
}

let queue: Promise<unknown> = Promise.resolve();
onmessage = (e: MessageEvent<{ id: number; text?: string; voice?: string }>) => {
  const { id, text, voice } = e.data;
  // Une phrase à la fois, dans l'ordre.
  queue = queue.then(async () => {
    try {
      tts ??= load();
      const model = await tts;
      if (!text) return postMessage({ id, ready: true });
      const out = await model.generate(text, { voice: voice as any });
      const samples = out.audio as Float32Array;
      postMessage({ id, samples, rate: out.sampling_rate }, { transfer: [samples.buffer] });
    } catch (err) {
      tts = undefined;
      postMessage({ id, error: (err as Error).message });
    }
  });
};
