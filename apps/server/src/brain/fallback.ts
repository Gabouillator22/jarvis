import type { Brain, Quota, TurnEvents, TurnInput } from './types.js';

/**
 * Secours : si le cerveau principal tombe avant d'avoir dit un mot, l'autre répond.
 * Après le premier mot, on ne rejoue rien : une action pourrait partir deux fois.
 */
export class FallbackBrain implements Brain {
  private current: Brain;
  /** Quota épuisé : inutile de refaire attendre Gabriel à chaque phrase. */
  private skipUntil = 0;
  constructor(private main: Brain, private spare: Brain, private meter?: () => Quota | undefined) { this.current = main; }

  status() { return this.current.status(); }
  quota() { return this.current.quota() ?? this.meter?.(); }
  reset() { this.main.reset(); this.spare.reset(); }
  close() { this.main.close(); this.spare.close(); }

  async prewarm() {
    try {
      await this.main.prewarm();
      this.current = this.main;
    } catch {
      this.current = this.spare;
      await this.spare.prewarm();
    }
  }

  async run(input: TurnInput, events: TurnEvents, signal: AbortSignal) {
    let spoke = false;
    const spareReady = (this.spare as { ready?: () => boolean }).ready?.();
    if (spareReady && Date.now() < this.skipUntil) {
      this.current = this.spare;
      return this.spare.run(input, events, signal);
    }
    try {
      const result = await this.main.run(input, { ...events, onDelta: (t) => { spoke = true; events.onDelta(t); } }, signal);
      this.current = this.main;
      return result;
    } catch (e) {
      // Secours non configuré : l'erreur d'origine reste la plus utile.
      if (spoke || signal.aborted || spareReady === false) throw e;
      if (/429|usage limit|rate.?limit|quota/i.test((e as Error).message)) this.skipUntil = Date.now() + 5 * 60_000;
      console.error(`Cerveau principal : ${(e as Error).message}. Secours.`);
      this.current = this.spare;
      return this.spare.run(input, events, signal);
    }
  }
}
