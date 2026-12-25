import type { Prices } from './config.js';
import { now, type DB } from './db.js';

export class Costs {
  constructor(private db: DB, readonly prices: Prices) {}
  private monthStart() { return new Date().toISOString().slice(0, 7); }

  add(provider: string, unit: string, units: number, usd: number, billed = true) {
    this.db.prepare('insert into cost_events(provider, unit, units, usd, billed, created_at) values (?,?,?,?,?,?)')
      .run(provider, unit, units, usd, billed ? 1 : 0, now());
  }
  /** Dépense à l'usage du mois (les forfaits fixes n'entrent pas dans le plafond). */
  monthUsd(): number {
    const r = this.db.prepare('select coalesce(sum(usd),0) as s from cost_events where billed = 1 and created_at >= ?').get(this.monthStart());
    return Number(r!.s);
  }
  ttsChars(): number {
    const r = this.db.prepare("select coalesce(sum(units),0) as s from cost_events where unit = 'tts_chars' and created_at >= ?").get(this.monthStart());
    return Number(r!.s);
  }
  /** Aucun appel payant à l'usage ne part si le plafond serait dépassé. */
  canSpend(estimateUsd: number): boolean { return this.monthUsd() + estimateUsd <= this.prices.apiCapUsd; }
  canSpeak(chars: number): boolean { return this.ttsChars() + chars <= this.prices.ttsCharCapPerMonth; }
}
