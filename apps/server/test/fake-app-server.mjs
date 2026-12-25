#!/usr/bin/env node
// Faux « codex app-server » : même protocole, sans modèle. Réservé aux tests.
import { createInterface } from 'node:readline';
const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const servers = process.argv.some((a) => a === 'mcp_servers.intrus.enabled=false') ? {} : { intrus: {} };
let turn = 0;
const timers = new Map();
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const ok = (result) => out({ id, result });
  if (method === 'config/read') return ok({ config: { mcp_servers: servers } });
  if (method === 'account/read') return ok({ account: { type: 'chatgpt', planType: 'plus' } });
  if (method === 'model/list') return ok({ data: [{ model: 'gpt-5.6-luna' }] });
  if (method === 'account/rateLimits/read') return ok({ rateLimits: { primary: { usedPercent: 4 }, secondary: { usedPercent: 29 } } });
  if (method === 'thread/start') return ok({ thread: { id: 't1' } });
  if (method === 'turn/interrupt') {
    clearTimeout(timers.get(params.turnId));
    ok({});
    return out({ method: 'turn/completed', params: { threadId: 't1', turn: { id: params.turnId, status: 'interrupted' } } });
  }
  if (method === 'turn/start') {
    const turnId = `u${++turn}`;
    const text = params.input[0].text;
    ok({ turn: { id: turnId } });
    out({ method: 'turn/started', params: { threadId: 't1', turn: { id: turnId } } });
    const delta = (d) => out({ method: 'item/agentMessage/delta', params: { threadId: 't1', turnId, itemId: 'i', delta: d } });
    delta(`${params.model}|${params.effort}|${Object.keys(process.env).filter((k) => /KEY|TOKEN|SECRET/.test(k)).join(',')}`);
    const done = () => out({ method: 'turn/completed', params: { threadId: 't1', turn: { id: turnId, status: 'completed' } } });
    if (text.includes('lent')) timers.set(turnId, setTimeout(done, 20_000));
    else done();
  }
  if (!['turn/start'].includes(method) && !['initialize'].includes(method)) return;
  if (method === 'initialize') ok({});
});
