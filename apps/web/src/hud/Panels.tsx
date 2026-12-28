import { send, useStore } from '../store';
import { toolName } from '../labels';

export const when = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('fr-FR', iso.length > 10 ? { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } : { weekday: 'short', day: 'numeric', month: 'short' });
};
const DONE: Record<string, string> = { done: 'fait', failed: 'échec', rejected: 'refusée', undone: 'annulée', executing: 'en cours', approved: 'en cours' };

export function Today({ max = 5 }: { max?: number }) {
  const dashboard = useStore((s) => s.dashboard);
  if (!dashboard?.next && !dashboard?.priorities.length) return <p className="meta">Rien de prévu pour l’instant.</p>;
  return (
    <>
      {dashboard.next && <p className="lead">{dashboard.next.title}<span className="meta">{when(dashboard.next.when)}, {dashboard.next.source}</span></p>}
      <ul>{dashboard.priorities.slice(0, max).map((p) => <li key={p.title}>{p.title}<span className="meta">{[p.meta, p.source].filter(Boolean).join(', ')}</span></li>)}</ul>
    </>
  );
}

export function Memories() {
  const memories = useStore((s) => s.memories);
  if (!memories.length) return <p className="meta">Dis « remember that… » et il s’en souviendra.</p>;
  return (
    <ul>{memories.slice(0, 8).map((m) => (
      <li key={m.id}>{m.content}<span className="meta">{m.source}, {m.createdAt.slice(0, 10)}<button className="link" onClick={() => send({ t: 'forget', id: m.id })}>Oublier</button></span></li>
    ))}</ul>
  );
}

/** Ce qui tourne maintenant, puis les dernières étapes et actions. */
export function Activity({ max = 8 }: { max?: number }) {
  const { actions, tools, recent, status } = useStore();
  const past = actions.filter((a) => a.status !== 'proposed').slice(0, max);
  const running = Object.entries(tools);
  if (!past.length && !running.length && !recent.length) return <p className="meta">Aucune étape depuis l’ouverture.</p>;
  return (
    <ul>
      {running.map(([id, t]) => <li key={id} className="live">{toolName(t, status)}<span className="meta">en cours</span></li>)}
      {recent.slice(0, 4).map((t) => <li key={t.id}>{toolName(t, status)}<span className="meta">{t.agent ? 'sous-agent terminé' : 'consulté'}</span></li>)}
      {past.map((a) => (
        <li key={a.id}>{a.title}<span className={`meta ${a.status === 'failed' ? 'bad-text' : ''}`}>{DONE[a.status]}{a.status === 'failed' && a.result ? ` : ${a.result}` : ''}
          {a.undoable && <button className="link" onClick={() => send({ t: 'undo', id: a.id })}>Annuler</button>}</span></li>
      ))}
    </ul>
  );
}

export function Connectors() {
  const { status, tools } = useStore();
  const busy = new Set(Object.values(tools).map((t) => t.connector));
  const list = status?.connectors.filter((c) => c.state !== 'off') ?? [];
  if (!list.length) return <p className="meta">Aucune application connectée.</p>;
  return (
    <ul className="dots">{list.map((c) => (
      <li key={c.id} data-state={busy.has(c.id) ? 'live' : c.state} title={c.detail}>{c.label}<span className="meta">{busy.has(c.id) ? 'consulté en ce moment' : c.state === 'error' ? 'en panne' : 'prêt'}</span></li>
    ))}</ul>
  );
}

export function Health() {
  const status = useStore((s) => s.status);
  if (!status) return <p className="meta">En attente du serveur.</p>;
  const { quota, cost, brain } = status;
  return (
    <dl className="health">
      <div><dt>Modèle</dt><dd className={brain.ok ? '' : 'bad-text'}>{brain.ok ? brain.model : brain.detail}</dd></div>
      {quota && <div><dt>Quota ChatGPT, 5 h</dt><dd>{quota.fiveHourPct} %</dd></div>}
      {quota && <div><dt>Quota ChatGPT, semaine</dt><dd>{quota.weekPct} %</dd></div>}
      <div><dt>API ce mois-ci</dt><dd>{cost.monthUsd.toFixed(2)} sur {cost.capUsd} $</dd></div>
      <div><dt>Voix</dt><dd>{status.tts === 'browser' ? 'secours du navigateur' : status.tts}</dd></div>
    </dl>
  );
}
