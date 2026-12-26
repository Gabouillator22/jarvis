import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
// @ts-expect-error script sans types, servi tel quel au Mac
import { actions, allowed } from '../../web/public/companion.mjs';
import { command } from '../src/commands.js';
import { MacHub } from '../src/mac.js';

it('reconnaît les ordres adressés à l’interface, pas les phrases ordinaires', () => {
  expect(command('Jarvis, mute.')).toBe('mute');
  expect(command('Hey Jarvis, you can speak now')).toBe('unmute');
  expect(command('show me the chat, please')).toBe('chat');
  expect(command('Orbital view')).toBe('orb');
  expect(command('mute the Slack channel for Friday')).toBeUndefined();
  expect(command('stop the campaign tomorrow')).toBeUndefined();
});

it('le compagnon refuse secrets, dossiers cachés, liens sortants et adresses non web', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mac-'));
  const outside = mkdtempSync(join(tmpdir(), 'dehors-'));
  writeFileSync(join(outside, 'a.txt'), 'x');
  writeFileSync(join(root, 'note.md'), 'x');
  writeFileSync(join(root, 'passwords.txt'), 'x');
  mkdirSync(join(root, '.ssh'));
  writeFileSync(join(root, '.ssh/config.txt'), 'x');
  symlinkSync(join(outside, 'a.txt'), join(root, 'lien.txt'));
  await expect(allowed(join(root, 'note.md'), [root])).resolves.toContain('note.md');
  for (const bad of ['passwords.txt', '.ssh/config.txt', 'lien.txt']) await expect(allowed(join(root, bad), [root])).rejects.toThrow();
  await expect(actions.open_url({ url: 'file:///etc/passwd' })).rejects.toThrow();
  await expect(actions.open_app({ name: '/bin/sh' })).rejects.toThrow();
});

it('n’accepte le Mac qu’avec son jeton', () => {
  const hub = new MacHub(mkdtempSync(join(tmpdir(), 'hub-')));
  const fake = () => { const on: Record<string, (d?: any) => void> = {}; return { closed: false, send() {}, close() { this.closed = true; }, on(e: string, f: any) { on[e] = f; }, say: (v: object) => on.message!(JSON.stringify(v)) }; };
  const bad = fake();
  hub.attach(bad);
  bad.say({ token: 'faux' });
  expect([bad.closed, hub.connected()]).toEqual([true, false]);
  const good = fake();
  hub.attach(good);
  good.say({ token: hub.token });
  expect(hub.connected()).toBe(true);
});
