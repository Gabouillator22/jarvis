import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface Socket { send(data: string): void; close(): void; on(event: 'message' | 'close', f: (data?: any) => void): void }
type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

/** Le Mac de Gabriel : un petit programme s'y connecte et exécute une liste fermée d'actions. */
export class MacHub {
  readonly token: string;
  private socket?: Socket;
  private pending = new Map<number, Pending>();
  private seq = 0;
  onChange?: () => void;

  constructor(dataDir: string) {
    const file = join(dataDir, 'companion.token');
    if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
    this.token = readFileSync(file, 'utf8').trim();
  }
  connected() { return Boolean(this.socket); }

  attach(socket: Socket) {
    let accepted = false;
    const timer = setTimeout(() => socket.close(), 5000);
    socket.on('message', (raw) => {
      let m: any;
      try { m = JSON.parse(String(raw)); } catch { return socket.close(); }
      if (!accepted) {
        const given = Buffer.from(String(m.token ?? ''));
        const wanted = Buffer.from(this.token);
        if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return socket.close();
        accepted = true;
        clearTimeout(timer);
        this.socket?.close();
        this.socket = socket;
        return this.onChange?.();
      }
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) p?.reject(new Error(String(m.error)));
      else p?.resolve(m.result);
    });
    socket.on('close', () => {
      clearTimeout(timer);
      if (this.socket !== socket) return;
      this.socket = undefined;
      for (const p of this.pending.values()) p.reject(new Error('Le Mac s’est déconnecté'));
      this.pending.clear();
      this.onChange?.();
    });
  }

  call(method: string, params: Record<string, unknown>, timeoutMs = 20_000): Promise<any> {
    const socket = this.socket;
    if (!socket) return Promise.reject(new Error('Compagnon Mac non lancé'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Le Mac ne répond pas')); }, timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
}
