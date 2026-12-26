/**
 * Machine d'écoute : attend « Hey Jarvis », capte jusqu'au silence, enchaîne 8 s,
 * et interrompt Jarvis si Gabriel parle. Reçoit des blocs de 80 ms ; aucune API navigateur.
 */
export type ListenPhase = 'wake' | 'capture' | 'followup';

export interface ListenerEvents {
  wake: () => void;
  captureStart: (reason: 'wake' | 'followup' | 'bargein' | 'button') => void;
  utterance: (chunks: Float32Array[]) => void;
  cancelled: () => void;
}
export interface Detectors { wake: (c: Float32Array) => Promise<number>; vad: (c: Float32Array) => Promise<number> }

export class Listener {
  phase: ListenPhase = 'wake';
  /** Silence qui clôt la phrase (réglable). */
  silenceMs = 600;
  threshold = 0.5;
  private buffer: Float32Array[] = [];
  private preroll: Float32Array[] = [];
  private speech = 0;
  private silence = 0;
  private elapsed = 0;
  private followupLeft = 0;
  private barge = 0;

  constructor(private detect: Detectors, private on: ListenerEvents, private speaking: () => boolean) {}

  start(reason: 'wake' | 'followup' | 'bargein' | 'button', seed: Float32Array[] = []) {
    this.phase = 'capture';
    this.buffer = [...seed];
    this.speech = seed.length && reason !== 'wake' ? 1 : 0;
    this.silence = 0;
    this.elapsed = 0;
    this.on.captureStart(reason);
  }
  /** Après une réponse : écoute ouverte 8 s sans wake word. */
  openFollowup(ms = 8000) {
    if (this.phase === 'capture') return;
    this.phase = 'followup';
    this.followupLeft = ms;
    this.speech = 0;
  }
  finish() {
    if (this.phase !== 'capture') return;
    this.phase = 'wake';
    if (this.speech) this.on.utterance(this.buffer);
    else this.on.cancelled();
    this.buffer = [];
  }
  cancel() {
    this.phase = 'wake';
    this.buffer = [];
    this.on.cancelled();
  }

  async push(chunk: Float32Array) {
    const ms = (chunk.length / 16000) * 1000;
    this.preroll = [...this.preroll, chunk].slice(-6);
    if (this.phase === 'capture') {
      const voice = (await this.detect.vad(chunk)) > 0.5;
      if (this.phase !== 'capture') return;
      this.buffer.push(chunk);
      this.elapsed += ms;
      if (voice) { this.speech++; this.silence = 0; } else this.silence += ms;
      if (this.speech && this.silence >= this.silenceMs) this.finish();
      else if (!this.speech && this.elapsed > 6000) this.cancel();
      else if (this.elapsed > 30_000) this.finish();
      return;
    }
    if (this.speaking()) {
      // Interruption : environ 250 ms de voix pendant que Jarvis parle.
      this.barge = (await this.detect.vad(chunk)) > 0.8 ? this.barge + 1 : 0;
      if (this.barge >= 3) { this.barge = 0; return this.start('bargein', this.preroll); }
    } else {
      this.barge = 0;
      if (this.phase === 'followup') {
        const voice = (await this.detect.vad(chunk)) > 0.7;
        this.speech = voice ? this.speech + 1 : 0;
        if (this.speech >= 2) return this.start('followup', this.preroll);
        this.followupLeft -= ms;
        if (this.followupLeft <= 0) { this.phase = 'wake'; this.on.cancelled(); }
      }
    }
    if ((await this.detect.wake(chunk)) >= this.threshold && this.phase !== ('capture' as ListenPhase)) {
      this.on.wake();
      // La détection arrive un peu après le mot : on garde ce qui a déjà été dit derrière.
      this.start('wake', this.preroll);
    }
  }
}
