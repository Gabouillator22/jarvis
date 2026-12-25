import type { Memory } from '@jarvis/shared';
import { now, type DB } from './db.js';

const map = (r: Record<string, unknown>): Memory => ({
  id: Number(r.id), content: String(r.content), type: String(r.type), source: String(r.source),
  confidence: Number(r.confidence), createdAt: String(r.created_at),
});

export class Memories {
  constructor(private db: DB) {}
  add(content: string, type: string, source: string, confidence = 0.8): Memory {
    const r = this.db.prepare('insert into memories(content,type,source,confidence,created_at) values (?,?,?,?,?) returning *')
      .get(content, type, source, confidence, now());
    return map(r!);
  }
  /** 8 résultats au maximum. La requête est découpée en mots pour éviter la syntaxe FTS. */
  search(query: string, limit = 8): Memory[] {
    const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, 12);
    if (!words.length) return [];
    return this.db.prepare(`select m.* from memories_fts f join memories m on m.id = f.rowid
      where memories_fts match ? and m.forgotten_at is null order by rank limit ?`)
      .all(words.map((w) => `"${w}"*`).join(' OR '), Math.min(limit, 8)).map(map);
  }
  list(limit = 30): Memory[] {
    return this.db.prepare('select * from memories where forgotten_at is null order by id desc limit ?').all(limit).map(map);
  }
  forget(id: number) { this.db.prepare('update memories set forgotten_at = ? where id = ?').run(now(), id); }
}
