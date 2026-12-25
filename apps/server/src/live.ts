/**
 * Mode Live (gpt-realtime-2.1-mini), V2 : hors abonnement, donc désactivé.
 * Une implémentation devra passer par la même Gateway pour les outils et compter ses coûts dans cost_events.
 */
export interface LiveSession {
  start(onAudio: (pcm: Buffer) => void, onTranscript: (role: 'user' | 'assistant', text: string) => void): Promise<void>;
  send(pcm: Buffer): void;
  interrupt(): void;
  stop(): Promise<void>;
}
export const LIVE_ENABLED = false as const;
export const LIVE_MODEL = 'gpt-realtime-2.1-mini';
