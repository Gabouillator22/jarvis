import { useEffect, useRef, useState } from 'react';
import { browserStt, enableMic, interrupt, pushToTalk, sendText, toggleMute, useStore } from '../store';
import { ActionCard } from './ActionCard';

const QUICK = ['Brief', 'Qui je relance ?', 'Débrief'];

/** Le texte après « --- » est le détail, affiché et jamais lu. */
const render = (text: string) => text.replace(/^[ \t]*---[ \t]*$/m, '').replace(/\*\*(.+?)\*\*/g, '$1');

export function Chat() {
  const messages = useStore((s) => s.messages);
  const actions = useStore((s) => s.actions);
  const { micOn, micBusy, muted, listening, speaking, error, status } = useStore();
  const [text, setText] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const pending = actions.filter((a) => a.status === 'proposed');

  useEffect(() => {
    if (pinned.current) log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [messages]);

  const submit = (value: string) => {
    if (!value.trim()) return;
    pinned.current = true;
    sendText(value.trim());
    setText('');
  };

  return (
    <div className="chat">
      {pending.length > 0 && <div className="cards">{pending.map((a) => <ActionCard key={a.id} action={a} />)}</div>}
      <div className="log" ref={log} aria-live="polite" onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        {messages.length === 0 && <p className="empty">Écris ou dis « Hey Jarvis ».</p>}
        {messages.map((m) => (
          <p key={m.id} className={`msg ${m.role}`}>
            {m.channel !== 'text' && <span className="channel">{m.channel === 'voice' ? 'voix' : m.channel === 'telegram' ? 'Telegram' : 'planifié'}</span>}
            {render(m.text)}
            {m.interrupted && <span className="channel">interrompu</span>}
          </p>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}<button className="link" onClick={() => useStore.setState({ error: undefined })}>Fermer</button></p>}
      <div className="quick">
        {QUICK.map((q) => <button key={q} onClick={() => submit(q)}>{q}</button>)}
        <button onClick={() => { setText('Note : '); document.getElementById('entry')?.focus(); }}>Note…</button>
      </div>
      <form className="entry" onSubmit={(e) => { e.preventDefault(); submit(text); }}>
        <button type="button" className={`mic ${listening ? 'on' : ''}`} disabled={micBusy}
          title={status?.stt === false && !browserStt ? 'Transcription non connectée' : micOn ? 'Parler' : 'Activer le micro et le wake word'}
          onClick={() => void (micOn ? pushToTalk() : enableMic())}>
          {micBusy ? '…' : listening ? 'Stop' : micOn ? 'Parler' : 'Micro'}
        </button>
        <input id="entry" value={text} onChange={(e) => setText(e.target.value)} placeholder="Écrire à Jarvis" aria-label="Message pour Jarvis" autoComplete="off" />
        <button type="button" className={`mute ${muted ? 'muted' : ''}`} aria-pressed={muted} onClick={toggleMute}>{muted ? 'Muet' : 'Voix'}</button>
        {speaking && <button type="button" onClick={interrupt}>Couper</button>}
        <button type="submit" className="primary">Envoyer</button>
      </form>
    </div>
  );
}
