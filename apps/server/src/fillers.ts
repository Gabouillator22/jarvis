/** Ce que Jarvis dit pendant qu'il cherche : une phrase vraie, tout de suite, puis de loin en loin. */
const TOPICS: [RegExp, string[]][] = [
  [/\b(calendar|agenda|schedule|meetings?|appointments?|rendez-vous|réunions?)\b/i, ['Let me look at your calendar.', 'Consulting your calendar, sir.']],
  [/\b(e-?mails?|mails?|inbox)\b/i, ['Let me go through your inbox.', 'Opening your mail, sir.']],
  [/\b(notion|drive|files?|documents?)\b/i, ['Let me find that for you.', 'Going through your files, sir.']],
  [/\b(ask|tell|check with|demande à) (edith|friday|lead ?dev|ultron)\b/i, ['Let me ask.', 'Passing that on now, sir.']],
  [/\b(github|slack|crm|tasks?|endurance|pipeline)\b/i, ['Let me pull that up.', 'Checking on that now, sir.']],
  [/\b(search|look up|look for|find|google|web|online|news|latest|weather|price|cherche|vérifie)\b/i, ['Let me search this for you.', 'Looking into it, sir.']],
  [/\b(write|draft|prepare|plan|analy[sz]e|compare|rédige|prépare)\b/i, ['Leave it with me, sir.', 'Let me put that together.']],
];
const THINKING = ['Let me think about that.', 'Give me a second, sir.', 'Good question. One moment.'];
const WAITING = ['Still on it, sir.', 'Almost there.', 'This one takes a little longer.'];
export const PHRASES = [...TOPICS.flatMap(([, p]) => p), ...THINKING, ...WAITING];

/** Sans réponse au bout de ce délai, il dit qu'il réfléchit ; puis il donne signe de vie. */
export const THINK_MS = 1200;
export const WAIT_MS = [8000, 18_000];

/** Tourne dans chaque liste pour ne pas répéter la même formule. */
export class Fillers {
  private turns = new Map<string[], number>();
  private next(list: string[]) {
    const n = this.turns.get(list) ?? 0;
    this.turns.set(list, n + 1);
    return list[n % list.length]!;
  }
  /** Demande qui oblige à consulter quelque chose : on le dit sans attendre. */
  topic(text: string) {
    const found = TOPICS.find(([re]) => re.test(text));
    return found && this.next(found[1]);
  }
  /** Un bonjour n'appelle pas « let me think ». */
  thinking(text: string) { return text.includes('?') || text.trim().split(/\s+/).length >= 4 ? this.next(THINKING) : undefined; }
  waiting() { return this.next(WAITING); }
}
