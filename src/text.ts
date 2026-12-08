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

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A day written the one way the suite writes it (INKLINERL, ICOR-63): "Fri 4 Dec", the year only when it is
 *  not this year ("Thu 4 Dec 2025"). ISO days stay in file names and properties only. */
export function dayWords(d: Date, now: Date = new Date()): string {
  const s = `${WD[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? s : `${s} ${d.getFullYear()}`;
}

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
  const words = rejoinContractions(slug.replace(/[-_]+/g, ' ').trim().split(/\s+/).filter(Boolean), corpus);
  return words.map((w, i) => {
    let out = w;
    const low = w.toLowerCase();
    const own = low.match(new RegExp(`^(.+)([${APOSTROPHES}])s$`, 'u'));
    if (nameWords.has(low)) out = nameWords.get(low) as string;
    else if (own && nameWords.has(own[1] as string)) out = `${nameWords.get(own[1] as string)}${own[2]}s`;
    else if (low.endsWith('s') && nameWords.has(low.slice(0, -1))) out = `${nameWords.get(low.slice(0, -1))}'s`;
    else {
      const capitals = (word: string, lowWord: string) => {
        const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const seen = [...corpus.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'giu'))]
          .filter((m) => !(FUNCTION_WORDS.has(lowWord) && /(^|[.!?:]\s*|\n\s*)$/.test(corpus.slice(Math.max(0, (m.index ?? 0) - 4), m.index ?? 0))))
          .map((m) => m[0]);
        return seen.length && seen.every((x) => x !== x.toLowerCase()) ? (seen[0] as string) : null;
      };
      // "sam's": as the entry writes it, else its name as the entry writes that ("Sam turns six" → "Sam's")
      const base = own ? capitals(w.slice(0, (own[1] as string).length), own[1] as string) : null;
      out = capitals(w, low) ?? (base && own ? `${base}${own[2]}s` : w);
    }
    return i === 0 ? out.charAt(0).toUpperCase() + out.slice(1) : out;
  }).join(' ');
}

/** The apostrophes a member types: straight, curly (right and left) and the modifier letter. A slug has none (GL-1003:
 *  lower case letters, digits and hyphens, as the vault's own tools make them), so "Ella's" is "ella-s"; the card puts
 *  the apostrophe back (1.4.3, R3-29: the card read "Ella s first school play"). */
const APOSTROPHES = "'\u2019\u2018\u02bc";

/** The ends of contractions a slug splits off ("ella-s", "don-t", "we-re", "i-ll", "i-ve", "she-d", "i-m"), with
 *  the words each may follow (null: any word of letters, for a possessive). So "vitamin d" or "plan b" stay as they are. */
const PRONOUNS = ['i', 'you', 'we', 'they', 'he', 'she', 'it', 'who', 'that', 'there', 'what'];
const CONTRACTION_ENDS = new Map<string, Set<string> | null>([
  ['s', null],
  ['t', new Set(['don', 'doesn', 'didn', 'can', 'won', 'isn', 'aren', 'wasn', 'weren', 'haven', 'hasn', 'hadn', 'couldn', 'wouldn', 'shouldn', 'mustn', 'ain'])],
  ['re', new Set(PRONOUNS)], ['ll', new Set(PRONOUNS)], ['ve', new Set(PRONOUNS)], ['d', new Set(PRONOUNS)], ['m', new Set(['i'])],
]);

/** Joins a contraction a slug split ("ella s" → "ella's", "don t" → "don't"), with the apostrophe the entry's own
 *  words use for it (’ or '), else the straight one. Only after a word of letters, so "plan b" or "5 m" stay. */
function rejoinContractions(words: string[], corpus: string): string[] {
  const out: string[] = [];
  for (const w of words) {
    const prev = out[out.length - 1];
    const after = CONTRACTION_ENDS.get(w.toLowerCase());
    if (prev && after !== undefined && /^\p{L}+$/u.test(prev) && (after === null || after.has(prev.toLowerCase()))) {
      const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const typed = corpus.match(new RegExp(`(?<![\\p{L}\\p{N}])${esc(prev)}([${APOSTROPHES}])${esc(w)}(?![\\p{L}\\p{N}])`, 'iu'));
      out[out.length - 1] = `${prev}${typed?.[1] ?? "'"}${w}`;
    } else out.push(w);
  }
  return out;
}

/** A title as a file slug: lower case, hyphenated, at most six words (GL-1003: 3-6 words). */
/** Words a file name never ends on: "coffee-with-alex-about" reads cut off. */
const SMALL_WORDS = new Set([...FUNCTION_WORDS, 'about', 'into', 'onto', 'over', 'after', 'before', 'than', 'so', 'then', 'if', 'via', 'per', 'vs',
  'be', 'are', 'was', 'were', 'its', 'their', 'his', 'her', 'den', 'dem', 'des', 'über', 'nach', 'vor', 'bei', 'aus', 'zum', 'zur', 'fur', 'uber']);

/** A file name from a title: whole words only (at most six, at most 60 letters; a word is never cut), never ending
 *  on a small word ("a", "with", "about"…) unless that is all there is. */
export function slugify(title: string, maxWords = 6, maxLength = 60): string {
  const words = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const out: string[] = [];
  for (const w of words) {
    if (out.length >= maxWords) break;
    const len = out.join('-').length + (out.length ? 1 : 0) + w.length;
    if (out.length && len > maxLength) break;
    out.push(w.length > maxLength ? w.slice(0, maxLength) : w);
  }
  while (out.length > 1 && SMALL_WORDS.has(out[out.length - 1] as string)) out.pop();
  return out.join('-');
}

/** The body without its frontmatter. */
export const stripFrontmatter = (md: string) => md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');

/** The member's own words: the "## Original Text" section (GL-1003), else the whole body without the AI's section
 *  (1.13.0, ICOR-78: an excerpt and a word count are the person's words only, never the AI Expansion). */
export function originalText(md: string): string {
  const body = stripFrontmatter(md);
  const m = body.match(/^##\s+Original Text\s*$/im);
  if (!m || m.index === undefined) return withoutAix(body);
  const after = body.slice(m.index + m[0].length);
  const next = after.search(/^##\s+/m);
  return next === -1 ? after : after.slice(0, next);
}

/* ─── the AI Expansion section (1.13.0, ICOR-78) ─────────────────────────────────────────────────────────────────
   Every journal entry an AI writes has `## AI Expansion` after `## Original Text` (the scaffold's standing rule). The
   section runs from its heading to the line before the next # or ## heading, or the end of the note; a `---` inside it
   stays inside it. The heading is matched as `## AI Expansion`, ignoring case and extra spaces. The theme draws it as
   one card (INKLINE's ik-aix classes); the Journal finds it and puts the classes on. */
export const AIX_HEAD = /^##[ \t]+ai[ \t]+expansion[ \t]*$/i;
export const ORIGINAL_HEAD = /^##[ \t]+original[ \t]+text[ \t]*$/i;
const ENDS_SECTION = /^#{1,2}[ \t]/;
const FENCE = /^[ \t]{0,3}(```|~~~)/;

/** Where the sections are, as 0-based line numbers. `aix`: the heading, the last line that is not blank (the heading
 *  itself when the section is empty), the line before the next # or ## heading (or the last line), and the blank lines
 *  right under the heading. `original`: the `## Original Text` heading. Frontmatter and fenced code are skipped. Pure. */
export interface AixSpan { head: number; last: number; end: number; blanks: number[] }
export function findSections(lines: readonly string[]): { aix: AixSpan | null; original: number | null } {
  let i = 0;
  if (lines[0] !== undefined && /^---[ \t]*$/.test(lines[0])) {
    for (i = 1; i < lines.length && !/^---[ \t]*$/.test(lines[i] as string); i++);
    i++;
  }
  let original: number | null = null;
  let aix: AixSpan | null = null;
  let fence = false;
  for (; i < lines.length; i++) {
    const t = lines[i] as string;
    if (FENCE.test(t)) { fence = !fence; continue; }
    if (fence) continue;
    if (aix) {
      if (ENDS_SECTION.test(t)) { aix.end = i - 1; break; }
      continue;
    }
    if (original === null && ORIGINAL_HEAD.test(t)) original = i;
    else if (AIX_HEAD.test(t)) aix = { head: i, last: i, end: lines.length - 1, blanks: [] };
  }
  if (aix) {
    for (let k = aix.end; k > aix.head; k--) if ((lines[k] as string).trim()) { aix.last = k; break; }
    for (let k = aix.head + 1; k <= aix.last && !(lines[k] as string).trim(); k++) aix.blanks.push(k);
  }
  return { aix, original };
}

/** The AI's text of an entry: the AI Expansion section without its heading ('' when it has none). Pure. */
export function aixText(md: string): string {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const { aix } = findSections(lines);
  return aix ? lines.slice(aix.head + 1, aix.end + 1).join('\n') : '';
}

/** A body without its AI Expansion section. Pure. */
function withoutAix(body: string): string {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const { aix } = findSections(lines);
  return aix ? [...lines.slice(0, aix.head), ...lines.slice(aix.end + 1)].join('\n') : body;
}

/** Where "Add to this entry" writes: the person's new line goes above `## AI Expansion`, under Original Text, so it
 *  never ends up in the AI's card. Given the note's lines, the 0-based line the words above the heading end on, and the
 *  line the heading is on; null when the entry has no AI Expansion. Pure. */
export function addLineAt(lines: readonly string[]): { after: number; head: number } | null {
  const { aix } = findSections(lines);
  if (!aix) return null;
  let after = aix.head - 1;
  while (after >= 0 && !(lines[after] as string).trim()) after--;
  return { after, head: aix.head };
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
    // a table: its rule row goes and its pipes become spaces, so the words read (1.14.0)
    .replace(/^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-*:?\s*$/gm, ' ')
    .replace(/^(\s*\|.*\|\s*)$/gm, (row: string) => row.replace(/\|/g, ' '))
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

/** The note a frontmatter link points to, as written: "[[People/Alex Smith|Alex]]" → "People/Alex Smith". */
export function linkTarget(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  const m = s.match(/^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]+)?\]\]$/);
  return (m?.[1] ?? s).trim() || null;
}

/** A frontmatter value that may be one link or a list of them, as the notes they point to. */
export function linkTargets(v: unknown): string[] {
  const list = Array.isArray(v) ? v : v == null ? [] : [v];
  return list.map(linkTarget).filter((x): x is string => !!x);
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
/** A list of links as the vault's template writes it: [] or ["[[A]]", "[[B]]"]. */
const linkList = (names: string[] | undefined) => `[${(names ?? []).map((n) => `"[[${n.replace(/"/g, '\\"')}]]"`).join(', ')}]`;

/** A one-line YAML value: plain when YAML reads it back as the same text, else double-quoted (JSON's escapes are YAML's). */
export function yamlText(v: string): string {
  const s = v.replace(/[\r\n]+/g, ' ').trim();
  if (!s) return '';
  const plain = !/^[-?:,[\]{}#&*!|>'"%@`\s]/.test(s) && !/:\s|\s#|:$/.test(s)
    && !/^(true|false|yes|no|on|off|null|~|[-+]?(\d[\d_]*(\.\d*)?|\.\d+)([eE][-+]?\d+)?|\d{4}-\d\d-\d\d.*)$/i.test(s);
  return plain ? s : JSON.stringify(s);
}

/** The journal's `title` from what the entry is about: its first line, word for word (Objects writes the same). */
export function entryTitle(text: string | null | undefined): string {
  return (typeof text === 'string' ? text.split(/\r?\n/).find((l) => l.trim()) ?? '' : '').trim();
}

/** A new entry. `title` is written only when the vault's schema gives the journal a `title` field (ICOR for Life
 *  3.0, 4 Dec 2026): undefined leaves the field out, as before.
 *  1.14.5 (6 Dec 2026: `format` leaves the journal type): `format` is never written. `fields`: the journal's
 *  fields in the vault's schema; when given, only those are written (`type` always), so a new entry never carries a
 *  field the schema does not have. Without a schema (null or left out) the usual set, without `format`. */
export function entryMarkdown(o: { date: string; type: JournalType; title?: string | null; keyElement?: string | null; prompt?: string | null; people?: string[]; topics?: string[]; projects?: string[]; fields?: readonly string[] | null }): string {
  const ke = o.keyElement ? `"[[${o.keyElement}]]"` : '';
  const props: [string, string | null][] = [
    ['title', o.title === undefined ? null : `title: ${yamlText(entryTitle(o.title))}`],
    ['date', `date: ${o.date}`],
    ['journal_type', `journal_type: ${o.type}`],
    ['created', `created: ${o.date}`],
    ['key_element', `key_element: ${ke}`],
    ['mood', 'mood: '],
    ['linked_people', `linked_people: ${linkList(o.people)}`],
    ['linked_topics', `linked_topics: ${linkList(o.topics)}`],
    ['linked_projects', `linked_projects: ${linkList(o.projects)}`],
    ['source', 'source: '],
    ['tags', 'tags: []'],
  ];
  const has = Array.isArray(o.fields) ? new Set(o.fields) : null;
  const lines = [
    '---',
    'type: journal',
    ...props.filter(([k, l]) => l !== null && (!has || has.has(k))).map(([, l]) => l as string),
    '---',
    // the body starts right under the properties: no empty first line (2026-11-28)
    '## Original Text',
    '',
  ];
  if (o.prompt) lines.push(`> ${o.prompt}`, '');
  // what an AI adds is marked as an AI's by its heading (2026-11-28: "AI Expansion")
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

/** Whether a scrolling box has more below what it shows (more than a pixel: rounding is not "more"). (The New
 *  journal entry dialog used it until 1.12.0; kept for any scroller that fades its foot.) */
export const moreBelow = (scrollTop: number, scrollHeight: number, clientHeight: number) => scrollHeight - scrollTop - clientHeight > 1;

/** A photo's words for a screen reader, from its file name (1.14.2): "app://…/10 Files/Images/Dock%20at%20dawn.png?123"
 *  → "Dock at dawn". Dashes and underscores read as spaces; a name a camera or a paste gave it, or nothing left → "Photo".
 *  Pure. */
export function photoAlt(src: string): string {
  const path = String(src || '').split(/[?#]/)[0] ?? '';
  let name = path.split('/').pop() ?? '';
  try { name = decodeURIComponent(name); } catch { /* keep it as it is */ }
  const words = name.replace(/\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  // a name a camera or a paste gave it says nothing: "Pasted image 20241203101112", "IMG 2041", "PXL 20240601…"
  if (/^(pasted image|img|pxl|dsc|dscn|dcim|photo|image|screenshot)\s*\d*[\d\s.]*$/i.test(words)) return 'Photo';
  return words || 'Photo';
}
