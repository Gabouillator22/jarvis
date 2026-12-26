import type { OrbState } from '@jarvis/shared';
import { useEffect, useRef, useState } from 'react';
import { Chat } from './hud/Chat';
import { ConnectionsMenu } from './hud/Connections';
import { InitiativePanel } from './hud/Initiative';
import { LeftPanel, RightPanel, TopBar } from './hud/Panels';
import { createOrb, ORB_STATES, type Orb } from './scene/orb';
import { VoiceSetup } from './hud/VoiceSetup';
import { autoMic, connect, enableMic, orbInputs, orbState, setSettings, useStore } from './store';

const LABELS: Record<OrbState, string> = { idle: 'en veille', listening: "j'écoute", thinking: 'je réfléchis', working: "j'agis", speaking: 'je réponds', confirm: "j'attends ta validation", error: 'erreur' };
// Aperçu visuel d'un état : ?orbe=listening
const preview = new URLSearchParams(location.search).get('orbe') as OrbState | null;

/** Dit en clair si « Hey Jarvis » est écouté, et quoi faire sinon. */
function WakeHint({ onVoice }: { onVoice: () => void }) {
  const { micOn, micBusy, needsGesture, wakeTrained, listening, speaking, serverState } = useStore();
  if (!micOn) return <button className="primary wake-hint" disabled={micBusy} onClick={() => void enableMic()}>{micBusy ? 'Démarrage du micro…' : 'Activer « Hey Jarvis »'}</button>;
  if (needsGesture) return <button className="primary wake-hint">Clique une fois pour réveiller le micro</button>;
  if (listening || speaking || serverState !== 'idle') return null;
  if (!wakeTrained) return <button className="wake-hint" onClick={onVoice}>Apprendre ma voix pour « Hey Jarvis »</button>;
  return <p className="wake-hint meta">Dis « Hey Jarvis »</p>;
}

/** En plein écran, la dernière réponse reste lisible sous l'orbe (indispensable en muet). */
function Caption() {
  const last = useStore((s) => s.messages.at(-1));
  if (!last || last.role !== 'assistant') return null;
  return <p key={last.id} className="caption">{last.text.split(/^[ \t]*---[ \t]*$/m)[0]!.trim()}</p>;
}

function OrbView({ onVoice }: { onVoice: () => void }) {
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
      <WakeHint onVoice={onVoice} />
      <Caption />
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
  const [voice, setVoice] = useState(() => new URLSearchParams(location.search).has('voix'));
  const [connections, setConnections] = useState(() => new URLSearchParams(location.search).has('connexions'));
  const [initiative, setInitiative] = useState(() => new URLSearchParams(location.search).has('initiative'));
  const started = useRef(false);
  const view = useStore((s) => s.settings.view);
  const pending = useStore((s) => s.actions.some((a) => a.status === 'proposed'));
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'v' || e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return;
      setSettings({ view: useStore.getState().settings.view === 'orb' ? 'chat' : 'orb' });
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  useEffect(() => { fetch('/api/session').then((r) => r.json()).then((r) => setAuthed(r.authed)).catch(() => setAuthed(true)); }, []);
  useEffect(() => {
    if (authed && !started.current) { started.current = true; connect(); void autoMic(); }
  }, [authed]);

  if (authed === undefined) return null;
  if (!authed) return <Login onDone={() => setAuthed(true)} />;
  return (
    <main className={`app view-${view} ${pending ? 'pending' : ''} ${panels ? 'show-panels' : ''}`}>
      <TopBar onPanels={() => setPanels((p) => !p)} onConnections={() => setConnections(true)} onVoice={() => setVoice(true)} onInitiative={() => setInitiative(true)} />
      <OrbView onVoice={() => setVoice(true)} />
      <LeftPanel />
      <RightPanel />
      <Chat />
      {voice && <VoiceSetup onClose={() => setVoice(false)} onConnections={() => { setVoice(false); setConnections(true); }} />}
      {initiative && <InitiativePanel onClose={() => setInitiative(false)} />}
      {connections && <ConnectionsMenu onClose={() => setConnections(false)} />}
    </main>
  );
}
