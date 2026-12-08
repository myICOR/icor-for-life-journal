/* The Journal's part of the ICOR for Life suite APIs (1.2.0), for the other plugins (Focus, Planner, Canvases):
 *   app.plugins.plugins["icor-for-life-journal"].api
 *     .version                               the plugin's version, "1.2.0"
 *     .entries({from?, to?, pinned?, type?}) the journal entries, newest first
 *     .streak()                              {current, longest}: days in a row with an entry
 *     .newEntry({text?, type?, links?, prompt?, date?, open?})  a new entry, made at once (1.12.0) → Promise<path | null>
 *     .open({date?, path?})                  the journal; at one day; or one entry → Promise<boolean> (1.3.0)
 * entries and streak answer at once, from Obsidian's metadata cache (no file is read). Callers feature-detect each method; nothing
 * the Journal writes depends on them. */
import { JournalType, dayKey, isJournalType, longestStreak, parseDay, streak } from './text';
import type { EntryStart } from './create';

/** One entry, as the API gives it. Links are vault paths; a link to a note that does not exist yet stays its name. */
export interface ApiEntry {
  path: string;
  /** YYYY-MM-DD */
  date: string;
  /** interaction, note, thought or milestone; null when the entry has none */
  type: JournalType | null;
  title: string;
  pinned: boolean;
  linkedPeople: string[];
  linkedProjects: string[];
  keyElement: string | null;
}

export interface EntriesQuery {
  /** the first day, YYYY-MM-DD or a Date (inclusive) */
  from?: string | Date;
  /** the last day, YYYY-MM-DD or a Date (inclusive) */
  to?: string | Date;
  /** true: only pinned entries; false: only the others */
  pinned?: boolean;
  /** one kind, or several */
  type?: JournalType | JournalType[];
}

/** What api.open opens: one entry (`path`, a vault path), else the journal at one day (`date`, YYYY-MM-DD; null:
 *  every day), else the journal as it was. */
export interface OpenTarget {
  date?: string | null;
  path?: string;
}

export interface JournalApi {
  version: string;
  entries(query?: EntriesQuery): ApiEntry[];
  streak(): { current: number; longest: number };
  /** Makes a new entry at once (1.12.0, ICOR-77: no dialog), filled in from `text` (its title and name), `type`
   *  (Thought by default, Interaction when a person is linked), `links` (names, paths or [[links]]), `prompt` and
   *  `date`. Resolves to the new entry's path as soon as the file exists (null only when it could not be written).
   *  `open: false` opens nothing. An entry made here is the caller's: it is never trashed for being left untouched. */
  newEntry(start?: EntryStart & { open?: boolean }): Promise<string | null>;
  /** Opens the Journal: with no target its view; `date` (YYYY-MM-DD) shows that day's entries; `path` opens that entry
   *  (as its card does). Resolves to false, opening nothing, for a path that is no journal entry or a date that is no day. */
  open(target?: OpenTarget): Promise<boolean>;
}

const day = (v: unknown): string | null => {
  const d = parseDay(v);
  return d ? dayKey(d) : null;
};

/** The entries a query asks for, newest first. A bound that is no day is ignored; an unknown type matches nothing. */
export function filterEntries(all: readonly ApiEntry[], query: EntriesQuery = {}): ApiEntry[] {
  const q = query && typeof query === 'object' ? query : {};
  const from = day(q.from), to = day(q.to);
  const types = q.type == null ? null : new Set((Array.isArray(q.type) ? q.type : [q.type]).filter(isJournalType));
  return all
    .filter((e) => (from ? e.date >= from : true) && (to ? e.date <= to : true))
    .filter((e) => (typeof q.pinned === 'boolean' ? e.pinned === q.pinned : true))
    .filter((e) => (types ? !!e.type && types.has(e.type) : true))
    .sort((a, b) => b.date.localeCompare(a.date) || a.path.localeCompare(b.path));
}

/** The streak as the Journal shows it: today (or yesterday, before today's entry), and the longest ever. */
export function streakOf(entries: readonly { date: string }[], today = new Date()): { current: number; longest: number } {
  const days = new Set(entries.map((e) => e.date));
  return { current: streak(days, today), longest: longestStreak(days) };
}

/** The API object, over a source of every entry. */
export function makeApi(version: string, all: () => ApiEntry[], newEntry: (start: EntryStart, open: boolean) => Promise<string | null>, open: (target: OpenTarget) => Promise<boolean>): JournalApi {
  return {
    open: (target = {}) => {
      const t = target && typeof target === 'object' ? target : {};
      const out: OpenTarget = {};
      if (typeof t.path === 'string' && t.path.trim()) out.path = t.path.trim();
      else if (t.date === null || typeof t.date === 'string') out.date = t.date === null ? null : t.date.trim();
      return open(out);
    },
    newEntry: (start = {}) => {
      const s = start && typeof start === 'object' ? start : {};
      return newEntry({ text: s.text, type: s.type, links: s.links, prompt: s.prompt, ...(typeof s.date === 'string' ? { date: s.date } : {}) }, s.open !== false);
    },
    version,
    entries: (query?: EntriesQuery) => filterEntries(all(), query).map((e) => ({ ...e, linkedPeople: [...e.linkedPeople], linkedProjects: [...e.linkedProjects] })),
    streak: () => streakOf(all()),
  };
}
