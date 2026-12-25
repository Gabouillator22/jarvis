#!/usr/bin/env node
// Affiche l'identifiant de ceux qui ont écrit au bot. Envoyer d'abord un message au bot.
import { envPath, readEnv } from './env-file.mjs';

const token = readEnv(envPath(process.argv[2])).TELEGRAM_BOT_TOKEN;
if (!token) { console.error('Saisir d’abord TELEGRAM_BOT_TOKEN.'); process.exit(1); }
const body = await (await fetch(`https://api.telegram.org/bot${token}/getUpdates`)).json();
if (!body.ok) { console.error(body.description); process.exit(1); }
const seen = new Map(body.result.flatMap((u) => (u.message ? [[u.message.from.id, u.message.from.first_name]] : [])));
if (!seen.size) console.log('Aucun message reçu. Écris à ton bot puis relance.');
for (const [id, name] of seen) console.log(`${id}  ${name}`);
