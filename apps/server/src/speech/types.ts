export interface SpeechToText {
  ready(): boolean;
  transcribe(wav: Buffer, signal?: AbortSignal): Promise<string>;
}
export interface TextToSpeech {
  ready(): boolean;
  notice?: string;
  speak(text: string, signal: AbortSignal): Promise<{ mime: string; audio: Buffer }>;
}
