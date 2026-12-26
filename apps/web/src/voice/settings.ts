/** Choix propres à cet appareil. */
export type Engine = 'free' | 'server' | 'browser';
export type View = 'orb' | 'chat';
export interface Settings { engine: Engine; freeVoice: string; lang: 'en-GB' | 'fr-FR'; view: View; stt: 'browser' | 'server' }

export const FREE_VOICES = [['bm_george', 'George'], ['bm_fable', 'Fable'], ['bm_lewis', 'Lewis'], ['bm_daniel', 'Daniel']] as const;
const DEFAULTS: Settings = { engine: 'server', freeVoice: 'bm_george', lang: 'en-GB', view: 'orb', stt: 'browser' };

export function readSettings(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('jarvis.settings') ?? '{}') }; } catch { return DEFAULTS; }
}
export function saveSettings(s: Settings) {
  try { localStorage.setItem('jarvis.settings', JSON.stringify(s)); } catch { /* stockage indisponible */ }
}
