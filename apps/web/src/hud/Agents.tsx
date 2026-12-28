import type { AgentInfo } from '@jarvis/shared';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CELL_TINTS, cellCenter, MAX_CELLS, type OrbLayout } from '../scene/orb';
import { useStore } from '../store';
import { api } from './Connections';
import { Activity, Connectors, Today } from './Panels';

export interface Cell { id: string; name: string; detail: string; state: 'ok' | 'off' | 'live' }

/** Les agents Hermes installés, puis les sous-agents que Jarvis fait travailler en ce moment. */
export function useCells(active: boolean): Cell[] {
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const tools = useStore((s) => s.tools);
  useEffect(() => {
    if (!active) return;
    const read = () => void api<{ agents: AgentInfo[] }>('/api/agents').then((r) => setAgents(r.agents)).catch(() => {});
    read();
    const timer = setInterval(read, 20_000);
    return () => clearInterval(timer);
  }, [active]);
  return [
    ...agents.map((a): Cell => (Object.values(tools).some((t) => t.connector === 'agents' && t.label === a.id)
      ? { id: a.id, name: a.name, detail: 'au travail', state: 'live' }
      : { id: a.id, name: a.name, detail: a.ok ? 'en ligne' : 'hors ligne', state: a.ok ? 'ok' : 'off' })),
    ...Object.entries(tools).filter(([, t]) => t.agent).map(([id, t]): Cell => ({ id, name: 'Sous-agent', detail: t.label ?? 'au travail', state: 'live' })),
  ].slice(0, MAX_CELLS);
}

const Screen = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section className={`screen glass ${id}`} data-screen={id}><h2>{title}</h2><div className="content">{children}</div></section>
);

export function AgentsView({ cells, layout }: { cells: Cell[]; layout: OrbLayout }) {
  const root = useRef<HTMLDivElement>(null);
  const [wires, setWires] = useState<{ id: string; d: string }[]>([]);
  const { tools, serverState, dashboard, status, actions, recent } = useStore();
  const live = Object.values(tools);
  const busy = serverState === 'thinking' || serverState === 'working';
  const r = layout.diameter / 2;

  // Les fils partent du bord réel de chaque écran, quelle que soit sa hauteur.
  useLayoutEffect(() => {
    const measure = () => setWires([...root.current!.querySelectorAll<HTMLElement>('[data-screen]')].map((el) => {
      const b = el.getBoundingClientRect();
      if (innerWidth < 1000) return { id: el.dataset.screen!, d: '' };
      const left = b.left < layout.x;
      const x = left ? b.right : b.left;
      const y = b.top + Math.min(b.height / 2, 90);
      const side = left ? -1 : 1;
      const tx = layout.x + side * r * 0.3, ty = layout.y + (y < layout.y ? -1 : 1) * r * 0.3;
      return { id: el.dataset.screen!, d: `M${x} ${y}C${x - side * 90} ${y} ${tx + side * r * 0.75} ${ty + (y < layout.y ? -1 : 1) * r * 0.5} ${tx} ${ty}` };
    }));
    measure();
    const observer = new ResizeObserver(measure);
    root.current!.querySelectorAll('[data-screen]').forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [layout.x, layout.y, r, dashboard, status, actions, recent, tools]);

  const lit: Record<string, boolean> = { apps: live.some((t) => !t.agent), work: busy, today: live.some((t) => t.connector === 'calendar') };
  const at = (k: number) => { const c = cellCenter(k, cells.length); return { x: layout.x + c.x * r, y: layout.y - c.y * r }; };
  return (
    <div className="agents" ref={root}>
      <svg className="wires" aria-hidden="true">
        {cells.map((c, i) => { const p = at(i + 1), dx = p.x - layout.x, dy = p.y - layout.y; return <line key={c.id} x1={layout.x + dx * 0.38} y1={layout.y + dy * 0.38} x2={layout.x + dx * 0.64} y2={layout.y + dy * 0.64} className={c.state === 'live' ? 'lit' : ''} />; })}
        {wires.map((w) => <path key={w.id} d={w.d} className={lit[w.id] ? 'lit' : ''} />)}
      </svg>
      <p className="node" style={{ left: layout.x, top: layout.y }}><b>Jarvis</b><span>{busy ? 'au travail' : 'à l’écoute'}</span></p>
      {cells.map((c, i) => {
        const p = at(i + 1);
        return <p key={c.id} className="node" data-state={c.state} style={{ left: p.x, top: p.y, ['--tint' as string]: CELL_TINTS[i + 1] }}><b>{c.name}</b><span>{c.detail}</span></p>;
      })}
      <div className="screens">
        <Screen id="today" title="Aujourd’hui"><Today max={4} /></Screen>
        <Screen id="apps" title="Applications"><Connectors /></Screen>
        <Screen id="work" title="Activité"><Activity max={4} /></Screen>
      </div>
    </div>
  );
}
