#!/usr/bin/env node
// Saisie masquée d'une variable. Mac : node scripts/set-secret.mjs NOM
// VPS : sudo node /opt/jarvis/scripts/set-secret.mjs NOM /etc/jarvis/jarvis.env
import { askHidden, envPath, setEnv } from './env-file.mjs';

const [name, file] = process.argv.slice(2);
if (!name || !/^[A-Z0-9_]+$/.test(name)) { console.error('usage : set-secret.mjs NOM_DE_VARIABLE [fichier]'); process.exit(1); }
const value = await askHidden(`${name} (saisie masquée) : `);
if (!value) { console.error('Rien saisi, rien changé.'); process.exit(1); }
setEnv(envPath(file), name, value);
console.log(`${name} enregistrée dans ${envPath(file)}. Redémarrer : sudo systemctl restart jarvis (VPS).`);
