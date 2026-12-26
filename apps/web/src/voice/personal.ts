/**
 * Wake word appris sur la voix de Gabriel. Le modèle `hey_jarvis` ne connaît que l'accent anglais :
 * on compare donc les embeddings du micro à quelques prises enregistrées (DTW par sous-séquence).
 * Tout reste dans le navigateur ; seules des empreintes numériques sont conservées, jamais l'audio.
 */
export type Features = Float32Array[];

const distance = (a: Float32Array, b: Float32Array) => {
  let dot = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; x += a[i]! ** 2; y += b[i]! ** 2; }
  return 1 - dot / (Math.sqrt(x * y) || 1);
};

/** Alignement d'une prise sur le flux, une trame de 80 ms à la fois. */
class Aligner {
  private cost: number[];
  private steps: number[];
  constructor(private template: Features) {
    this.cost = template.map(() => Infinity);
    this.steps = template.map(() => 1);
  }
  push(frame: Float32Array): number {
    const cost: number[] = [], steps: number[] = [];
    for (let j = 0; j < this.template.length; j++) {
      let best = j ? Infinity : 0, n = 0;
      const consider = (c: number | undefined, s: number | undefined) => {
        if (c !== undefined && c < Infinity && (n === 0 ? best === Infinity : c / s! < best / n)) { best = c; n = s!; }
      };
      if (j) { consider(this.cost[j - 1], this.steps[j - 1]); consider(this.cost[j], this.steps[j]); consider(cost[j - 1], steps[j - 1]); }
      cost.push(best + distance(this.template[j]!, frame));
      steps.push(n + 1);
    }
    this.cost = cost;
    this.steps = steps;
    return cost.at(-1)! / steps.at(-1)!;
  }
}

/** Distance du flux à la voix apprise : deuxième meilleure prise, pour qu'une prise ratée ne suffise pas. */
export class PersonalWake {
  private aligners: Aligner[] = [];
  constructor(private templates: Features[]) { this.reset(); }
  reset() { this.aligners = this.templates.map((t) => new Aligner(t)); }
  push(frame: Float32Array): number {
    const d = this.aligners.map((a) => a.push(frame)).sort((a, b) => a - b);
    return d[Math.min(1, d.length - 1)] ?? Infinity;
  }
  closest(features: Features): number {
    this.reset();
    let best = Infinity;
    for (const f of features) best = Math.min(best, this.push(f));
    this.reset();
    return best;
  }
}

/** Garde la partie parlée d'une prise. Les embeddings couvrent 775 ms : on laisse deux trames de fin. */
export function trim(features: Features, levels: number[]): Features {
  const floor = Math.max(...levels) * 0.12;
  const from = levels.findIndex((v) => v > floor);
  let to = levels.length - 1;
  while (to > from && levels[to]! <= floor) to--;
  return features.slice(from + 2, to + 4);
}

export interface Calibration { templates: Features[]; limit: number; own: number; other: number }

/**
 * Seuil placé entre les prises (chacune comparée aux autres) et une phrase ordinaire de la même voix.
 * Refuse l'apprentissage si les deux se confondent.
 */
export function calibrate(templates: Features[], ordinary: Features): Calibration {
  if (templates.length < 3 || templates.some((t) => t.length < 4)) throw new Error('Prises trop courtes : dis « Hey Jarvis » en entier.');
  const own = Math.max(...templates.map((t, i) => new PersonalWake(templates.filter((_, j) => j !== i)).closest(t)));
  const other = new PersonalWake(templates).closest(ordinary);
  if (own > other * 0.85) throw new Error('Prises trop différentes entre elles. Recommence dans un endroit calme, avec le même ton.');
  return { templates, own, other, limit: own + (other - own) * 0.5 };
}
