import type { Action, ChatMessage, ClientMessage, Dashboard, Memory, OrbState, ServerMessage, Status } from '@jarvis/shared';
import { create } from 'zustand';
import { Player } from './voice/player';
import { speakFree } from './voice/free';
import { readSettings, saveSettings, type Settings } from './voice/settings';
import type { Mic } from './voice/mic';
import { encodeWav } from './voice/wakeword';

export interface Tool { connector: string; agent?: boolean; label?: string }

interface State {
  connected: boolean;
  serverState: OrbState;
  listening: boolean;
  speaking: boolean;
  micOn: boolean;
  micBusy: boolean;
  /** Le navigateur attend un clic avant de laisser passer le son. */
  needsGesture: boolean;
  wakeTrained: boolean;
  muted: boolean;
  messages: ChatMessage[];
  actions: Action[];
  memories: Memory[];
  status?: Status;
  dashboard?: Dashboard;
  conversationId?: string;
  /** Étapes en cours, puis les dernières terminées. */
  tools: Record<string, Tool>;
  recent: (Tool & { id: string })[];
  error?: string;
  settings: Settings;
}

const readMuted = () => { try { return localStorage.getItem('jarvis.muted') === '1'; } catch { return false; } };

export const useStore = create<State>(() => ({
  connected: false, serverState: 'idle', listening: false, speaking: false, micOn: false, micBusy: false, needsGesture: false, wakeTrained: false,
  muted: readMuted(), settings: readSettings(), messages: [], actions: [], memories: [], tools: {}, recent: [],
}));
const set = useStore.setState;

export const player = new Player();
const applyEngine = () => {
  const { engine, freeVoice } = useStore.getState().settings;
  player.synth = engine === 'free' ? (text) => speakFree(text, freeVoice) : undefined;
};

export function setSettings(change: Partial<Settings>) {
  const settings = { ...useStore.getState().settings, ...change };
  saveSettings(settings);
  set({ settings });
  applyEngine();
  if (change.engine) send({ t: 'voice', local: settings.engine !== 'server' });
}
applyEngine();
let mic: Mic | undefined;
let socket: WebSocket | undefined;
let retry = 0;
/** Ouvrir ou recharger la page commence une conversation neuve ; une simple reconnexion garde le fil. */
let fresh = true;
let speechEnd = 0;

export function orbState(s: State): OrbState {
  if (s.listening) return 'listening';
  if (s.speaking) return 'speaking';
  if (s.serverState === 'working' || s.serverState === 'thinking') return s.serverState;
  if (s.actions.some((a) => a.status === 'proposed')) return 'confirm';
  return s.serverState === 'error' ? 'error' : 'idle';
}

export function send(message: ClientMessage) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  else set({ error: 'Connexion perdue, je me reconnecte.' });
}

const upsert = <T extends { id: unknown }>(list: T[], item: T, front = false) => {
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) return list.map((x) => (x.id === item.id ? item : x));
  return front ? [item, ...list] : [...list, item];
};

player.onStart = (messageId) => {
  if (speechEnd) { send({ t: 'audio_started', messageId, ms: performance.now() - speechEnd }); speechEnd = 0; }
};
player.onSpeaking = () => set({ speaking: true });
player.onIdle = () => {
  set({ speaking: false });
  mic?.listener.openFollowup();
};

/** Alerte du système quand Jarvis prend l'initiative et que la page est en arrière-plan. */
function notify(text: string) {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { new Notification('Jarvis', { body: text.split('---')[0]!.trim().slice(0, 180), icon: '/icon-192.png' }); } catch { /* mobile : passer par Telegram */ }
}

function handle(m: ServerMessage) {
  switch (m.t) {
    case 'snapshot':
      set({ conversationId: m.conversationId, messages: fresh ? [] : m.messages, actions: m.actions, memories: m.memories, status: m.status, dashboard: m.dashboard, serverState: m.state });
      if (fresh) { fresh = false; send({ t: 'new_chat', auto: true }); }
      break;
    case 'conversation': set({ conversationId: m.id, messages: m.messages }); break;
    case 'state': set({ serverState: m.state }); break;
    case 'message':
      set((s) => ({ messages: upsert(s.messages, m.message) }));
      if (m.message.channel === 'schedule' && m.message.role === 'assistant') notify(m.message.text);
      break;
    case 'delta': set((s) => {
      const current = s.messages.find((x) => x.id === m.id) ?? { id: m.id, role: 'assistant' as const, channel: 'text' as const, text: '', createdAt: new Date().toISOString() };
      return { messages: upsert(s.messages, { ...current, text: current.text + m.text }) };
    }); break;
    case 'action': set((s) => ({ actions: upsert(s.actions, m.action, true) })); break;
    case 'memories': set({ memories: m.memories }); break;
    case 'status': set({ status: m.status }); break;
    case 'dashboard': set({ dashboard: m.dashboard }); break;
    case 'tool': set((s) => {
      const tools = { ...s.tools };
      if (m.phase === 'start') { tools[m.callId] = { connector: m.connector, agent: m.agent, label: m.label ?? tools[m.callId]?.label }; return { tools }; }
      const done = tools[m.callId];
      delete tools[m.callId];
      return { tools, recent: done ? [{ ...done, id: m.callId }, ...s.recent.filter((r) => r.id !== m.callId)].slice(0, 6) : s.recent };
    }); break;
    case 'audio': if (!useStore.getState().muted) player.audio(m.messageId, m.seq, m.data); break;
    case 'say': if (!useStore.getState().muted) player.say(m.messageId, m.seq, m.text); break;
    case 'command':
      if (m.name === 'mute' || m.name === 'unmute') setMuted(m.name === 'mute');
      else if (m.name === 'stop') { player.stop(); set({ speaking: false }); }
      else if (m.name === 'new') player.stop();
      else setSettings({ view: m.name });
      break;
    case 'stop_audio': player.stop(); set({ speaking: false }); break;
    case 'error': set({ error: m.message }); break;
  }
}

document.addEventListener('visibilitychange', () => { if (socket?.readyState === WebSocket.OPEN) send({ t: 'visible', value: !document.hidden }); });

export function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  socket = ws;
  ws.onopen = () => {
    retry = 0;
    set({ connected: true, error: undefined, tools: {} });
    send({ t: 'mute', value: useStore.getState().muted });
    send({ t: 'voice', local: useStore.getState().settings.engine !== 'server' });
    send({ t: 'visible', value: !document.hidden });
  };
  ws.onmessage = (e) => handle(JSON.parse(e.data as string) as ServerMessage);
  ws.onclose = () => {
    set({ connected: false });
    setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
  };
}

export function sendText(text: string) {
  player.unlock();
  interrupt();
  set({ serverState: 'thinking', error: undefined });
  send({ t: 'text', text });
}

export function interrupt() {
  const s = useStore.getState();
  if (!s.speaking && !player.speaking && s.serverState !== 'thinking' && s.serverState !== 'working') return;
  player.stop();
  set({ speaking: false });
  send({ t: 'interrupt' });
}

export const isBusy = () => {
  const s = useStore.getState();
  return s.speaking || player.speaking || s.serverState === 'thinking' || s.serverState === 'working';
};
export function cancelListening() { mic?.listener.cancel(); }
export function newChat() { player.stop(); set({ speaking: false, messages: [] }); send({ t: 'new_chat' }); }
export function openChat(id: string) { player.stop(); set({ speaking: false }); send({ t: 'open_chat', id }); setSettings({ view: 'chat' }); }

export const toggleMute = () => setMuted(!useStore.getState().muted);

function setMuted(muted: boolean) {
  try { localStorage.setItem('jarvis.muted', muted ? '1' : '0'); } catch { /* stockage indisponible */ }
  if (muted) player.stop();
  else player.unlock();
  set({ muted, speaking: muted ? false : useStore.getState().speaking });
  send({ t: 'mute', value: muted });
}

/** Sans clé OpenAI : la reconnaissance du navigateur prend le relais (Chrome envoie alors l'audio à Google). */
const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
export const browserStt = Boolean(Recognition);
/** L'énoncé en cours est traité par le navigateur, même s'il a fini avant notre détection de silence. */
let byBrowser = false;
let recognizer: { stop(): void; abort(): void } | undefined;
function recognize() {
  byBrowser = false;
  const { settings, status } = useStore.getState();
  if (!Recognition || (settings.stt === 'server' && status?.stt !== false)) return;
  recognizer?.abort();
  const r = new Recognition();
  recognizer = r;
  byBrowser = true;
  let text = '';
  r.lang = settings.lang;
  r.continuous = true;
  r.interimResults = false;
  r.onresult = (e: any) => { text = Array.from(e.results as ArrayLike<any>, (x: any) => x[0].transcript).join(' '); };
  r.onerror = (e: any) => { if (!['aborted', 'no-speech'].includes(e.error)) set({ error: `Transcription du navigateur indisponible (${e.error}). Ajoute la clé OpenAI dans Connexions.` }); };
  r.onend = () => {
    if (recognizer !== r) return;
    recognizer = undefined;
    if (text.trim()) send({ t: 'text', text: text.trim(), voice: true });
    else set({ serverState: 'idle' });
  };
  r.start();
}

export const getMic = () => mic;

/** Change de micro sans recharger la page. */
export async function selectMic(deviceId: string) {
  localStorage.setItem('jarvis.mic', deviceId);
  mic?.stop();
  mic = undefined;
  set({ micOn: false, listening: false });
  await enableMic();
}

/** À l'ouverture : si le micro est déjà autorisé, Jarvis écoute sans qu'on ait à cliquer. */
export async function autoMic() {
  try {
    const p = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    if (p.state === 'granted') await enableMic();
  } catch { /* Safari ancien : le bouton reste */ }
}

export async function enableMic() {
  if (mic || useStore.getState().micBusy) return;
  set({ micBusy: true });
  player.unlock();
  try {
    // Chargé à la demande : le moteur ONNX pèse plusieurs Mo.
    const { startMic } = await import('./voice/mic');
    mic = await startMic({
      wake: () => { player.beep(); send({ t: 'wake' }); },
      captureStart: () => { interrupt(); set({ listening: true, error: undefined }); recognize(); },
      utterance: (chunks) => {
        speechEnd = performance.now() - (mic?.listener.silenceMs ?? 600);
        set(byBrowser && !recognizer ? { listening: false } : { listening: false, serverState: 'thinking' });
        if (byBrowser) recognizer?.stop();
        else if (useStore.getState().status?.stt === false) set({ serverState: 'idle', error: 'Pour me parler, ajoute une clé ElevenLabs ou OpenAI dans Connexions.' });
        else if (socket?.readyState === WebSocket.OPEN) socket.send(encodeWav(chunks));
      },
      cancelled: () => { recognizer?.abort(); recognizer = undefined; set({ listening: false }); },
    }, () => player.speaking, (ok) => set({ needsGesture: !ok }));
    set({ micOn: true, wakeTrained: mic.trained() });
  } catch (e) {
    set({ error: `Micro indisponible : ${(e as Error).message}` });
  } finally {
    set({ micBusy: false });
  }
}

/** Bouton « parler » : téléphone verrouillé ou wake word manqué. */
export async function pushToTalk() {
  await enableMic();
  if (!mic) return;
  if (mic.listener.phase === 'capture') mic.listener.finish();
  else { player.stop(); mic.listener.start('button'); send({ t: 'wake' }); }
}

/** Entrées audio de l'orbe, lues à chaque image sans passer par React. */
const waveform = new Uint8Array(512);
const spectrum = new Uint8Array(256);
const activeAnalyser = () => {
  const s = useStore.getState();
  return s.listening ? mic?.analyser : s.speaking ? player.analyser : undefined;
};
export const orbInputs = {
  level: () => {
    const analyser = activeAnalyser();
    if (!analyser) return 0;
    analyser.getByteTimeDomainData(waveform);
    let sum = 0;
    for (const v of waveform) sum += ((v - 128) / 128) ** 2;
    return Math.max(Math.min(1, Math.sqrt(sum / waveform.length) * 4), useStore.getState().speaking ? player.synthLevel : 0);
  },
  bins: (out: Float32Array) => {
    const analyser = activeAnalyser();
    if (!analyser) return void out.fill(0);
    analyser.getByteFrequencyData(spectrum);
    for (let i = 0; i < 16; i++) {
      let sum = 0;
      for (let j = 0; j < 6; j++) sum += spectrum[2 + i * 6 + j]!;
      out[i] = sum / (6 * 255);
    }
  },
};
