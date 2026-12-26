export interface SpeechToText {
  ready(): boolean;
  transcribe(wav: Buffer, signal?: AbortSignal): Promise<string>;
}
export interface Voice { id: string; name: string; detail: string; french: boolean }
export interface TextToSpeech {
  ready(): boolean;
  notice?: string;
  name?: 'kokoro' | 'elevenlabs';
  speak(text: string, signal: AbortSignal, options?: { voice?: string; previous?: string }): Promise<{ mime: string; audio: Buffer }>;
  voices?(): Promise<Voice[]>;
  voiceId?(): string;
}
