const PATHS = {
  menu: 'M4 8h16M4 16h10', chat: 'M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
  agents: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM5 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM19 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 19a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6.4 6.4l3.4 3.4M17.6 6.4l-3.4 3.4M12 15v4',
  orb: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM2.5 16.5C5 19 21 9.500 21.500 7.500',
  sound: 'M3 9h4l5-4v14l-5-4H3zM16 9a5 5 0 0 1 0 6M19 6a9 9 0 0 1 0 12', muted: 'M3 9h4l5-4v14l-5-4H3zM17 10l5 5M17 15l5-5',
  mic: 'M12 2a3 3 0 0 1 3 3v7a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3zM5 11v1a7 7 0 0 0 14 0v-1M12 19v3', send: 'M12 20V4M5 11l7-7 7 7',
  stop: 'M7 7h10v10H7z', close: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14', chevron: 'M9 6l6 6-6 6',
} as const;
export type IconName = keyof typeof PATHS;
export const Icon = ({ name }: { name: IconName }) => <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>;
