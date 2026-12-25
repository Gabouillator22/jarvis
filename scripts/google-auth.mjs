#!/usr/bin/env node
// Obtient GOOGLE_REFRESH_TOKEN (Gmail et Agenda) et l'écrit dans le fichier d'environnement.
// Client OAuth de type « Application de bureau », GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET déjà saisis.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { envPath, readEnv, setEnv } from './env-file.mjs';

const file = envPath(process.argv[2]);
const env = readEnv(file);
if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) { console.error('Saisir d’abord GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET avec set-secret.mjs.'); process.exit(1); }
const port = 53682;
const redirect = `http://127.0.0.1:${port}`;
const state = randomBytes(16).toString('hex');
const verifier = randomBytes(48).toString('base64url');
const scope = ['gmail.readonly', 'gmail.compose', 'calendar.events', 'drive.readonly'].map((s) => `https://www.googleapis.com/auth/${s}`).join(' ');
const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
  client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: 'code', scope, state,
  access_type: 'offline', prompt: 'consent', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
})}`;

const server = createServer(async (req, res) => {
  const q = new URL(req.url, redirect).searchParams;
  if (q.get('state') !== state || !q.get('code')) { res.writeHead(400).end(); return; }
  const token = await (await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ code: q.get('code'), client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier }),
  })).json();
  const ok = Boolean(token.refresh_token);
  if (ok) setEnv(file, 'GOOGLE_REFRESH_TOKEN', token.refresh_token);
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(ok ? 'Jarvis est connecté. Tu peux fermer cette page.' : 'Échec, voir le terminal.');
  console.log(ok ? `GOOGLE_REFRESH_TOKEN enregistré dans ${file}.` : `Échec : ${token.error_description ?? token.error}`);
  server.close();
  process.exitCode = ok ? 0 : 1;
});
server.listen(port, '127.0.0.1', () => console.log(`Ouvre cette adresse dans ton navigateur :\n\n${url}\n`));
