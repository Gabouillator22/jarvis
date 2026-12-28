import type { OrbState } from '@jarvis/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AgentsView, useCells } from './hud/Agents';
import { Bar, Cards, ChatPanel } from './hud/Chat';
import { ConnectionsMenu } from './hud/Connections';
import { Icon, type IconName } from './hud/Icon';
import { InitiativePanel } from './hud/Initiative';
import { Menu, type Sheet } from './hud/Menu';
import { VoiceSetup } from './hud/VoiceSetup';
import { activity } from './labels';
import { orbLayout } from './layout';
import { createOrb, ORB_STATES, type Orb, type OrbLayout } from './scene/orb';
import { autoMic, cancelListening, connect, enableMic, interrupt, isBusy, orbInputs, orbState, setSettings, toggleMute, useStore } from './store';
import type { View } from './voice/settings';

// Aperçu visuel d'un état : ?orbe=listening
const preview = new URLSearchParams(location.search).get('orbe') as OrbState | null;
const shown = (s: ReturnType<typeof useStore.getState>) => (preview && ORB_STATES.includes(preview) ? preview : orbState(s));

/** Dit en clair si « Hey Jarvis » est écouté, et quoi faire sinon. */
function WakeHint({ onVoice }: { onVoice: () => void }) {
  const { micOn, micBusy, needsGesture, wakeTrained } = useStore();
  if (!micOn) return <button className="hint" disabled={micBusy} onClick={() => void enableMic()}>{micBusy ? 'Démarrage du micro…' : 'Activer « Hey Jarvis »'}</button>;
  if (needsGesture) return <button className="hint">Clique une fois pour réveiller le micro</button>;
  if (!wakeTrained) return <button className="hint" onClick={onVoice}>Apprendre ma voix pour « Hey Jarvis »</button>;
  return <p className="hint">Dis « Hey Jarvis »</p>;
}

/** Sous l'orbe : ce qu'il a compris, ce qu'il fait, puis ce qu'il répond. */
function Caption({ onVoice }: { onVoice: () => void }) {
  const last = useStore((s) => s.messages.at(-1));
  const { tools, status, speaking } = useStore();
  const state = useStore(shown);
  const working = state === 'thinking' || state === 'working';
  const reply = last?.role === 'assistant' ? last.text.split(/^[ \t]*---[ \t]*$/m)[0]!.trim() : '';
  const label = activity(state, Object.values(tools), status);
  return (
    <div className="caption">
      {last?.role === 'user' && <p className="heard">{last.text}</p>}
      {reply && !(state === 'listening') && <p key={last!.id} className="reply">{reply}</p>}
      {label && <p className={`doing ${working ? 'thinking' : ''}`} data-state={state} role="status">{label}</p>}
      {speaking && <p className="hint">Échap pour l’interrompre</p>}
      {!speaking && state === 'idle' && <WakeHint onVoice={onVoice} />}
    </div>
  );
}

function OrbCanvas({ layout }: { layout: OrbLayout }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const orb = useRef<Orb>(undefined);
  const [failed, setFailed] = useState(false);
  const place = useRef(layout);
  place.current = layout;
  useEffect(() => {
    try {
      orb.current = createOrb(canvas.current!, orbInputs);
    } catch {
      setFailed(true);
      return;
    }
    const scene = orb.current;
    (window as any).__orb = scene;
    scene.setLayout(place.current);
    // Abonnement direct : aucun rendu React pour piloter la scène.
    const apply = (s: ReturnType<typeof useStore.getState>) => {
      const tools = Object.values(s.tools);
      const state = shown(s);
      // Travailler se montre par la même matière que réfléchir, en plus vif.
      scene.setState(state === 'working' ? 'thinking' : state);
      scene.setBeams(new Set(tools.map((t) => t.connector)).size);
    };
    apply(useStore.getState());
    const unsubscribe = useStore.subscribe(apply);
    return () => { unsubscribe(); scene.dispose(); };
  }, []);
  useEffect(() => orb.current?.setLayout(layout), [layout]);
  return <>
    <canvas className="scene" ref={canvas} aria-hidden="true" />
    {failed && <p className="empty">Animation indisponible sur cet appareil.</p>}
  </>;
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
      <h1>Jarvis</h1>
      <label htmlFor="code">Code d'accès</label>
      <input id="code" type="password" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
      <button className="primary">Entrer</button>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

const VIEWS: [View, IconName, string][] = [['orb', 'orb', 'Orbe'], ['chat', 'chat', 'Conversation (V)'], ['agents', 'agents', 'Agents (A)']];

export function App() {
  const [authed, setAuthed] = useState<boolean>();
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState<Sheet | undefined>(() => {
    const q = new URLSearchParams(location.search);
    return q.has('voix') ? 'voice' : q.has('connexions') ? 'connections' : q.has('initiative') ? 'initiative' : undefined;
  });
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight });
  const started = useRef(false);
  const view = useStore((s) => s.settings.view);
  const muted = useStore((s) => s.muted);
  const connected = useStore((s) => s.connected);
  const brain = useStore((s) => s.status?.brain);
  const notice = useStore((s) => s.status?.ttsNotice);
  const cells = useCells(Boolean(authed) && view === 'agents');
  const pending = useStore((s) => s.actions.some((x) => x.status === 'proposed'));
  const layout = useMemo(() => orbLayout(view, size.w, size.h, cells.length, pending), [view, size, cells.length, pending]);

  useEffect(() => {
    const resize = () => setSize({ w: innerWidth, h: innerHeight });
    addEventListener('resize', resize);
    return () => removeEventListener('resize', resize);
  }, []);
  // Le cœur de Jarvis chauffe quand il travaille ; un sous-agent chauffe tant qu'il existe.
  const busy = useStore((s) => s.serverState === 'thinking' || s.serverState === 'working' || s.speaking);
  const hot = [...(busy ? [0] : []), ...cells.flatMap((c, i) => (c.state === 'live' ? [i + 1] : []))].join();
  useEffect(() => { (window as any).__orb?.setHot(hot ? hot.split(',').map(Number) : []); }, [hot]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const s = useStore.getState();
        // La voix d'abord : Échap la coupe même si un panneau est ouvert.
        if (s.speaking) { e.stopPropagation(); interrupt(); }
        else if (sheet) return;
        else if (s.listening) cancelListening();
        else if (isBusy()) interrupt();
        else if (menu) setMenu(false);
        else if (s.settings.view !== 'orb') setSettings({ view: 'orb' });
        return;
      }
      if (sheet || e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return;
      const to = ({ v: 'chat', a: 'agents' } as const)[e.key.toLowerCase() as 'v' | 'a'];
      if (to) setSettings({ view: useStore.getState().settings.view === to ? 'orb' : to });
    };
    // En capture : passe avant les fenêtres, qui ferment aussi sur Échap.
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [menu, sheet]);

  useEffect(() => { fetch('/api/session').then((r) => r.json()).then((r) => setAuthed(r.authed)).catch(() => setAuthed(true)); }, []);
  useEffect(() => {
    if (authed && !started.current) { started.current = true; connect(); void autoMic(); }
  }, [authed]);

  if (authed === undefined) return null;
  if (!authed) return <Login onDone={() => setAuthed(true)} />;
  const alert = !connected ? 'Hors ligne, je me reconnecte' : brain && !brain.ok ? brain.detail : notice;
  return (
    <main className={`app view-${view}`} style={{ ['--below' as string]: `${layout.y + layout.diameter * 0.62}px` }}>
      <OrbCanvas layout={layout} />
      <header className="top">
        <button className="round glass" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="menu" /></button>
        {alert && <p className="alert glass">{alert}</p>}
        <nav className="switch glass" aria-label="Vue">
          {VIEWS.map(([id, icon, name]) => <button key={id} className="round" aria-label={name} title={name} aria-pressed={view === id} onClick={() => setSettings({ view: id })}><Icon name={icon} /></button>)}
          <button className="round" aria-label={muted ? 'Rétablir la voix' : 'Rendre muet'} title={muted ? 'Rétablir la voix' : 'Rendre muet'} aria-pressed={muted} onClick={toggleMute}><Icon name={muted ? 'muted' : 'sound'} /></button>
        </nav>
      </header>
      {view === 'agents' ? <AgentsView cells={cells} layout={layout} /> : view === 'chat' ? <ChatPanel /> : !pending && <Caption onVoice={() => setSheet('voice')} />}
      <div className="foot"><Cards /><Bar /></div>
      {menu && <Menu onClose={() => setMenu(false)} onSheet={(s) => { setMenu(false); setSheet(s); }} />}
      {sheet === 'voice' && <VoiceSetup onClose={() => setSheet(undefined)} onConnections={() => setSheet('connections')} />}
      {sheet === 'initiative' && <InitiativePanel onClose={() => setSheet(undefined)} />}
      {sheet === 'connections' && <ConnectionsMenu onClose={() => setSheet(undefined)} />}
    </main>
  );
}
