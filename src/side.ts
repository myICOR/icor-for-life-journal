/* The Journal's part of the daily page's side (1.8.0, ICOR-64): the pure parts, no Obsidian here, so the tests run
 * them in plain Node. Spec: "design - Daily page side section" (5 Dec 2026), section 4 "Journal" and 5 "Nothing twice".
 *
 *   journal-today   the day's entries written outside this daily note (type glyph, title, time), "+ Write an entry",
 *                   and one quiet line "On this day, 2025 · First winter with two vans".
 *
 * An entry made inside the daily note (the note links to it or embeds it, or its `from` points at the note) is in the
 * note already, and Connections lists it under "Made on this page": the side leaves it out. */
import { JournalType, TYPE_INFO, dayKey, lookBacks, parseDay } from './text';

/** One entry as the side sees it: built from the metadata cache, no file read. */
export interface SideEntry {
  path: string;
  /** Its day, YYYY-MM-DD. */
  day: string;
  type: JournalType | null;
  title: string;
  /** When it was written (ms), when that is known for its own day; null: no time to show. */
  at: number | null;
  /** The note its `from` links to, resolved to a path (ICOR Objects writes it on an object made from a line). */
  from: string | null;
}

/** Whether an entry was made inside the daily note: the note links to it or embeds it (`linkedFromNote`: the paths the
 *  note's resolved links and embeds point at), or its `from` points at the note. Pure. */
export function madeOnPage(e: SideEntry, notePath: string, linkedFromNote: ReadonlySet<string>): boolean {
  return linkedFromNote.has(e.path) || (!!e.from && e.from === notePath);
}

/** The entries the side lists for a day: that day's, written outside the note, in the order they were written (an
 *  entry without a time after those with one), then A to Z. Pure. */
export function entriesWrittenElsewhere(all: readonly SideEntry[], date: string, notePath: string, linkedFromNote: ReadonlySet<string>): SideEntry[] {
  return all
    .filter((e) => e.day === date && e.path !== notePath && !madeOnPage(e, notePath, linkedFromNote))
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.title.localeCompare(b.title) || a.path.localeCompare(b.path));
}

/** When an entry was written, for its own day: the time in `created` when it has one ("2026-12-05T08:12"), else the
 *  file's creation time when that falls on the entry's day; else null (an entry written later about that day shows no
 *  time, rather than the wrong one). Pure. */
export function writtenAt(created: unknown, ctime: number, day: string): number | null {
  if (typeof created === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}/.test(created.trim())) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})/.exec(created.trim());
    if (m) return new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!).getTime();
  }
  return dayKey(new Date(ctime)) === day ? ctime : null;
}

/** "08:12": the time on the right of a row. Pure. */
export const timeLabel = (at: number | null): string => {
  if (at === null) return '';
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** The glyph of an entry's ICOR type (the Journal's own: Interaction, Note, Thought, Milestone); the journal's book for
 *  an entry without one. Pure. */
export const typeGlyph = (type: JournalType | null): string => (type ? TYPE_INFO[type].icon : 'book-heart');

/** The words a screen reader hears after the title: "Thought, 08:12". Pure. */
export function entryDescription(e: SideEntry): string {
  const kind = e.type ? TYPE_INFO[e.type].label : 'Journal entry';
  const t = timeLabel(e.at);
  return t ? `${kind}, ${t}` : kind;
}

/** What the Journal part's head says while folded or docked: "1 entry today", "3 entries today" ("2 entries" on a day
 *  that is not today); nothing when the side lists none (the count is the rows', never said twice). Pure. */
export function summaryText(n: number, isToday: boolean): string | null {
  if (n <= 0) return null;
  return `${n} ${n === 1 ? 'entry' : 'entries'}${isToday ? ' today' : ''}`;
}

/** The years On this day looks back over: the same day 1 to 10 years before. */
export const ON_THIS_DAY_YEARS = 10;

/** On this day: the most recent earlier year with an entry on the same day (29 February: 28 February in a year without
 *  one), from the Journal's look-backs (text.ts), exactly that day. Returns its day and year, or null. Pure. */
export function onThisDay(date: string, days: ReadonlySet<string>, years = ON_THIS_DAY_YEARS): { day: string; year: number } | null {
  const anchor = parseDay(date);
  if (!anchor) return null;
  const months = Array.from({ length: years }, (_, i) => 12 * (i + 1));
  const hit = lookBacks(anchor, days as Set<string>, months, 0).find((b) => b.day);
  return hit?.day ? { day: hit.day, year: Number(hit.day.slice(0, 4)) } : null;
}

/** Of the entries on the On this day day, the one the line names: the first written, then A to Z. Pure. */
export function onThisDayEntry(all: readonly SideEntry[], day: string): SideEntry | null {
  return [...all].filter((e) => e.day === day).sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.title.localeCompare(b.title))[0] ?? null;
}

/** The quiet line: "On this day, 2025 · First winter with two vans". Pure. */
export const onThisDayText = (year: number, title: string): string => `On this day, ${year} · ${title}`;
