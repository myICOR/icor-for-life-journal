/* Pure helpers: no Obsidian here, so the tests run them in plain Node. */

export const JOURNAL_TYPES = ['interaction', 'note', 'thought', 'milestone'] as const;
export type JournalType = (typeof JOURNAL_TYPES)[number];

/** GL-1003: what each of the ICOR four means, in the words members see. */
export const TYPE_INFO: Record<JournalType, { label: string; icon: string; hint: string }> = {
  interaction: { label: 'Interaction', icon: 'users', hint: 'A call, a meeting, a conversation worth keeping.' },
  note: { label: 'Note', icon: 'pencil-line', hint: 'Something you noticed and wrote down.' },
  thought: { label: 'Thought', icon: 'lightbulb', hint: 'A reflection, an insight, a decision worked through.' },
  milestone: { label: 'Milestone', icon: 'flag', hint: 'A first, a finish, a number reached.' },
};

export const isJournalType = (v: unknown): v is JournalType =>
  typeof v === 'string' && (JOURNAL_TYPES as readonly string[]).includes(v);

const pad = (n: number) => String(n).padStart(2, '0');
/** Local calendar day, YYYY-MM-DD. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const monthKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

/** "2026-11-20" (or a Date-ish string) as a local date; null when it is not one. */
export function parseDay(v: unknown): Date | null {
  if (v instanceof Date && !isNaN(v.getTime())) return v;
  if (typeof v !== 'string') return null;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d;
}

/** The date a file name starts with: 2026-11-20_some-slug → that day. */
export const dayFromName = (basename: string) => parseDay(basename.slice(0, 10));

/** 2026-08-27_perfect-for-my-knowledge-system → "Perfect for my knowledge system". */
export function titleFromName(basename: string): string {
  const rest = basename.replace(/^\d{4}-\d{2}-\d{2}[ _-]*/, '').replace(/[-_]+/g, ' ').trim();
  if (!rest) return '';
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Restores capitals a file name lost, from the entry's own words: "call with alex" + "Alex" → "Call with Alex".
 *  A word keeps a capital only when every time it appears in the entry it is written that way, so a word
 *  capitalised only at the start of a sentence stays lower case. */
export function recase(title: string, corpus: string): string {
  const words = title.split(' ');
  return words.map((w, i) => {
    if (!w) return w;
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const seen = [...corpus.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'giu'))].map((m) => m[0]);
    const out = seen.length && seen.every((x) => x !== x.toLowerCase()) ? (seen[0] as string) : w;
    return i === 0 ? out.charAt(0).toUpperCase() + out.slice(1) : out;
  }).join(' ');
}

/** Small words whose capital at the start of a sentence says nothing about them (English and German). */
const FUNCTION_WORDS = new Set(['the', 'a', 'an', 'and', 'or', 'but', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'from', 'by', 'as', 'is', 'it', 'my', 'your', 'our', 'this', 'that', 'what', 'why', 'how', 'when', 'der', 'die', 'das', 'und', 'oder', 'ein', 'eine', 'mit', 'im', 'am', 'zu', 'von', 'für', 'auf', 'ist', 'mein', 'meine']);

/** A file-name title as words (shared with ICOR Objects, so a card and its note agree). A word takes the capitals of a
 *  linked name ("annas" + Anna → "Anna's"), else the capitals the note's own words always give it
 *  ("alex" → "Alex"), counting a small word's capital at the start of a sentence for nothing ("The launch is on" keeps
 *  "the launch"); the first word starts upper case. */
export function readableTitle(slug: string, corpus: string, names: string[]): string {
  const nameWords = new Map<string, string>();
  for (const n of names) for (const w of n.split(/[\s-]+/)) if (/^\p{Lu}/u.test(w)) nameWords.set(w.toLowerCase(), w);
  const words = slug.replace(/[-_]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  return words.map((w, i) => {
    let out = w;
    const low = w.toLowerCase();
    if (nameWords.has(low)) out = nameWords.get(low) as string;
    else if (low.endsWith('s') && nameWords.has(low.slice(0, -1))) out = `${nameWords.get(low.slice(0, -1))}'s`;
    else {
      const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const seen = [...corpus.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'giu'))]
        .filter((m) => !(FUNCTION_WORDS.has(low) && /(^|[.!?:]\s*|\n\s*)$/.test(corpus.slice(Math.max(0, (m.index ?? 0) - 4), m.index ?? 0))))
        .map((m) => m[0]);
      if (seen.length && seen.every((x) => x !== x.toLowerCase())) out = seen[0] as string;
    }
    return i === 0 ? out.charAt(0).toUpperCase() + out.slice(1) : out;
  }).join(' ');
}

/** A title as a file slug: lower case, hyphenated, at most six words (GL-1003: 3-6 words). */
export function slugify(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6)
    .join('-');
}

/** The body without its frontmatter. */
export const stripFrontmatter = (md: string) => md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');

/** The member's own words: the "## Original Text" section (GL-1003), else the whole body. */
export function originalText(md: string): string {
  const body = stripFrontmatter(md);
  const m = body.match(/^##\s+Original Text\s*$/im);
  if (!m || m.index === undefined) return body;
  const after = body.slice(m.index + m[0].length);
  const next = after.search(/^##\s+/m);
  return next === -1 ? after : after.slice(0, next);
}

/** The first "# Heading" of the body, if the entry has one. */
export function firstHeading(md: string): string | null {
  const m = stripFrontmatter(md).match(/^#\s+(.+?)\s*#*\s*$/m);
  return m && m[1] ? m[1].trim() : null;
}

/** Markdown as one plain line of reading text. */
export function plain(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/%%[\s\S]*?%%/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/!\[\[[^\]]*\]\]/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, (_m, p: string) => p.split('/').pop()?.replace(/#.*$/, '') ?? p)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*>\s*\[![^\]]*\][+-]?\s*/gm, '')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/^\s*-\s\[[ xX]\]\s+/gm, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/(\*\*|__|\*|_|~~|==|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export const countWords = (text: string) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;

/** "[[Health]]", "[[People/Anna|Anna]]", "Health" → "Health" / "Anna". */
export function linkName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  const m = s.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
  if (!m) return s;
  return (m[2] ?? m[1]?.split('/').pop() ?? s).trim();
}

/** A frontmatter value that may be one link or a list of them, as names. */
export function linkNames(v: unknown): string[] {
  const list = Array.isArray(v) ? v : v == null ? [] : [v];
  return list.map(linkName).filter((x): x is string => !!x);
}

/** Days in a row with at least one entry, ending today (or yesterday, if today has none yet). */
export function streak(days: Set<string>, today: Date): number {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

/** The longest run of days in a row in the set. */
export function longestStreak(days: Set<string>): number {
  const sorted = [...days].sort();
  let best = 0, run = 0, prev: Date | null = null;
  for (const k of sorted) {
    const d = parseDay(k);
    if (!d) continue;
    const next: Date | null = prev ? new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() + 1) : null;
    run = next && dayKey(next) === k ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return best;
}

/** The seven days of the week that holds `d`, starting Monday or Sunday. */
export function weekOf(d: Date, mondayFirst: boolean): Date[] {
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const offset = mondayFirst ? (start.getDay() + 6) % 7 : start.getDay();
  start.setDate(start.getDate() - offset);
  return Array.from({ length: 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

/** A month as calendar rows of seven (null outside the month). */
export function monthGrid(year: number, month: number, mondayFirst: boolean): (Date | null)[][] {
  const first = new Date(year, month, 1);
  const lead = mondayFirst ? (first.getDay() + 6) % 7 : first.getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (Date | null)[] = Array.from({ length: lead }, () => null);
  for (let i = 1; i <= days; i++) cells.push(new Date(year, month, i));
  while (cells.length % 7) cells.push(null);
  const rows: (Date | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  return rows;
}

/** Prompts in the ICOR spirit: about the day, the people in it, and what moved. */
export const PROMPTS = [
  'What moved you forward today, even a little?',
  'Who did you talk to today, and what stayed with you?',
  'What did you notice today that you want to remember?',
  'Which decision is on your mind? Write down both sides.',
  'What are you grateful for right now?',
  'What did you finish this week that you can be proud of?',
  'What drained your energy today, and what gave it back?',
  'What would make tomorrow a good day?',
  'Which of your Key Elements got your attention today, and which did not?',
  'What did you learn today that changes how you see something?',
  'What is one thing you keep putting off? Why?',
  'Describe a small moment from today in detail.',
  'What did someone do for you recently that you want to thank them for?',
  'Where did you spend most of your time this week? Was it where you wanted?',
  'What is something you are looking forward to?',
  'What would you tell yourself from a year ago?',
] as const;

/** The same prompt all day; `shift` moves to the next one. */
export const promptFor = (d: Date, shift = 0) => {
  const n = Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86400000);
  return PROMPTS[(((n + shift) % PROMPTS.length) + PROMPTS.length) % PROMPTS.length] as string;
};

/** The note a new entry starts as: the vault's journal template (GL-1002) with today's values. */
export function entryMarkdown(o: { date: string; type: JournalType; keyElement?: string | null; prompt?: string | null }): string {
  const ke = o.keyElement ? `"[[${o.keyElement}]]"` : '';
  const lines = [
    '---',
    'type: journal',
    `date: ${o.date}`,
    `journal_type: ${o.type}`,
    `created: ${o.date}`,
    'format: ',
    `key_element: ${ke}`,
    'mood: ',
    'linked_people: []',
    'linked_topics: []',
    'linked_projects: []',
    'source: ',
    'tags: []',
    '---',
    // the body starts right under the properties: no empty first line (Tom, 2026-11-28)
    '## Original Text',
    '',
  ];
  if (o.prompt) lines.push(`> ${o.prompt}`, '');
  // what an AI adds is marked as an AI's by its heading (Tom, 2026-11-28: "AI Expansion")
  lines.push('', '', '## AI Expansion', '');
  return lines.join('\n');
}

/** The line the cursor starts on in a new entry: the empty line under Original Text (and the prompt). */
export const startLine = (md: string) => {
  const lines = md.split('\n');
  const i = lines.findIndex((l) => l.startsWith('## Original Text'));
  let at = i + 2;
  if (lines[at - 1] === '' && lines[at]?.startsWith('> ')) at += 2;
  return at;
};

/* ─── on this day: the same day 1, 3, 6 and 12 months ago ────────────────────────────────────────────────────────── */

export const LOOK_BACK = [1, 3, 6, 12] as const;

/** The same day `months` earlier; a day the month does not have becomes its last day (31 March, 1 month → 28/29 Feb). */
export function monthsBefore(d: Date, months: number): Date {
  const y = d.getFullYear(), m = d.getMonth() - months;
  const last = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(d.getDate(), last));
}

export interface LookBack { months: number; target: string; day: string | null; off: number }

/** For each look-back, the day it lands on and the day there is something to show: that very day, else the nearest
 *  day with an entry within `slack` days (the earlier one on a tie), else none. `off` is how far it is (+ later). */
export function lookBacks(anchor: Date, days: Set<string>, months: readonly number[] = LOOK_BACK, slack = 3): LookBack[] {
  return months.map((n) => {
    const t = monthsBefore(anchor, n), target = dayKey(t);
    if (days.has(target)) return { months: n, target, day: target, off: 0 };
    for (let i = 1; i <= slack; i++) {
      for (const s of [-i, i]) {
        const k = dayKey(new Date(t.getFullYear(), t.getMonth(), t.getDate() + s));
        if (days.has(k)) return { months: n, target, day: k, off: s };
      }
    }
    return { months: n, target, day: null, off: 0 };
  });
}

/** "1 month ago", "3 months ago", "1 year ago". */
export const agoLabel = (months: number) => (months === 12 ? '1 year ago' : months % 12 === 0 ? `${months / 12} years ago` : months === 1 ? '1 month ago' : `${months} months ago`);

/** "the day before", "2 days later". */
export const offLabel = (off: number) => (off === 0 ? '' : Math.abs(off) === 1 ? (off < 0 ? 'the day before' : 'the day after') : `${Math.abs(off)} days ${off < 0 ? 'earlier' : 'later'}`);

/* ─── photos and videos: justified rows, every one whole ──────────────────────────────────────────────────────────── */

export interface MediaRow { items: number[]; h: number }

/** Lays photos of the given shapes (width ÷ height) out in rows that fill a width of 1. A row
 *  closes once it is no taller than `target`; the last row may be up to `max` tall (a lone photo up to 0.9, so a tall
 *  one is not a sliver). `h` is the row's height in units of the width; `items` are indices. */
export function mediaRows(ratios: readonly number[], gap = 0.006, target = 0.36): MediaRow[] {
  const max = ratios.length === 1 ? 0.9 : 0.6;
  const rows: MediaRow[] = [];
  let cur: number[] = [], sum = 0;
  ratios.forEach((r, i) => {
    cur.push(i); sum += r;
    const h = (1 - gap * (cur.length - 1)) / sum;
    if (h <= target) { rows.push({ items: cur, h }); cur = []; sum = 0; }
  });
  if (cur.length) rows.push({ items: cur, h: Math.min((1 - gap * (cur.length - 1)) / sum, max) });
  return rows;
}
