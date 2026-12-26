import * as ort from 'onnxruntime-web/wasm';
import { Listener, type ListenerEvents } from './listener';
import { calibrate, PersonalWake, trim, type Calibration, type Features } from './personal';
import { CHUNK, Vad, WakeWord } from './wakeword';

const STORE = 'jarvis.wake';
export function loadCalibration(): Calibration | undefined {
  try {
    const c = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { templates: number[][][]; limit: number; own: number; other: number } | null;
    return c ? { ...c, templates: c.templates.map((t) => t.map((f) => Float32Array.from(f))) } : undefined;
  } catch { return undefined; }
}
const saveCalibration = (c: Calibration) => localStorage.setItem(STORE, JSON.stringify({ ...c, templates: c.templates.map((t) => t.map((f) => Array.from(f, (x) => Math.round(x * 1000) / 1000))) }));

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
export async function startMic(events: ListenerEvents, speaking: () => boolean, onRunning: (ok: boolean) => void = () => {}) {
  ort.env.wasm.wasmPaths = '/ort/';
  ort.env.wasm.numThreads = 1;
  const load = (name: string) => ort.InferenceSession.create(`/models/${name}.onnx`);
  const [mel, embedding, wake, silero] = await Promise.all(['melspectrogram', 'embedding_model', 'hey_jarvis_v0.1', 'silero_vad'].map(load));
  const wakeword = new WakeWord(ort, { mel: mel!, embedding: embedding!, wake: wake! });
  await wakeword.reset();
  const vad = new Vad(ort, silero!);

  const audio = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  const chosen = localStorage.getItem('jarvis.mic');
  // Le micro choisi peut avoir été débranché : on retombe sur celui par défaut.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: chosen ? { ...audio, deviceId: { exact: chosen } } : audio })
    .catch((e: Error) => { if (!chosen) throw e; return navigator.mediaDevices.getUserMedia({ audio }); });
  const track = stream.getAudioTracks()[0]!;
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
  // Sans geste utilisateur, le navigateur peut laisser l'audio en pause : on repart au premier clic.
  const running = () => context.state === 'running';
  const wakeAudio = () => { void context.resume(); };
  void context.resume();
  context.onstatechange = () => { onRunning(running()); if (running()) ['pointerdown', 'keydown'].forEach((e) => removeEventListener(e, wakeAudio)); };
  if (!running()) ['pointerdown', 'keydown'].forEach((e) => addEventListener(e, wakeAudio));
  onRunning(running());

  let calibration = loadCalibration();
  let personal = calibration && new PersonalWake(calibration.templates);
  /** Modèle anglais ou voix apprise : le premier qui reconnaît l'emporte. */
  const detectWake = async (c: Float32Array) => {
    const score = await wakeword.process(c);
    const d = personal && wakeword.latest ? personal.push(wakeword.latest) : Infinity;
    return d < (calibration?.limit ?? 0) ? 1 : score;
  };

  const listener = new Listener({ wake: detectWake, vad: (c) => vad.process(c) }, {
    ...events,
    wake: () => { events.wake(); personal?.reset(); void wakeword.reset(); },
  }, speaking);
  let queue = Promise.resolve();
  node.port.onmessage = (e: MessageEvent<Float32Array>) => {
    queue = queue.then(() => (tap ? tap(e.data) : listener.push(e.data))).catch((err) => console.error(err));
  };

  /** Enregistre une phrase : attend la parole, s'arrête au silence. L'audio n'est ni gardé ni envoyé. */
  let tap: ((c: Float32Array) => Promise<void>) | undefined;
  const take = (maxMs: number, silenceMs: number) => new Promise<{ features: Features; voice: number[] }>((resolve, reject) => {
    const features: Features = [];
    const voice: number[] = [];
    let spoke = 0, silent = 0;
    listener.cancel();
    void wakeword.reset().then(() => {
      tap = async (c) => {
        const spoken = (await vad.process(c)) > 0.5;
        await wakeword.process(c);
        features.push(wakeword.latest!);
        voice.push(spoken ? 1 : 0);
        if (spoken) { spoke++; silent = 0; } else silent += 80;
        const over = features.length * 80 >= maxMs;
        if ((spoke >= 4 && silent >= silenceMs) || over) {
          tap = undefined;
          if (spoke < 4) reject(new Error(`Je n'ai rien entendu. Micro utilisé : ${track.label}. Choisis-en un autre ci-dessus.`));
          else resolve({ features, voice });
        }
      };
    });
  });

  return {
    listener,
    analyser,
    label: track.label,
    deviceId: track.getSettings().deviceId,
    trained: () => Boolean(calibration),
    /** Une prise de « Hey Jarvis ». */
    async takeWake() { const t = await take(5000, 480); return trim(t.features, t.voice); },
    /** Une phrase ordinaire, qui sert à placer le seuil. */
    async takeOrdinary() { return (await take(12_000, 1200)).features; },
    train(templates: Features[], ordinary: Features) {
      calibration = calibrate(templates, ordinary);
      personal = new PersonalWake(calibration.templates);
      saveCalibration(calibration);
    },
    stop() {
      node.port.onmessage = null;
      stream.getTracks().forEach((t) => t.stop());
      void context.close();
    },
  };
}
export type Mic = Awaited<ReturnType<typeof startMic>>;
