import react from '@vitejs/plugin-react';
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig } from 'vite';

/** Sert le moteur ONNX depuis le même hôte (aucun CDN). */
const ortAssets = () => ({
  name: 'ort-assets',
  buildStart() {
    const dist = dirname(createRequire(import.meta.url).resolve('onnxruntime-web'));
    mkdirSync(join(import.meta.dirname, 'public/ort'), { recursive: true });
    for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) copyFileSync(join(dist, f), join(import.meta.dirname, 'public/ort', f));
    // La voix libre (Kokoro) a besoin de sa propre version du moteur.
    const tts = dirname(createRequire(import.meta.url).resolve('@huggingface/transformers'));
    mkdirSync(join(import.meta.dirname, 'public/ort-tts'), { recursive: true });
    for (const f of ['ort-wasm-simd-threaded.jsep.wasm', 'ort-wasm-simd-threaded.jsep.mjs']) copyFileSync(join(tts, f), join(import.meta.dirname, 'public/ort-tts', f));
  },
});

export default defineConfig({
  plugins: [react(), ortAssets()],
  worker: { format: 'es' },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:3300', '/ws': { target: 'ws://127.0.0.1:3300', ws: true } } },
  build: { chunkSizeWarningLimit: 900 },
});
