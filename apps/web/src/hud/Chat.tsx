import { useEffect, useRef, useState } from 'react';
import { browserStt, enableMic, interrupt, pushToTalk, sendText, setSettings, useStore } from '../store';
import { ActionCard } from './ActionCard';
import { History } from './History';
import { Icon } from './Icon';

const QUICK = ['Brief', 'Qui je relance ?', 'Débrief'];
const CHANNEL = { voice: 'à la voix', telegram: 'Telegram', schedule: 'planifié', text: '' };

/** Le texte après « --- » est le détail, affiché et jamais lu. */
const render = (text: string) => text.replace(/^[ \t]*---[ \t]*$/m, '').replace(/\*\*(.+?)\*\*/g, '$1');

/** La conversation, affichée à la demande. */
export function ChatPanel() {
  const messages = useStore((s) => s.messages);
  const [history, setHistory] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    if (pinned.current) log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [messages, history]);
  return (
    <section className="chat glass" aria-label="Conversation">
      <header>
        <button className="disclose" aria-expanded={history} onClick={() => setHistory(!history)}><Icon name="chevron" />Historique</button>
        <button className="round" aria-label="Masquer la conversation" title="Masquer (V)" onClick={() => setSettings({ view: 'orb' })}><Icon name="close" /></button>
      </header>
      {history ? <History onPick={() => setHistory(false)} /> : (
        <>
          <div className="log" ref={log} aria-live="polite" onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
            {messages.length === 0 && <p className="empty">Écris, ou dis « Hey Jarvis ».</p>}
            {messages.map((m) => (
              <p key={m.id} className={`msg ${m.role}`}>
                {render(m.text)}
                {(CHANNEL[m.channel] || m.interrupted) && <span className="meta">{[CHANNEL[m.channel], m.interrupted && 'interrompu'].filter(Boolean).join(', ')}</span>}
              </p>
            ))}
          </div>
          <div className="quick">
            {QUICK.map((q) => <button key={q} onClick={() => sendText(q)}>{q}</button>)}
          </div>
        </>
      )}
    </section>
  );
}

/** Actions à valider : visibles dans toutes les vues. */
export function Cards() {
  const pending = useStore((s) => s.actions).filter((a) => a.status === 'proposed');
  return pending.length ? <div className="cards">{pending.map((a) => <ActionCard key={a.id} action={a} />)}</div> : null;
}

/** La barre fine du bas. */
export function Bar() {
  const { micOn, micBusy, listening, speaking, serverState, error, status } = useStore();
  const [text, setText] = useState('');
  const busy = speaking || serverState === 'thinking' || serverState === 'working';
  return (
    <div className="dock">
      {error && <p className="error" role="alert">{error}<button className="link" onClick={() => useStore.setState({ error: undefined })}>Fermer</button></p>}
      <form className="bar glass" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { sendText(text.trim()); setText(''); } }}>
        <button type="button" className={`round mic ${listening ? 'on' : ''}`} disabled={micBusy} aria-label={listening ? 'Terminer' : micOn ? 'Parler' : 'Activer le micro'}
          title={status?.stt === false && !browserStt ? 'Transcription non connectée' : micOn ? 'Parler' : 'Activer le micro et « Hey Jarvis »'}
          onClick={() => void (micOn ? pushToTalk() : enableMic())}><Icon name={listening ? 'stop' : 'mic'} /></button>
        <input id="entry" value={text} onChange={(e) => setText(e.target.value)} placeholder="Écrire à Jarvis…" aria-label="Message pour Jarvis" autoComplete="off" />
        {text.trim() ? <button className="round" aria-label="Envoyer"><Icon name="send" /></button>
          : busy && <button type="button" className="round" aria-label="Interrompre Jarvis" title="Interrompre (Échap)" onClick={interrupt}><Icon name="stop" /></button>}
      </form>
    </div>
  );
}
