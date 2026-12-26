export interface Samples { samples: Float32Array; rate: number }

/** Façade du worker Kokoro. Rien n'est téléchargé tant qu'on ne l'a pas demandé. */
let worker: Worker | undefined;
let seq = 0;
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
export let onProgress: (percent: number) => void = () => {};
export const setProgress = (f: (percent: number) => void) => { onProgress = f; };

function ask(message: { text?: string; voice?: string }) {
  if (!worker) {
    worker = new Worker(new URL('./kokoro.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      if (e.data.progress !== undefined) return onProgress(e.data.progress);
      const p = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (e.data.error) p?.reject(new Error(e.data.error));
      else p?.resolve(e.data);
    };
  }
  const id = ++seq;
  return new Promise<any>((resolve, reject) => { waiting.set(id, { resolve, reject }); worker!.postMessage({ id, ...message }); });
}
export const loadFree = () => ask({});
export const speakFree = (text: string, voice: string): Promise<Samples> => ask({ text, voice });
