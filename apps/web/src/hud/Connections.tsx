import type { Connection, ConnectorStatus } from '@jarvis/shared';
import { useEffect, useState } from 'react';

interface View { connections: Connection[]; connectors: ConnectorStatus[] }
/** Une entrée du menu peut alimenter plusieurs connecteurs. */
const CONNECTORS: Record<string, string[]> = { google: ['gmail', 'calendar', 'drive'] };

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? `Erreur ${res.status}`);
  return json as T;
}

function Row({ c, connectors, onChange }: { c: Connection; connectors: ConnectorStatus[]; onChange: (v: View) => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const broken = connectors.find((s) => (CONNECTORS[c.id] ?? [c.id]).includes(s.id) && s.state === 'error');
  const viaChatGpt = !c.connected && connectors.some((s) => (CONNECTORS[c.id] ?? [c.id]).includes(s.id) && s.state === 'ok' && s.detail === 'via ChatGPT');
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <details className="connection">
      <summary>
        <span>{c.label}</span>
        <span className={`pill ${broken ? 'warn' : c.connected || viaChatGpt ? 'ok' : ''}`}>{broken ? 'en panne' : c.connected ? 'connecté' : viaChatGpt ? 'connecté via ChatGPT' : 'non connecté'}</span>
      </summary>
      {viaChatGpt && <p className="meta">Rien à faire : Jarvis utilise la connexion de ton compte ChatGPT. Les champs ci-dessous sont facultatifs.</p>}
      <p className="meta">{c.help} {c.url && <a href={c.url} target="_blank" rel="noreferrer">Ouvrir la page des clés</a>}</p>
      {c.oauth === 'google' && <p className="meta">URI de redirection : <code>{location.origin}/api/oauth/google/callback</code></p>}
      {broken?.detail && <p className="error">{broken.detail}</p>}
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => { onChange(await api<View>(`/api/connections/${c.id}`, 'POST', { values })); setValues({}); }); }}>
        {c.fields.map((f) => (
          <label key={f.env}>
            {f.label}
            <input type={f.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false} value={values[f.env] ?? ''}
              placeholder={f.set ? 'enregistré, saisir pour remplacer' : ''} onChange={(e) => setValues({ ...values, [f.env]: e.target.value })} />
          </label>
        ))}
        <div className="row">
          <button className="primary" disabled={busy || !Object.values(values).some(Boolean)}>Enregistrer</button>
          {c.oauth === 'google' && (
            <button type="button" disabled={busy || !c.fields.every((f) => f.set)}
              onClick={() => void run(async () => { location.href = (await api<{ url: string }>('/api/oauth/google/start', 'POST', {})).url; })}>
              Se connecter avec Google
            </button>
          )}
          {c.fields.some((f) => f.set) && <button type="button" className="link" disabled={busy} onClick={() => void run(async () => onChange(await api<View>(`/api/connections/${c.id}`, 'DELETE')))}>Déconnecter</button>}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </details>
  );
}

export function ConnectionsMenu({ onClose }: { onClose: () => void }) {
  const [view, setView] = useState<View>();
  const [error, setError] = useState('');
  const [alerts, setAlerts] = useState('Notification' in window ? Notification.permission : 'denied');
  useEffect(() => { api<View>('/api/connections').then(setView).catch((e: Error) => setError(e.message)); }, []);
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Connexions" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="sheet">
        <header><h2>Connexions</h2><button autoFocus onClick={onClose}>Fermer</button></header>
        <p className="meta">Gmail, Agenda, Drive, Slack et les autres applications branchées dans <a href="https://chatgpt.com/apps" target="_blank" rel="noreferrer">ChatGPT</a> fonctionnent sans clé. Les clés saisies ici restent sur ton serveur.</p>
        {alerts === 'default' && <button onClick={() => void Notification.requestPermission().then(setAlerts)}>Activer les notifications</button>}
        {error && <p className="error">{error}</p>}
        {view?.connections.map((c) => <Row key={c.id} c={c} connectors={view.connectors} onChange={setView} />)}
      </div>
    </div>
  );
}
