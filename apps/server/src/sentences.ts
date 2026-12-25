/** Découpe le flux en phrases pour le TTS. Tout ce qui suit une ligne « --- » reste à l'écran. */
export class Sentences {
  private buffer = '';
  private screenOnly = false;

  push(delta: string): string[] {
    if (this.screenOnly) return [];
    this.buffer += delta;
    const cut = this.buffer.search(/(^|\n)[ \t]*---/);
    if (cut >= 0) {
      this.buffer = this.buffer.slice(0, cut);
      const rest = this.drain(true);
      this.screenOnly = true;
      return rest;
    }
    return this.drain(false);
  }

  flush(): string[] {
    return this.screenOnly ? [] : this.drain(true);
  }

  private drain(all: boolean): string[] {
    const out: string[] = [];
    // Fin de phrase suivie d'un espace : « 3.5 » et les URL ne sont pas coupés.
    const end = /[.!?…](?=\s)|\n/g;
    let start = 0;
    for (let m = end.exec(this.buffer); m; m = end.exec(this.buffer)) {
      const sentence = this.buffer.slice(start, m.index + 1).trim();
      // Trop court (« M. », « 1. ») : on attend la suite.
      if (sentence.length < 12 && m[0] !== '\n') continue;
      if (sentence) out.push(sentence);
      start = m.index + 1;
    }
    this.buffer = this.buffer.slice(start);
    if (all && this.buffer.trim()) { out.push(this.buffer.trim()); this.buffer = ''; }
    return out.map(speakable).filter(Boolean);
  }
}

const speakable = (s: string) => s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/[*_`#>|]/g, '').replace(/^[-•]\s*/, '').trim();
