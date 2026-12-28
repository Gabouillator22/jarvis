import type { ConversationSummary } from '@jarvis/shared';
import { useEffect, useState } from 'react';
import { newChat, openChat, useStore } from '../store';
import { api } from './Connections';
import { Icon } from './Icon';

const DAY = 86_400_000;
const bucket = (iso: string) => {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / DAY);
  return days <= 0 ? 'Aujourd’hui' : days === 1 ? 'Hier' : days < 7 ? 'Cette semaine' : new Date(iso).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
};

/** Toutes les conversations passées, voix comprise. */
export function History({ onPick }: { onPick?: () => void }) {
  const [list, setList] = useState<ConversationSummary[]>();
  const [error, setError] = useState('');
  const current = useStore((s) => s.conversationId);
  const count = useStore((s) => s.messages.length);
  useEffect(() => {
    api<{ conversations: ConversationSummary[] }>('/api/conversations').then((r) => { setList(r.conversations); setError(''); }).catch((e: Error) => setError(e.message));
  }, [current, count]);
  const groups = new Map<string, ConversationSummary[]>();
  for (const c of list ?? []) groups.set(bucket(c.at), [...(groups.get(bucket(c.at)) ?? []), c]);
  return (
    <nav className="history" aria-label="Conversations">
      <button className="row-button" onClick={() => { newChat(); onPick?.(); }}><Icon name="plus" />Nouvelle conversation</button>
      {error && <p className="error">{error}</p>}
      {list?.length === 0 && <p className="meta">Tes échanges avec Jarvis apparaîtront ici.</p>}
      {[...groups].map(([name, items]) => (
        <section key={name}>
          <h3>{name}</h3>
          {items.map((c) => <button key={c.id} className="row-button" aria-current={c.id === current} title={c.title} onClick={() => { openChat(c.id); onPick?.(); }}>{c.title}</button>)}
        </section>
      ))}
    </nav>
  );
}
