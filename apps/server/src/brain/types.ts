export type Mode = 'fast' | 'deep';
export interface Quota { fiveHourPct: number; weekPct: number; resetsAt?: number }
export interface TurnInput {
  text: string;
  mode: Mode;
  /** Ajouté seulement si le fil vient d'être créé. */
  history: () => string;
}
export interface TurnEvents { onDelta: (text: string) => void; onWebSearch: () => void }
export interface Brain {
  status(): { ok: boolean; detail?: string; model?: string };
  quota(): Quota | undefined;
  prewarm(): Promise<void>;
  run(input: TurnInput, events: TurnEvents, signal: AbortSignal): Promise<{ text: string; interrupted: boolean }>;
  /** Le prochain tour repart d'un fil neuf (profil modifié). */
  reset(): void;
  close(): void;
}
