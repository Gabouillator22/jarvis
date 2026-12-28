import type { Action } from '@jarvis/shared';
import { useState } from 'react';
import { send } from '../store';

const show = (v: unknown) => (Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v : JSON.stringify(v));

const FIELDS: Record<string, string> = { to: 'À', cc: 'Copie', subject: 'Objet', body: 'Message', summary: 'Titre', title: 'Titre', start: 'Début', end: 'Fin', attendees: 'Invités', content: 'Contenu', description: 'Description', location: 'Lieu' };

/** Carte orange : le contenu exact, validé par clic. */
export function ActionCard({ action }: { action: Action }) {
  const [draft, setDraft] = useState<Record<string, string>>();
  const [sent, setSent] = useState<string>();
  const busy = sent === action.hash && action.status === 'proposed';

  const save = () => {
    const args: Record<string, unknown> = { ...action.args };
    for (const [key, value] of Object.entries(draft!)) {
      args[key] = Array.isArray(action.args[key]) ? value.split(',').map((s) => s.trim()).filter(Boolean) : value;
    }
    send({ t: 'edit', id: action.id, args });
    setDraft(undefined);
  };

  return (
    <article className="card" aria-label={`Action à valider : ${action.title}`}>
      <header><span className="tag">À valider</span><h3>{action.title}</h3></header>
      <dl>
        {Object.entries(action.args).map(([key, value]) => (
          <div key={key}>
            <dt>{FIELDS[key] ?? key}</dt>
            <dd>
              {draft && (typeof value === 'string' || Array.isArray(value))
                ? <textarea aria-label={FIELDS[key] ?? key} rows={key === 'body' ? 8 : 1} value={draft[key] ?? show(value)} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
                : show(value)}
            </dd>
          </div>
        ))}
      </dl>
      <footer>
        {draft ? (
          <>
            <button className="warm" onClick={save}>Enregistrer</button>
            <button onClick={() => setDraft(undefined)}>Annuler</button>
          </>
        ) : (
          <>
            <button className="warm" disabled={busy} onClick={() => { setSent(action.hash); send({ t: 'approve', id: action.id, hash: action.hash }); }}>Valider</button>
            <button onClick={() => setDraft({})}>Modifier</button>
            <button onClick={() => send({ t: 'reject', id: action.id })}>Refuser</button>
          </>
        )}
      </footer>
    </article>
  );
}
