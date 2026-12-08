/* The Journal's parts of Context (1.9.0, ICOR-71): the pure parts, no Obsidian here, so the tests run them in plain
 * Node. Spec: "design - Agenda and Context sidebar" (5 Dec 2026), the Journal row of "Every context, per view" and
 * decision 5 (selecting opens Context).
 *
 *   journal-on-this-day   the same date in earlier years, then "Something from before" (two older entries), Show me another
 *   journal-entry         the selected entry: its people, projects, topics and other links, and its words */
import { JournalType, TYPE_INFO, dayKey, lookBacks } from './text';

export const JOURNAL_VIEW = 'icor-for-life-journal';
/** The old right-sidebar view On this day was, before it became a part. */
export const OLD_PAST_VIEW = 'icor-for-life-journal-past';

/** The two parts as the host sees them: ids, the view they serve, their order, what they replace. */
export const PARTS = {
  onThisDay: { id: 'journal-on-this-day', label: 'On this day', views: [JOURNAL_VIEW], order: 10, replaces: [OLD_PAST_VIEW] },
  entry: { id: 'journal-entry', label: 'Entry', views: [JOURNAL_VIEW], order: 20 },
} as const;

/** How many years On this day looks back over. */
export const YEARS_BACK = 10;
/** "Something from before": entries at least this many days older than the day looked back from. */
export const BEFORE_DAYS = 14;

/** One entry as the parts need it (the store's Entry has all of this). */
export interface CtxEntry {
  day: string;
  title: string;
  type: JournalType | null;
  words: number;
  file: { path: string };
}

export interface YearHit<E extends CtxEntry> { years: number; entry: E }

/** The same date in earlier years, newest year first (29 February: the 28th in a year without one); every entry of
 *  such a day, in the order given. From the entries, or (1.16.0, ICOR-83) from the days that have one and a way to
 *  get one day's entries, so a journal of thousands is not walked per draw. Pure. */
export function sameDateEarlierYears<E extends CtxEntry>(anchor: Date, entries: readonly E[], years?: number): Array<YearHit<E>>;
export function sameDateEarlierYears<E extends CtxEntry>(anchor: Date, days: ReadonlySet<string>, onDay: (day: string) => readonly E[], years?: number): Array<YearHit<E>>;
export function sameDateEarlierYears<E extends CtxEntry>(anchor: Date, src: readonly E[] | ReadonlySet<string>, a?: number | ((day: string) => readonly E[]), b?: number): Array<YearHit<E>> {
  let days: ReadonlySet<string>, onDay: (day: string) => readonly E[], years: number;
  if (typeof a === 'function') { days = src as ReadonlySet<string>; onDay = a; years = b ?? YEARS_BACK; }
  else {
    const byDay = new Map<string, E[]>();
    for (const e of src as readonly E[]) { const l = byDay.get(e.day) ?? []; l.push(e); byDay.set(e.day, l); }
    days = new Set(byDay.keys()); onDay = (d) => byDay.get(d) ?? []; years = a ?? YEARS_BACK;
  }
  const months = Array.from({ length: years }, (_, i) => 12 * (i + 1));
  const out: Array<YearHit<E>> = [];
  for (const back of lookBacks(anchor, days as Set<string>, months, 0)) {
    if (!back.day) continue;
    for (const entry of onDay(back.day)) out.push({ years: back.months / 12, entry });
  }
  return out;
}

/** "1 year ago", "3 years ago". Pure. */
export const yearsAgo = (n: number): string => (n === 1 ? '1 year ago' : `${n} years ago`);

/** A small seeded random (mulberry32), so Show me another is the same pick until it is pressed again. Pure. */
function rand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** "Something from before": `n` entries written at least BEFORE_DAYS before the anchor, none of them already shown, picked
 *  by `seed` (the same seed, the same pick), then in date order. `oldestFirst` (1.16.0): the entries are given already
 *  in oldest-first order (by day, then path), so the pool is the part of them up to the limit, not a sort. Pure. */
export function somethingFromBefore<E extends CtxEntry>(anchor: Date, entries: readonly E[], shown: ReadonlySet<string>, seed: number, n = 2, oldestFirst = false): E[] {
  const limit = dayKey(new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - BEFORE_DAYS));
  let pool: E[];
  if (oldestFirst) {
    let lo = 0, hi = entries.length;   // the first entry past the limit
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((entries[mid] as E).day <= limit) lo = mid + 1; else hi = mid; }
    pool = shown.size ? entries.slice(0, lo).filter((e) => !shown.has(e.file.path)) : entries.slice(0, lo);
  } else {
    pool = entries.filter((e) => e.day <= limit && !shown.has(e.file.path)).sort((a, b) => a.day.localeCompare(b.day) || a.file.path.localeCompare(b.file.path));
  }
  const r = rand(seed * 2654435761 + pool.length);
  const picked: E[] = [];
  const left = [...pool];
  while (picked.length < n && left.length) picked.push(left.splice(Math.floor(r() * left.length), 1)[0] as E);
  return picked.sort((a, b) => a.day.localeCompare(b.day));
}

/** The kicker on a card: "Thought · 1 year ago", "Note · 13 Nov 2026" (the type, or "Entry"). Pure. */
export const kicker = (type: JournalType | null, tail: string): string => `${type ? TYPE_INFO[type].label : 'Entry'} · ${tail}`;

/** The status line over On this day: "Fri 4 Dec, in earlier years"; following the journal's scroll, it says so. Pure. */
export const onThisDayStatus = (dayText: string, following: boolean): string => (following ? `${dayText}, the entry in view, in earlier years` : `${dayText}, in earlier years`);

/* ─── the Entry part ─────────────────────────────────────────────────────────────────────────────────────────────── */

export interface EntryFacts {
  people: string[];
  projects: string[];
  /** Topics and the Key Element: what the entry is about, beside its people and projects. */
  about: string[];
  /** Other notes the entry's text links to, not already named above (paths or names). */
  links: string[];
  words: number;
}

/** What the Entry part lists, every name once (rule 5: no fact twice): people, projects, what it is about, then the
 *  other notes its text links to, leaving out any named above (by name, the path's last part, case-insensitive). Pure. */
export function entryFacts(e: { people: string[]; projects: string[]; topics: string[]; keyElement: string | null; words: number }, linkedPaths: readonly string[]): EntryFacts {
  const seen = new Set<string>();
  const key = (s: string) => (s.split('/').pop() ?? s).replace(/\.md$/i, '').trim().toLowerCase();
  const take = (list: readonly string[]) => list.filter((s) => { const k = key(s); if (!k || seen.has(k)) return false; seen.add(k); return true; });
  const people = take(e.people);
  const projects = take(e.projects);
  const about = take([...(e.keyElement ? [e.keyElement] : []), ...e.topics]);
  const links = take(linkedPaths);
  return { people, projects, about, links, words: e.words };
}

/* ─── selection (decision 5) ─────────────────────────────────────────────────────────────────────────────────────── */

export type SelectTrigger = 'click' | 'tap' | 'enter' | 'space' | 'arrow' | 'mod-enter' | 'dblclick' | 'mod-click';
/** What a selecting gesture on an entry card does:
 *  - 'show'   select it and show it in Context, opening the sidebar (show({ open: true }))
 *  - 'follow' select it; Context follows if it is showing, never opens (show({ open: false }))
 *  - 'open'   open the entry's note (double-click, ⌘↵, ⌘-click; on a phone a tap or ↵ opens its page). Pure. */
export function selectAction(trigger: SelectTrigger, mobile: boolean): 'show' | 'follow' | 'open' {
  if (trigger === 'dblclick' || trigger === 'mod-enter' || trigger === 'mod-click') return 'open';
  if (trigger === 'arrow') return 'follow';
  return mobile ? 'open' : 'show';
}

/** The card the arrows move to in a list of `n` cards. Stops at the ends. Pure. */
export function stepCard(i: number, n: number, key: string): number {
  if (n <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  if (key === 'ArrowDown') return i < 0 ? 0 : Math.min(n - 1, i + 1);
  if (key === 'ArrowUp') return i < 0 ? 0 : Math.max(0, i - 1);
  return i;
}
