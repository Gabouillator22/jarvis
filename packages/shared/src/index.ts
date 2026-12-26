export type OrbState = 'idle' | 'listening' | 'thinking' | 'working' | 'speaking' | 'confirm' | 'error';
export type Channel = 'voice' | 'text' | 'telegram' | 'schedule';
export type ActionStatus = 'proposed' | 'approved' | 'executing' | 'done' | 'failed' | 'rejected' | 'undone';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  channel: Channel;
  text: string;
  createdAt: string;
  latency?: Record<string, number>;
  interrupted?: boolean;
}

export interface Action {
  id: string;
  tool: string;
  connector: string;
  level: 1 | 2;
  status: ActionStatus;
  title: string;
  args: Record<string, unknown>;
  hash: string;
  result?: string;
  undoable: boolean;
  createdAt: string;
}

export interface Memory { id: number; content: string; type: string; source: string; confidence: number; createdAt: string }

export interface Connection {
  id: string;
  label: string;
  help: string;
  url?: string;
  oauth?: 'google';
  connected: boolean;
  fields: { env: string; label: string; secret: boolean; set: boolean }[];
}

export type Kind = 'money' | 'client' | 'deadline' | 'waiting' | 'personal';
export interface Idea {
  id: number; kind: Kind; entity: string; fact: string; sources: { label: string; date?: string }[]; deadline?: string;
  nextStep: string; draft?: string; score: number; decision: 'now' | 'hold' | 'drop'; reason: string; outcome?: 'yes' | 'no'; at: string;
}
export interface Initiative {
  ideas: Idea[];
  notes: { id: number; text: string; source: string; createdAt: string; expiresAt: string }[];
  sweeps: { at: string; changes: number; result: string }[];
  pending: number;
}

export interface ConnectorStatus { id: string; label: string; state: 'ok' | 'error' | 'off'; detail?: string }

export interface Status {
  brain: { ok: boolean; detail?: string; model?: string };
  stt: boolean;
  tts: 'kokoro' | 'elevenlabs' | 'browser';
  ttsNotice?: string;
  telegram: boolean;
  live: false;
  quota?: { fiveHourPct: number; weekPct: number; resetsAt?: number };
  cost: { monthUsd: number; capUsd: number; ttsChars: number; ttsCharCap: number };
  connectors: ConnectorStatus[];
}

export interface Dashboard {
  updatedAt: string;
  next?: { title: string; when: string; source: string };
  priorities: { title: string; meta?: string; source: string }[];
}

export type Command = 'mute' | 'unmute' | 'stop' | 'orb' | 'chat';

export type ClientMessage =
  | { t: 'text'; text: string; voice?: boolean }
  | { t: 'wake' }
  | { t: 'interrupt' }
  | { t: 'mute'; value: boolean }
  /** La page fabrique la voix elle-même : le serveur n'envoie que le texte, sans coût. */
  | { t: 'voice'; local: boolean }
  | { t: 'approve'; id: string; hash: string }
  | { t: 'reject'; id: string }
  | { t: 'edit'; id: string; args: Record<string, unknown> }
  | { t: 'undo'; id: string }
  | { t: 'forget'; id: number }
  /** Page au premier plan : sinon les alertes partent aussi sur Telegram. */
  | { t: 'visible'; value: boolean }
  | { t: 'audio_started'; messageId: string; ms: number };

export type ServerMessage =
  | { t: 'snapshot'; messages: ChatMessage[]; actions: Action[]; memories: Memory[]; status: Status; dashboard: Dashboard; state: OrbState }
  | { t: 'state'; state: OrbState }
  | { t: 'message'; message: ChatMessage }
  | { t: 'delta'; id: string; text: string }
  | { t: 'tool'; callId: string; connector: string; phase: 'start' | 'end'; ok?: boolean }
  | { t: 'action'; action: Action }
  | { t: 'memories'; memories: Memory[] }
  | { t: 'status'; status: Status }
  | { t: 'dashboard'; dashboard: Dashboard }
  | { t: 'audio'; messageId: string; seq: number; mime: string; data: string }
  | { t: 'say'; messageId: string; seq: number; text: string }
  | { t: 'stop_audio' }
  | { t: 'command'; name: Command }
  | { t: 'error'; message: string };
