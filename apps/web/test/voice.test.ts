import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ort from 'onnxruntime-web/wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { Listener, type Detectors } from '../src/voice/listener';
import { calibrate, PersonalWake, trim } from '../src/voice/personal';
import { CHUNK, encodeWav, Vad, WakeWord, type Models } from '../src/voice/wakeword';

const here = import.meta.dirname;
const audio = (name: string) => {
  const wav = readFileSync(join(here, 'fixtures', name));
  const data = wav.indexOf('data') + 8;
  const samples = new Float32Array((wav.length - data) >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = wav.readInt16LE(data + i * 2) / 32768;
  // Une seconde de silence avant et après.
  const padded = new Float32Array(samples.length + 32_000);
  padded.set(samples, 16_000);
  return Array.from({ length: Math.floor(padded.length / CHUNK) }, (_, i) => padded.slice(i * CHUNK, (i + 1) * CHUNK));
};

let models: Models;
let silero: ort.InferenceSession;
beforeAll(async () => {
  ort.env.wasm.numThreads = 1;
  const load = (n: string) => ort.InferenceSession.create(readFileSync(join(here, '../public/models', `${n}.onnx`)));
  models = { mel: await load('melspectrogram'), embedding: await load('embedding_model'), wake: await load('hey_jarvis_v0.1') };
  silero = await load('silero_vad');
});

const best = async (name: string) => {
  const wake = new WakeWord(ort, models);
  await wake.reset();
  let score = 0;
  for (const chunk of audio(name)) score = Math.max(score, await wake.process(chunk));
  return score;
};

describe('modèles sur de la voix de synthèse', () => {
  it('détecte « Hey Jarvis »', async () => expect(await best('hey-jarvis.wav')).toBeGreaterThan(0.5));
  it('ignore une phrase ordinaire', async () => expect(await best('autre-phrase.wav')).toBeLessThan(0.3));
  it('le VAD distingue la parole du silence', async () => {
    const vad = new Vad(ort, silero);
    let speech = 0;
    for (const chunk of audio('autre-phrase.wav')) speech = Math.max(speech, await vad.process(chunk));
    expect(speech).toBeGreaterThan(0.8);
    vad.reset();
    expect(await vad.process(new Float32Array(CHUNK))).toBeLessThan(0.3);
  });
});

describe('wake word appris sur une voix française', () => {
  const listen = async (name: string) => {
    const wake = new WakeWord(ort, models);
    const vad = new Vad(ort, silero);
    await wake.reset();
    const features: Float32Array[] = [], voice: number[] = [];
    let english = 0;
    for (const chunk of audio(name)) {
      english = Math.max(english, await wake.process(chunk));
      features.push(wake.latest!);
      voice.push((await vad.process(chunk)) > 0.5 ? 1 : 0);
    }
    return { features, voice, english };
  };
  it('reconnaît ce que le modèle anglais rate, et ignore les phrases pièges', async () => {
    const takes = await Promise.all([1, 2, 3, 4].map((i) => listen(`fr-prise-${i}.wav`)));
    const c = calibrate(takes.map((t) => trim(t.features, t.voice)), (await listen('fr-ordinaire.wav')).features);
    const wake = new PersonalWake(c.templates);
    const real = await listen('fr-reveil.wav');
    expect(real.english).toBeLessThan(0.5);
    expect(wake.closest(real.features)).toBeLessThan(c.limit);
    expect(wake.closest((await listen('fr-pieges.wav')).features)).toBeGreaterThan(c.limit);
  }, 30_000);
  it('refuse des prises qui ne se ressemblent pas', async () => {
    const ordinary = (await listen('fr-ordinaire.wav')).features;
    expect(() => calibrate([ordinary.slice(12, 22), ordinary.slice(25, 35), ordinary.slice(40, 50)], ordinary)).toThrow();
  });
});

describe('machine d’écoute', () => {
  const chunk = () => new Float32Array(CHUNK);
  const setup = () => {
    const probe = { wake: 0, voice: 0, speaking: false };
    const events: string[] = [];
    const detect: Detectors = { wake: async () => probe.wake, vad: async () => probe.voice };
    const listener = new Listener(detect, {
      wake: () => events.push('wake'), captureStart: (r) => events.push(`capture:${r}`),
      utterance: (c) => events.push(`utterance:${c.length}`), cancelled: () => events.push('cancelled'),
    }, () => probe.speaking);
    const push = async (n: number) => { for (let i = 0; i < n; i++) await listener.push(chunk()); };
    return { probe, events, listener, push };
  };

  it('wake, parole, puis 600 ms de silence envoient la phrase', async () => {
    const { probe, events, push } = setup();
    probe.wake = 0.9; await push(1); probe.wake = 0;
    probe.voice = 0.9; await push(5);
    probe.voice = 0; await push(8);
    expect(events).toEqual(['wake', 'capture:wake', 'utterance:14']);
  });
  it('rien dit après le wake word : annulé sans envoi', async () => {
    const { probe, events, push } = setup();
    probe.wake = 0.9; await push(1); probe.wake = 0;
    await push(80);
    expect(events.at(-1)).toBe('cancelled');
  });
  it('parler pendant la réponse interrompt', async () => {
    const { probe, events, push } = setup();
    probe.speaking = true; probe.voice = 0.95;
    await push(3);
    expect(events).toEqual(['capture:bargein']);
  });
  it('après la réponse, 8 s pour enchaîner sans wake word', async () => {
    const { probe, events, listener, push } = setup();
    listener.openFollowup();
    probe.voice = 0.9; await push(2);
    expect(events).toEqual(['capture:followup']);
    const late = setup();
    late.listener.openFollowup();
    await late.push(101);
    late.probe.voice = 0.9; await late.push(3);
    expect(late.events).toEqual(['cancelled']);
  });
});

it('encode un WAV 16 kHz mono', () => {
  const view = new DataView(encodeWav([new Float32Array([0, 1, -1])]));
  expect(view.getUint32(24, true)).toBe(16000);
  expect(view.byteLength).toBe(50);
});
