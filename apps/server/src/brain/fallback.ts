import type { Brain, Quota, TurnEvents, TurnInput } from './types.js';

/**
 * Secours : si le cerveau principal tombe avant d'avoir dit un mot, l'autre répond.
 * Après le premier mot, on ne rejoue rien : une action pourrait partir deux fois.
 */
export class FallbackBrain implements Brain {
  private current: Brain;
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
    try {
      const result = await this.main.run(input, { ...events, onDelta: (t) => { spoke = true; events.onDelta(t); } }, signal);
      this.current = this.main;
      return result;
    } catch (e) {
      if (spoke || signal.aborted) throw e;
      console.error(`Cerveau principal : ${(e as Error).message}. Secours.`);
      this.current = this.spare;
      return this.spare.run(input, events, signal);
    }
  }
}
