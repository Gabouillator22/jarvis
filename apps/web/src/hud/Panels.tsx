import { send, setSettings, useStore } from '../store';

export const when = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('fr-FR', iso.length > 10 ? { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } : { weekday: 'short', day: 'numeric', month: 'short' });
};
const DONE: Record<string, string> = { done: 'fait', failed: 'échec', rejected: 'refusée', undone: 'annulée', executing: 'en cours', approved: 'en cours' };

export function TopBar({ onPanels, onConnections, onVoice, onInitiative }: { onPanels: () => void; onConnections: () => void; onVoice: () => void; onInitiative: () => void }) {
  const status = useStore((s) => s.status);
  const connected = useStore((s) => s.connected);
  return (
    <header className="topbar">
      <span className="brand">JARVIS</span>
      {!connected && <span className="pill bad">hors ligne</span>}
      {status && (
        <>
          <span className={`pill ${status.brain.ok ? 'ok' : 'bad'}`} title={status.brain.detail}>{status.brain.ok ? status.brain.model : `cerveau : ${status.brain.detail}`}</span>
          {status.quota && <span className={`pill ${Math.max(status.quota.fiveHourPct, status.quota.weekPct) > 80 ? 'warn' : ''}`}>quota 5 h {status.quota.fiveHourPct} % · sem. {status.quota.weekPct} %</span>}
          <span className="pill">API {status.cost.monthUsd.toFixed(2)} / {status.cost.capUsd} $</span>
          {status.cost.ttsChars > 0 && <span className="pill">voix {Math.round((status.cost.ttsChars / status.cost.ttsCharCap) * 100)} %</span>}
          {status.ttsNotice && <span className="pill warn">{status.ttsNotice}</span>}
          <span className="connectors">
            {status.connectors.filter((c) => c.state !== 'off' && !(c.id === 'mac' && c.state === 'error')).map((c) => (
              <span key={c.id} className={`pill conn ${c.state}`} title={c.detail ?? 'connecté'}>{c.label}{c.state === 'error' ? ' · en panne' : ''}</span>
            ))}
            {status.tts === 'browser' && !status.ttsNotice && <span className="pill warn">voix de secours</span>}
          </span>
        </>
      )}
      <ViewSwitch />
      <button className="connections-toggle" onClick={onInitiative}>Initiative</button>
      <button className="connections-toggle" onClick={onVoice}>Réglages voix</button>
      <button className="connections-toggle" onClick={onConnections}>Connexions</button>
      <button className="panels-toggle" onClick={onPanels}>Infos</button>
    </header>
  );
}

function ViewSwitch() {
  const view = useStore((s) => s.settings.view);
  return <button className="connections-toggle" title="Touche V" onClick={() => setSettings({ view: view === 'orb' ? 'chat' : 'orb' })}>{view === 'orb' ? 'Messages' : 'Orbe'}</button>;
}

export function LeftPanel() {
  const dashboard = useStore((s) => s.dashboard);
  const memories = useStore((s) => s.memories);
  return (
    <aside className="side left">
      {dashboard?.next && (
        <section>
          <h2>Prochaine échéance</h2>
          <p className="big">{dashboard.next.title}</p>
          <p className="meta">{when(dashboard.next.when)} · {dashboard.next.source}</p>
        </section>
      )}
      {Boolean(dashboard?.priorities.length) && (
        <section>
          <h2>Priorités</h2>
          <ol>{dashboard!.priorities.map((p) => <li key={p.title}>{p.title}<span className="meta">{[p.meta, p.source].filter(Boolean).join(' · ')}</span></li>)}</ol>
        </section>
      )}
      {memories.length > 0 && (
        <section>
          <h2>Retenu</h2>
          <ul>
            {memories.slice(0, 6).map((m) => (
              <li key={m.id}>
                {m.content}
                <span className="meta">{m.source} · {m.createdAt.slice(0, 10)}</span>
                <button className="link" onClick={() => send({ t: 'forget', id: m.id })}>Oublier</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}

export function RightPanel() {
  const actions = useStore((s) => s.actions);
  const tools = useStore((s) => s.tools);
  const status = useStore((s) => s.status);
  const past = actions.filter((a) => a.status !== 'proposed').slice(0, 8);
  const running = Object.values(tools);
  if (!past.length && !running.length) return <aside className="side right" />;
  return (
    <aside className="side right">
      {running.length > 0 && (
        <section>
          <h2 className="warm-text">En cours</h2>
          <ul>{running.map((id, i) => <li key={i}>{status?.connectors.find((c) => c.id === id)?.label ?? id}</li>)}</ul>
        </section>
      )}
      {past.length > 0 && (
        <section>
          <h2>Activité</h2>
          <ul>
            {past.map((a) => (
              <li key={a.id}>
                {a.title}
                <span className={`meta ${a.status === 'failed' ? 'bad-text' : ''}`}>{DONE[a.status]}{a.status === 'failed' && a.result ? ` : ${a.result}` : ''}</span>
                {a.undoable && <button className="link" onClick={() => send({ t: 'undo', id: a.id })}>Annuler</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}
