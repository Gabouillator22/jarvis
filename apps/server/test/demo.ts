/** Démonstration locale, données fictives : npx tsx apps/server/test/demo.ts puis http://localhost:3391 */
import { createServer } from 'node:http';
import { buildApp } from '../src/app.js';
import { Connections } from '../src/connections.js';
import { GoogleOAuth } from '../src/google-oauth.js';
import { world } from './helpers.js';

const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((r) => { const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); r(); }); });
createServer((_q, r) => r.end('{"status":"ok"}')).listen(3390, '127.0.0.1');

/** Une voix de test : un murmure modulé, de la durée de la phrase. */
function wav(text: string) {
  const rate = 8000, n = Math.round(rate * Math.max(1, text.length * 0.06));
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(1500 * Math.sin(i * 0.12) * Math.abs(Math.sin(i / 1400))), 44 + i * 2);
  return b;
}

const w = await world(async (input, e, signal, g) => {
  const text = input.text;
  if (/agent/i.test(text)) {
    e.onStep?.({ id: 'a1', connector: 'subagent', phase: 'start', agent: true, label: 'Agences à Lyon' });
    await pause(1500, signal);
    e.onStep?.({ id: 'a2', connector: 'subagent', phase: 'start', agent: true, label: 'Relances en retard' });
    await pause(12_000, signal);
  } else if (/mail|write/i.test(text)) {
    await g.call('gmail_send', { to: ['camille@exemple.fr'], subject: 'Suite à notre appel', body: 'Bonjour Camille,\n\nVoici le créneau dont nous avions parlé : jeudi à 10 h.' });
  } else if (/search|web/i.test(text)) {
    e.onStep?.({ id: `w${Date.now()}`, connector: 'web', phase: 'start' });
    await pause(6000, signal);
  } else await pause(1800, signal);
  if (signal.aborted) return '';
  const answer = 'You have two meetings today, sir. The first is with Camille at ten, which leaves you just enough time to look prepared.\n---\n10 h : Camille Martin, Studio Exemple\n15 h : point pipeline';
  e.onDelta(answer);
  return answer;
}, { env: { JARVIS_PORT: '3391', JARVIS_BRAIN: 'hermes', HERMES_URL: 'http://127.0.0.1:3390/p/jarvis' } });

w.gateway.read = (async (name: string) => (name === 'calendar_events'
  ? [{ titre: 'Appel avec Camille', debut: new Date(Date.now() + 5.4e6).toISOString() }]
  : { tasks: [{ title: 'Relancer Studio Exemple', priority: 'High', due: '2026-12-29' }, { title: 'Préparer la propale Atelier Nord', priority: 'Urgent' }, { title: 'Tourner le script vidéo', priority: 'Normal' }] })) as typeof w.gateway.read;
w.gateway.statuses = () => [{ id: 'gmail', label: 'Gmail', state: 'ok' }, { id: 'calendar', label: 'Agenda', state: 'ok' }, { id: 'drive', label: 'Drive', state: 'ok' }, { id: 'notion', label: 'Notion', state: 'ok' }, { id: 'github', label: 'GitHub', state: 'error', detail: 'jeton expiré' }];
const add = (q: string, a: string, days: number) => {
  w.conversation.start();
  for (const [role, text] of [['user', q], ['assistant', a]]) {
    w.db.prepare('insert into messages (id, conversation_id, role, channel, text, created_at) values (?,?,?,?,?,?)').run(crypto.randomUUID(), w.conversation.id, role, 'voice', text, new Date(Date.now() - days * 864e5 + (role === 'user' ? 0 : 1000)).toISOString());
  }
};
add('Who should I follow up with this week?', 'Three people, sir. Studio Exemple first.', 12);
add('Draft a message for Atelier Nord', 'Done, sir. It is waiting for your approval.', 3);
add('What is on my calendar tomorrow?', 'A single meeting, sir. Try not to lose it.', 1);
add('Find me agencies in Lyon', 'I found eleven worth your time, sir.', 0.05);
const tts = { ready: () => true, name: 'kokoro' as const, speak: async (text: string) => ({ mime: 'audio/wav', audio: wav(text) }) };
(w.conversation as any).tts = tts;
const { app } = await buildApp({ config: w.config, brain: w.brain, conversation: w.conversation, gateway: w.gateway, memories: w.memories, costs: w.costs, stt: { ready: () => false, transcribe: async () => '' } as any, tts, mcpToken: 'x', telegram: () => false, connections: new Connections(w.config.dataDir, w.config.env), oauth: new GoogleOAuth(w.config.env), reload: async () => {} });
await app.listen({ host: '127.0.0.1', port: 3391 });
console.log('démo sur http://localhost:3391');
