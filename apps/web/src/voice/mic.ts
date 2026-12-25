import * as ort from 'onnxruntime-web/wasm';
import { Listener, type ListenerEvents } from './listener';
import { CHUNK, Vad, WakeWord } from './wakeword';

const worklet = `
class Chunker extends AudioWorkletProcessor {
  constructor() { super(); this.buffer = new Float32Array(${CHUNK}); this.n = 0; }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (input) for (const sample of input) {
      this.buffer[this.n++] = sample;
      if (this.n === ${CHUNK}) { this.port.postMessage(this.buffer.slice()); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('chunker', Chunker);
`;

/** Micro du navigateur → wake word et VAD en local. Rien ne part avant la fin d'une phrase. */
export async function startMic(events: ListenerEvents, speaking: () => boolean) {
  ort.env.wasm.wasmPaths = '/ort/';
  ort.env.wasm.numThreads = 1;
  const load = (name: string) => ort.InferenceSession.create(`/models/${name}.onnx`);
  const [mel, embedding, wake, silero] = await Promise.all(['melspectrogram', 'embedding_model', 'hey_jarvis_v0.1', 'silero_vad'].map(load));
  const wakeword = new WakeWord(ort, { mel: mel!, embedding: embedding!, wake: wake! });
  await wakeword.reset();
  const vad = new Vad(ort, silero!);

  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const context = new AudioContext({ sampleRate: 16000 });
  const url = URL.createObjectURL(new Blob([worklet], { type: 'text/javascript' }));
  await context.audioWorklet.addModule(url);
  URL.revokeObjectURL(url);
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  const node = new AudioWorkletNode(context, 'chunker');
  source.connect(analyser);
  source.connect(node);
  await context.resume();

  const listener = new Listener({ wake: (c) => wakeword.process(c), vad: (c) => vad.process(c) }, {
    ...events,
    wake: () => { events.wake(); void wakeword.reset(); },
  }, speaking);
  let queue = Promise.resolve();
  node.port.onmessage = (e: MessageEvent<Float32Array>) => {
    queue = queue.then(() => listener.push(e.data)).catch((err) => console.error(err));
  };

  return {
    listener,
    analyser,
    stop() {
      node.port.onmessage = null;
      stream.getTracks().forEach((t) => t.stop());
      void context.close();
    },
  };
}
export type Mic = Awaited<ReturnType<typeof startMic>>;
