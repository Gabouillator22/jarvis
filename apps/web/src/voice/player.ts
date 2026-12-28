/** File audio phrase par phrase, interruptible instantanément. */
type Item = { seq: number; audio?: Promise<AudioBuffer>; text?: string };
type Synth = (text: string) => Promise<{ samples: Float32Array; rate: number }>;

export class Player {
  private context?: AudioContext;
  analyser?: AnalyserNode;
  private queue: Item[] = [];
  private generation = 0;
  private running = false;
  private source?: AudioBufferSourceNode;
  private pulse = 0;
  onStart?: (messageId: string) => void;
  onIdle?: () => void;
  onSpeaking?: () => void;
  private messageId = '';
  /** Réponse coupée : ses phrases encore en route ne doivent plus se faire entendre. */
  private cut = '';
  private spokenFor = '';
  private french = true;
  /** Voix libre calculée sur l'appareil ; absente = voix du navigateur. */
  synth?: Synth;

  /** À appeler depuis un geste utilisateur (politique d'autoplay). */
  unlock() {
    if (!this.context) {
      this.context = new AudioContext();
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') void this.context.resume();
  }
  get speaking() { return this.running; }
  /** Voix du navigateur : pas de flux analysable, l'enveloppe suit les mots prononcés. */
  get synthLevel() { this.pulse *= 0.93; return this.pulse; }

  audio(messageId: string, seq: number, base64: string) {
    this.unlock();
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    this.add(messageId, { seq, audio: this.context!.decodeAudioData(bytes.buffer) });
  }
  say(messageId: string, seq: number, text: string) {
    if (!this.synth) return this.add(messageId, { seq, text });
    this.unlock();
    // La phrase suivante se calcule pendant que la précédente se joue.
    const audio = this.synth(text).then(({ samples, rate }) => {
      const buffer = this.context!.createBuffer(1, samples.length, rate);
      buffer.getChannelData(0).set(samples);
      return buffer;
    });
    audio.catch(() => {});
    this.add(messageId, { seq, audio, text });
  }

  private add(messageId: string, item: Item) {
    if (messageId === this.cut) return;
    if (messageId !== this.messageId) { this.messageId = messageId; this.queue = []; }
    this.queue.push(item);
    this.queue.sort((a, b) => a.seq - b.seq);
    void this.run();
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    const generation = this.generation;
    let first = true;
    while (this.queue.length && generation === this.generation) {
      const item = this.queue.shift()!;
      const started = () => {
        if (first) { first = false; this.onStart?.(this.messageId); }
        this.onSpeaking?.();
      };
      try {
        const buffer = item.audio && await item.audio.catch((e) => { if (!item.text) throw e; console.error(e); return undefined; });
        if (buffer) await this.playBuffer(buffer, generation, started);
        else if (item.text) await this.speakNative(item.text, generation, started);
      } catch (e) {
        console.error(e);
      }
    }
    if (generation === this.generation) {
      this.running = false;
      this.onIdle?.();
    }
  }

  private playBuffer(buffer: AudioBuffer, generation: number, started: () => void) {
    return new Promise<void>((resolve) => {
      if (generation !== this.generation) return resolve();
      const source = this.context!.createBufferSource();
      source.buffer = buffer;
      source.connect(this.analyser!);
      source.onended = () => resolve();
      this.source = source;
      source.start();
      started();
    });
  }

  private speakNative(text: string, generation: number, started: () => void) {
    return new Promise<void>((resolve) => {
      if (generation !== this.generation || !('speechSynthesis' in window)) return resolve();
      const utterance = new SpeechSynthesisUtterance(text);
      // Une seule langue par réponse, sinon la voix change d'une phrase à l'autre.
      if (this.spokenFor !== this.messageId) { this.spokenFor = this.messageId; this.french = /[éèêàçù]|\b(je|vous|monsieur|le|la|les|une?|est|pas)\b/i.test(text); }
      const french = this.french;
      const lang = french ? 'fr' : 'en-GB';
      const voices = speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-').startsWith(lang));
      const rank = (v: SpeechSynthesisVoice) => (/premium|enhanced|natural|neural|amélior|supérieur/i.test(v.name) ? 4 : 0) + (/google/i.test(v.name) ? 2 : 0) + ((french ? /thomas|nicolas|henri|paul|jacques/i : /daniel|arthur|george|ryan/i).test(v.name) ? 1 : 0);
      const voice = [...voices].sort((a, b) => rank(b) - rank(a))[0];
      if (voice) utterance.voice = voice;
      utterance.lang = french ? 'fr-FR' : 'en-GB';
      let finished = false;
      const end = () => { if (!finished) { finished = true; clearTimeout(guard); clearInterval(beat); resolve(); } };
      // Certains navigateurs n'émettent jamais « end ».
      const guard = setTimeout(end, 2000 + text.length * 90);
      const beat = setInterval(() => { this.pulse = Math.max(this.pulse, 0.25 + Math.random() * 0.45); }, 170);
      utterance.onstart = started;
      utterance.onboundary = () => { this.pulse = 0.7; };
      utterance.onend = end;
      utterance.onerror = end;
      speechSynthesis.speak(utterance);
    });
  }

  stop() {
    this.generation++;
    this.queue = [];
    if (this.messageId) this.cut = this.messageId;
    this.messageId = '';
    try { this.source?.stop(); } catch { /* déjà arrêtée */ }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    this.running = false;
    this.pulse = 0;
  }

  /** Son court de confirmation du wake word. */
  beep() {
    this.unlock();
    const c = this.context!;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.frequency.setValueAtTime(660, c.currentTime);
    osc.frequency.exponentialRampToValueAtTime(990, c.currentTime + 0.09);
    gain.gain.setValueAtTime(0.0001, c.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, c.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.14);
    osc.connect(gain).connect(c.destination);
    osc.start();
    osc.stop(c.currentTime + 0.15);
  }
}
