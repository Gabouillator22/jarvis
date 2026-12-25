#!/usr/bin/env node
// Test à l'aveugle : le même texte avec chaque voix française masculine du compte ElevenLabs.
// Écoute voix/A.mp3, B.mp3… puis ouvre voix/reponses.txt.
import { mkdirSync, writeFileSync } from 'node:fs';
import { envPath, readEnv } from './env-file.mjs';

const env = readEnv(envPath(process.argv[2]));
const key = env.ELEVENLABS_API_KEY;
if (!key) { console.error('Saisir d’abord ELEVENLABS_API_KEY.'); process.exit(1); }
const api = (path, init = {}) => fetch(`https://api.elevenlabs.io/v1/${path}`, { ...init, headers: { 'xi-api-key': key, 'content-type': 'application/json' } });
const text = 'Trois relances à faire ce matin. La plus chaude : une agence de Lyon, sans réponse depuis six jours.';
const list = await (await api('voices')).json();
if (!list.voices) { console.error('Liste des voix refusée.'); process.exit(1); }
const male = list.voices.filter((v) => v.labels?.gender === 'male');
const french = male.filter((v) => v.labels?.language === 'fr' || v.verified_languages?.some((l) => l.language === 'fr'));
const picks = [...new Set([...french, ...male.filter((v) => /deep|low/i.test(`${v.labels?.description} ${v.description}`)), ...male])].slice(0, 5);
mkdirSync('voix', { recursive: true });
const answers = [];
for (const [i, voice] of picks.sort(() => Math.random() - 0.5).entries()) {
  const res = await api(`text-to-speech/${voice.voice_id}?output_format=mp3_44100_64`, { method: 'POST', body: JSON.stringify({ text, model_id: 'eleven_flash_v2_5', language_code: 'fr' }) });
  if (!res.ok) continue;
  const letter = 'ABCDE'[i];
  writeFileSync(`voix/${letter}.mp3`, Buffer.from(await res.arrayBuffer()));
  answers.push(`${letter} : ${voice.name}  ELEVENLABS_VOICE_ID=${voice.voice_id}`);
}
writeFileSync('voix/reponses.txt', `${answers.join('\n')}\n`);
console.log(`${answers.length} échantillons dans ./voix/`);
