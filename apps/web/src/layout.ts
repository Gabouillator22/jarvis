import { orbDiameter, type OrbLayout } from './scene/orb';
import type { View } from './voice/settings';

/** Où se place l'orbe dans chaque vue. Les libellés des agents se calent sur les mêmes chiffres. */
export function orbLayout(view: View, w: number, h: number, cells: number, pending = false): OrbLayout {
  if (view === 'chat') {
    return w >= 1000
      ? { x: (w - 520) / 2, y: h * 0.45, diameter: Math.min(orbDiameter(w, h), (w - 520) * 0.62), cells: 0 }
      : // Entre le bouton du menu et les icônes de vue.
        { x: (w - 103) / 2, y: h < 550 ? 32 : Math.max(56, h * 0.1), diameter: Math.min(h * 0.14, (w - 210) * 0.75), cells: 0 };
  }
  if (view === 'agents') {
    return w >= 1000
      ? { x: w / 2, y: h * 0.45, diameter: Math.min(h * 0.5, (w - 680) / 1.4), cells }
      : { x: w / 2, y: Math.max(150, h * 0.26), diameter: Math.min(w * 0.56, Math.max(190, h * 0.27)), cells };
  }
  // Une action à valider prend la place sous l'orbe : il se fait plus petit et remonte.
  if (pending) return { x: w / 2, y: h * 0.27, diameter: orbDiameter(w, h) * 0.62, cells: 0 };
  return { x: w / 2, y: h * (h < 550 ? 0.4 : 0.42), diameter: orbDiameter(w, h), cells: 0 };
}
