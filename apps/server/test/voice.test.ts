import { expect, it } from 'vitest';
import { withoutWake } from '../src/app.js';
import { ElevenLabsTts } from '../src/speech/elevenlabs.js';
import { ElevenLabsStt, firstReady } from '../src/speech/elevenlabs-stt.js';
import { OpenAiStt } from '../src/speech/openai-stt.js';
import { world } from './helpers.js';

it('retire le mot d’éveil en tête, et seulement là', () => {
  expect(withoutWake('Hey Jarvis, quel est mon programme ?')).toBe('quel est mon programme ?');
  expect(withoutWake('Jarvis.')).toBe('');
  expect(withoutWake('Envoie ça à Jarvis demain')).toBe('Envoie ça à Jarvis demain');
});

it('ElevenLabs : bonne voix, français imposé, qualité 128 kb/s, liste sans la clé', async () => {
  const w = await world();
  w.env.ELEVENLABS_API_KEY = 'cle-secrete';
  w.env.ELEVENLABS_VOICE_ID = 'choisie';
  const calls: { url: string; body: any }[] = [];
  const tts = new ElevenLabsTts(w.config, w.costs, (async (url: string, init: any) => {
    calls.push({ url, body: init.body && JSON.parse(init.body) });
    return url.endsWith('/voices')
      ? Response.json({ voices: [{ voice_id: 'a', name: 'Anglais', labels: { gender: 'male' } }, { voice_id: 'b', name: 'Paul', labels: { gender: 'male', language: 'fr' } }] })
      : new Response(new Uint8Array([1]));
  }) as typeof fetch);
  await tts.speak('Bonjour Monsieur.', AbortSignal.timeout(1000));
  await tts.speak('Good evening, sir.', AbortSignal.timeout(1000), { voice: 'essai' });
  expect(calls[0]!.url).toContain('/choisie/stream?output_format=mp3_44100_128');
  expect(calls[0]!.body.language_code).toBe('fr');
  expect(calls[1]!.url).toContain('/essai/');
  expect(calls[1]!.body.language_code).toBe('en');
  const voices = await tts.voices();
  expect(voices.map((v) => v.name)).toEqual(['Paul', 'Anglais']);
  expect(JSON.stringify(voices)).not.toContain('cle-secrete');
});

it('transcrit avec ElevenLabs quand il n’y a pas de clé OpenAI', async () => {
  const w = await world();
  w.env.ELEVENLABS_API_KEY = 'cle';
  let sent: FormData | undefined;
  const eleven = new ElevenLabsStt(w.config, w.costs, (async (_u: string, init: any) => { sent = init.body; return Response.json({ text: ' hello ' }); }) as typeof fetch);
  const stt = firstReady(new OpenAiStt(w.config, w.costs), eleven);
  expect(stt.ready()).toBe(true);
  expect(await stt.transcribe(Buffer.alloc(32_044))).toBe('hello');
  expect(sent!.get('model_id')).toBe('scribe_v2');
  expect(w.costs.monthUsd()).toBe(0);
});
