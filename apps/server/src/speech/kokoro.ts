import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { TextToSpeech } from './types.js';

const SCRIPT = fileURLToPath(new URL('../../../../deploy/voice/kokoro_server.py', import.meta.url));
const CACHED_CHARS = 60;

type Audio = { mime: string; audio: Buffer };
export interface KokoroOptions {
  /** Contient venv/ et models/ (voir deploy/install.sh). */
  dir: string;
  voice?: string;
  /** Pour les tests. */
  command?: [string, ...string[]];
  timeoutMs?: number;
}

/** Un seul processus gardé chaud : le modèle n'est chargé qu'une fois, une phrase à la fois. */
export class KokoroTts implements TextToSpeech {
  readonly name = 'kokoro';
  notice?: string;
  private child?: ChildProcessWithoutNullStreams;
  private waiting = new Map<number, (r: { audio?: string; error?: string }) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private cache = new Map<string, Audio>();
  private next = 0;
  private crashes = 0;

  constructor(private o: KokoroOptions) {}

  installed() {
    return Boolean(this.o.command) || (existsSync(join(this.o.dir, 'venv/bin/python')) && existsSync(join(this.o.dir, 'models/kokoro-v1.0.int8.onnx')));
  }
  ready() { return !this.notice && this.installed(); }

  private start() {
    if (this.child) return this.child;
    const [bin, ...args] = this.o.command ?? [join(this.o.dir, 'venv/bin/python'), '-I', SCRIPT, join(this.o.dir, 'models')];
    // Aucun secret de Jarvis dans l'environnement de la voix.
    const child = spawn(bin, args, { env: { PATH: process.env.PATH, LANG: process.env.LANG }, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    const gone = (why: string) => {
      if (this.child !== child) return;
      this.child = undefined;
      if (++this.crashes >= 3) this.notice = `Voix du serveur indisponible (${why}) : voix du navigateur.`;
      this.waiting.forEach((done) => done({ error: why }));
      this.waiting.clear();
    };
    child.on('error', (e) => gone(e.message));
    child.on('exit', (code) => gone(`arrêt ${code}`));
    child.stdin.on('error', () => {});
    child.stderr.on('data', (d) => console.error(`Kokoro : ${String(d).trim().slice(0, 300)}`));
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const r = JSON.parse(line);
        this.waiting.get(r.id)?.(r);
        this.waiting.delete(r.id);
      } catch { /* ligne hors protocole */ }
    });
    return child;
  }

  speak(text: string, signal: AbortSignal): Promise<Audio> {
    const cached = this.cache.get(text);
    if (cached) return Promise.resolve(cached);
    const job = this.queue.then(() => this.synthesize(text, signal));
    this.queue = job.catch(() => {});
    return job;
  }

  private synthesize(text: string, signal: AbortSignal) {
    // Interrompu pendant l'attente : on ne calcule pas une phrase que personne n'entendra.
    if (signal.aborted) return Promise.reject(new Error('interrompu'));
    const id = ++this.next;
    const child = this.start();
    return new Promise<Audio>((resolve, reject) => {
      // Le premier appel inclut le chargement du modèle.
      const timer = setTimeout(() => child.kill('SIGKILL'), this.o.timeoutMs ?? 30_000);
      this.waiting.set(id, (r) => {
        clearTimeout(timer);
        if (!r.audio) return reject(new Error(r.error ?? 'voix vide'));
        this.crashes = 0;
        const out = { mime: 'audio/wav', audio: Buffer.from(r.audio, 'base64') };
        if (text.length <= CACHED_CHARS) {
          if (this.cache.size >= 50) this.cache.delete(this.cache.keys().next().value!);
          this.cache.set(text, out);
        }
        resolve(out);
      });
      child.stdin.write(`${JSON.stringify({ id, text, voice: this.o.voice ?? 'bm_george' })}\n`);
    });
  }

  /** Charge le modèle et prépare les répliques immédiates. */
  async prewarm(phrases: readonly string[]) {
    for (const p of phrases) await this.speak(p, new AbortController().signal);
  }

  close() {
    const child = this.child;
    this.child = undefined;
    child?.kill();
  }
}
