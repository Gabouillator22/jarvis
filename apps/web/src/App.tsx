import type { OrbState } from '@jarvis/shared';
import { useEffect, useRef, useState } from 'react';
import { Chat } from './hud/Chat';
import { ConnectionsMenu } from './hud/Connections';
import { LeftPanel, RightPanel, TopBar } from './hud/Panels';
import { createOrb, ORB_STATES, type Orb } from './scene/orb';
import { connect, orbInputs, orbState, useStore } from './store';

const LABELS: Record<OrbState, string> = { idle: 'en veille', listening: "j'écoute", thinking: 'je réfléchis', working: "j'agis", speaking: 'je réponds', confirm: "j'attends ta validation", error: 'erreur' };
// Aperçu visuel d'un état : ?orbe=listening
const preview = new URLSearchParams(location.search).get('orbe') as OrbState | null;

function OrbView() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const label = useRef<HTMLParagraphElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let orb: Orb;
    try {
      orb = createOrb(canvas.current!, orbInputs);
    } catch {
      setFailed(true);
      return;
    }
    (window as any).__orb = orb;
    // Abonnement direct : aucun rendu React pour piloter la scène.
    const apply = (s: ReturnType<typeof useStore.getState>) => {
      const state = preview && ORB_STATES.includes(preview) ? preview : orbState(s);
      orb.setState(state);
      orb.setBeams(new Set(Object.values(s.tools)).size);
      if (label.current) { label.current.textContent = LABELS[state]; label.current.dataset.state = state; }
    };
    apply(useStore.getState());
    const unsubscribe = useStore.subscribe(apply);
    return () => { unsubscribe(); orb.dispose(); };
  }, []);

  return (
    <div className="orb">
      <canvas ref={canvas} aria-hidden="true" />
      {failed && <p className="empty">WebGL indisponible sur cet appareil.</p>}
      <p className="orb-label" ref={label} />
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  return (
    <form className="login" onSubmit={async (e) => {
      e.preventDefault();
      const res = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
      if (res.ok) onDone();
      else setError((await res.json()).error);
    }}>
      <span className="brand">JARVIS</span>
      <label htmlFor="code">Code d'accès</label>
      <input id="code" type="password" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
      <button className="primary">Entrer</button>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

export function App() {
  const [authed, setAuthed] = useState<boolean>();
  const [panels, setPanels] = useState(false);
  const [connections, setConnections] = useState(() => new URLSearchParams(location.search).has('connexions'));
  const started = useRef(false);

  useEffect(() => { fetch('/api/session').then((r) => r.json()).then((r) => setAuthed(r.authed)).catch(() => setAuthed(true)); }, []);
  useEffect(() => {
    if (authed && !started.current) { started.current = true; connect(); }
  }, [authed]);

  if (authed === undefined) return null;
  if (!authed) return <Login onDone={() => setAuthed(true)} />;
  return (
    <main className={`app ${panels ? 'show-panels' : ''}`}>
      <TopBar onPanels={() => setPanels((p) => !p)} onConnections={() => setConnections(true)} />
      <OrbView />
      <LeftPanel />
      <RightPanel />
      <Chat />
      {connections && <ConnectionsMenu onClose={() => setConnections(false)} />}
    </main>
  );
}
