import type { Idea, Initiative } from '@jarvis/shared';
import { useEffect, useState } from 'react';
import { api } from './Connections';
import { when } from './Panels';

const DECISION = { now: 'message immédiat', hold: 'au prochain brief', drop: 'gardé pour lui' };
const KIND: Record<Idea['kind'], string> = { money: 'argent', client: 'client', deadline: 'échéance', waiting: 'on t’attend', personal: 'perso' };

function IdeaCard({ idea, busy, rate }: { idea: Idea; busy: boolean; rate: (outcome: 'yes' | 'no' | null) => void }) {
  const toggle = (o: 'yes' | 'no') => rate(idea.outcome === o ? null : o);
  return (
    <article className="idea">
      <p>{idea.fact}</p>
      <p className="next">{idea.nextStep}</p>
      <span className="meta">{[when(idea.at), KIND[idea.kind], ...idea.sources.map((s) => s.label)].join(' · ')}</span>
      <span className="meta">{DECISION[idea.decision]} : {idea.reason}</span>
      {idea.draft && <details><summary className="meta">Brouillon</summary><pre>{idea.draft}</pre></details>}
      <div className="row">
        <button disabled={busy} aria-pressed={idea.outcome === 'yes'} onClick={() => toggle('yes')}>Utile</button>
        <button disabled={busy} aria-pressed={idea.outcome === 'no'} onClick={() => toggle('no')}>Pas utile</button>
      </div>
    </article>
  );
}

export function InitiativePanel({ onClose }: { onClose: () => void }) {
  const [view, setView] = useState<Initiative>();
  const [busy, setBusy] = useState(false);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState('');
  const run = async (path: string, method: string, body?: unknown) => {
    setBusy(true);
    setError('');
    try { setView(await api<Initiative>(path, method, body)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); setLooking(false); }
  };
  useEffect(() => { void run('/api/initiative', 'GET'); }, []);
  const card = (i: Idea) => <IdeaCard key={i.id} idea={i} busy={busy} rate={(outcome) => void run(`/api/initiative/ideas/${i.id}`, 'POST', { outcome })} />;
  const said = view?.ideas.filter((i) => i.decision !== 'drop') ?? [];
  const kept = view?.ideas.filter((i) => i.decision === 'drop') ?? [];
  const last = view?.sweeps[0];
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Initiative" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="sheet">
        <header><h2>Initiative</h2><button autoFocus onClick={onClose}>Fermer</button></header>
        <p className="meta">Essai silencieux : voici ce que Jarvis t'aurait dit. Rien n'est envoyé. Tes réponses règlent ce qui méritera de t'interrompre.</p>
        <div className="row">
          <button className="primary" disabled={busy} onClick={() => { setLooking(true); void run('/api/initiative/look', 'POST', {}); }}>{looking ? 'Jarvis regarde…' : 'Regarder maintenant'}</button>
          {last && <span className="meta">Dernier passage : {when(last.at)}, {last.result}</span>}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {view && !said.length && <p className="empty">Rien qui mérite ton attention pour l'instant.</p>}
        {said.map(card)}
        {kept.length > 0 && <details><summary>Gardé pour lui ({kept.length})</summary>{kept.map(card)}</details>}
        {Boolean(view?.notes.length) && (
          <details>
            <summary>Ses notes ({view!.notes.length})</summary>
            <ul>{view!.notes.map((n) => (
              <li key={n.id}>{n.text}<span className="meta">{n.source} · jusqu'au {n.expiresAt.slice(0, 10)}</span>
                <button className="link" disabled={busy} onClick={() => void run(`/api/initiative/notes/${n.id}`, 'DELETE')}>Supprimer</button></li>
            ))}</ul>
          </details>
        )}
      </div>
    </div>
  );
}
