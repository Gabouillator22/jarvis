import type { ReactNode } from 'react';
import { useStore } from '../store';
import { History } from './History';
import { Icon } from './Icon';
import { Activity, Health, Memories, Today } from './Panels';

export type Sheet = 'voice' | 'connections' | 'initiative';

const Section = ({ title, note, open, children }: { title: string; note?: string; open?: boolean; children: ReactNode }) => (
  // `name` : ouvrir une section referme les autres.
  <details name="menu" open={open}>
    <summary><Icon name="chevron" />{title}{note && <span className="note">{note}</span>}</summary>
    <div className="content">{children}</div>
  </details>
);

/** Tout ce qui n'est pas l'orbe tient ici, une section à la fois. */
export function Menu({ onClose, onSheet }: { onClose: () => void; onSheet: (s: Sheet) => void }) {
  const running = useStore((s) => Object.keys(s.tools).length);
  const broken = useStore((s) => s.status?.connectors.filter((c) => c.state === 'error' && c.id !== 'mac').length ?? 0);
  return (
    <>
      <div className="veil" onClick={onClose} />
      <aside className="menu glass" aria-label="Menu">
        <header><h2>Jarvis</h2><button className="round" autoFocus aria-label="Fermer le menu" onClick={onClose}><Icon name="close" /></button></header>
        <div className="sections">
          <Section title="Conversations" open><History onPick={onClose} /></Section>
          <Section title="Aujourd’hui"><Today /></Section>
          <Section title="Activité" note={running ? `${running} en cours` : undefined}><Activity /></Section>
          <Section title="Ce qu’il retient"><Memories /></Section>
          <Section title="Réglages" note={broken ? `${broken} en panne` : undefined}>
            <button className="row-button" onClick={() => onSheet('voice')}>Voix et micro</button>
            <button className="row-button" onClick={() => onSheet('connections')}>Connexions{broken > 0 && <span className="note">{broken} en panne</span>}</button>
            <button className="row-button" onClick={() => onSheet('initiative')}>Initiative</button>
          </Section>
          <Section title="État"><Health /></Section>
        </div>
        <p className="keys"><kbd>V</kbd> conversation <kbd>A</kbd> agents <kbd>Échap</kbd> couper</p>
      </aside>
    </>
  );
}
