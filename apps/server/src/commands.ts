import type { Command } from '@jarvis/shared';

const COMMANDS: [Command, RegExp][] = [
  ['mute', /^(mute( yourself)?|be quiet|quiet|silence|stop talking|go silent|tais toi|silence radio)$/],
  ['unmute', /^(unmute( yourself)?|speak( again)?|talk( to me)?( again)?|voice on|you can (talk|speak)( now)?|parle)$/],
  ['stop', /^(stop( it)?|shut up|enough|cancel that)$/],
  ['orb', /^((go to )?(orb|orbital)( view| mode)?|show( me)?( the)? orb|full ?screen|hide( the)? chat)$/],
  ['agents', /^((go to |show( me)? )?(the |my )?agents?( view| mode)?)$/],
  ['new', /^((start |open )?(a )?new (chat|conversation)|nouvelle conversation)$/],
  ['chat', /^((go to )?chat( view| mode)?|show( me)?( the)? (chat|messages)|hud( view| mode)?)$/],
];

/** Ordre adressé à l'interface : traité tout de suite, sans passer par le cerveau. */
export function command(text: string): Command | undefined {
  const said = text.toLowerCase().replace(/[’'.,!?…-]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^((hey|ok|okay) )?(jarvis )?/, '').replace(/( please)?( jarvis)?( please)?$/, '');
  return COMMANDS.find(([, re]) => re.test(said))?.[0];
}
