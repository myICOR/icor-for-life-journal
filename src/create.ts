import { App, TFile, TFolder, normalizePath } from 'obsidian';
import { JournalType, dayKey, entryMarkdown, entryTitle, isJournalType } from './text';
import { datedName, slugify, untitledDated } from './icor-kit/fresh';

/* A new journal entry opens at once (1.12.0, ICOR-77). 5 Dec 2026: "creating new notes or journal entries and
   probably also other content should never show an upfront panel like those. it blocks quick capture start. it should
   instantly open an empty note and in the sidebar and below title the properties to fill in if needed".

   There is no New journal entry dialog any more. The command, Write about today's prompt, the Journal's + and N, the
   daily side's Write an entry and api.newEntry (ICOR Objects calls it) all make the entry at once:
   <journal folder>/YYYY/MM/YYYY-MM-DD_untitled.md (-2, -3 the same day), from the journal template, the kind Thought
   (Interaction when a person is linked), the links a caller gave, the prompt under Original Text. The title line
   (src/title-line.ts) names it later: YYYY-MM-DD_<slug>, the words kept in `title`. */

/** What a caller can fill in. */
export interface EntryStart {
  /** what it is about: the entry's title (and its name at once) */
  text?: string;
  type?: JournalType;
  prompt?: string | null;
  links?: { people?: string[] | string; topics?: string[] | string; projects?: string[] | string; keyElement?: string };
  /** The day the entry is for, YYYY-MM-DD (1.8.0); today when not given or not a day. */
  date?: string;
}

/** Who asked: the Journal itself (a command, the view's + and N, the prompt, the daily side) or another plugin through
 *  the API. Only the Journal's own plain path makes an entry it may trash untouched. */
export type EntryVia = 'own' | 'api';

/** The day a new entry is for: `date` when it is a day (YYYY-MM-DD), else today. Pure. */
export const entryDay = (date: unknown, now: Date = new Date()): string =>
  typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : dayKey(now);

/** A note's name from what a caller may hand over: "[[People/Alex|Alex]]", "People/Alex.md" or "Alex" → "Alex". */
export function noteName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  let s = v.trim().replace(/^\[\[/, '').replace(/\]\]$/, '');
  s = (s.split('|')[0] ?? '').split('#')[0] ?? '';
  s = (s.split('/').pop() ?? '').replace(/\.md$/i, '').trim();
  return s || null;
}

const names = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : v == null ? [] : [v]).map(noteName).filter((x): x is string => !!x))];

/** The links a caller gave, as names. Schema field names are taken too. */
export function startLinks(links: unknown): { people: string[]; topics: string[]; projects: string[]; keyElement: string[] } {
  const l = (links && typeof links === 'object' ? links : {}) as Record<string, unknown>;
  return {
    people: names(l.people ?? l.linked_people),
    topics: names(l.topics ?? l.linked_topics),
    projects: names(l.projects ?? l.linked_projects),
    keyElement: names(l.keyElement ?? l.key_element).slice(0, 1),
  };
}

/** The kind a new entry starts with: the caller's when it is one; Interaction when a person is linked; else Note (1.14.4,
 *  6 Dec 2026: a journal entry is a Note until you choose; it was Thought). Pure. */
export function entryKind(type: unknown, people: readonly string[] = []): JournalType {
  if (isJournalType(type)) return type;
  return people.length ? 'interaction' : 'note';
}

/** Whether a new entry goes on the per-device fresh list (trashed when left untouched): only the Journal's own plain
 *  path. Words, links or a kind from a caller mean a caller holds the entry, and an API call always does. Pure. */
export function remembersEntry(start: EntryStart | null | undefined, via: EntryVia): boolean {
  if (via !== 'own') return false;
  const s = start ?? {};
  if (typeof s.text === 'string' && s.text.trim()) return false;
  if (s.type !== undefined && s.type !== null) return false;
  const l = startLinks(s.links);
  return !(l.people.length || l.topics.length || l.projects.length || l.keyElement.length);
}

/** The new entry's name: `YYYY-MM-DD_untitled` (-2, -3) with no words, `YYYY-MM-DD_<slug>` (-2, -3) with words. Pure. */
export function newEntryName(day: string, text: string, taken: (basename: string) => boolean): string {
  if (!slugify(text)) return untitledDated(day, taken);
  const base = datedName(day, text);
  if (!taken(base)) return base;
  for (let n = 2; ; n++) if (!taken(`${base}-${n}`)) return `${base}-${n}`;
}

/** The name a title renames an entry to, `YYYY-MM-DD_<slug>` (the date never changes; a taken name counts up with -2),
 *  or null: no words to name it by, or it has that name already. `taken` is asked about names other than `self`. Pure. */
export function renameTarget(day: string, title: string, self: string, taken: (basename: string) => boolean): string | null {
  if (!slugify(title)) return null;
  const base = datedName(day, title);
  const free = (n: string) => n.toLowerCase() === self.toLowerCase() || !taken(n);
  let name = base;
  for (let n = 2; !free(name); n++) name = `${base}-${n}`;
  return name === self ? null : name;
}

/** The day of an entry, for its name: the day its name starts with, else its `date`, else today. Pure. */
export function dayOfEntry(basename: string, date: unknown, now: Date = new Date()): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(basename);
  return m ? (m[1] as string) : entryDay(typeof date === 'string' ? date.slice(0, 10) : date, now);
}

async function ensureFolder(app: App, path: string) {
  const parts = normalizePath(path).split('/');
  let at = '';
  for (const p of parts) {
    at = at ? `${at}/${p}` : p;
    const have = app.vault.getAbstractFileByPath(at);
    if (!have) await app.vault.createFolder(at);
    else if (!(have instanceof TFolder)) throw new Error(`${at} is a file, not a folder`);
  }
}

/** Writes a new entry at once and returns it with the exact text written (for the fresh list's fingerprint).
 *  `withTitle`: the vault's schema gives the journal a `title`, so it gets what the entry is about, word for word.
 *  `fields`: the journal's fields in the vault's schema (1.14.5): only those are written; null writes the usual set. */
export async function writeEntry(app: App, root: string, start: EntryStart, withTitle: boolean, now: Date = new Date(), fields: readonly string[] | null = null): Promise<{ file: TFile; text: string }> {
  const day = entryDay(start.date, now);
  const folder = normalizePath(`${root}/${day.slice(0, 4)}/${day.slice(5, 7)}`);
  await ensureFolder(app, folder);
  const title = entryTitle(start.text);
  const l = startLinks(start.links);
  const prompt = typeof start.prompt === 'string' && start.prompt.trim() ? start.prompt.trim() : null;
  const taken = (b: string) => !!app.vault.getAbstractFileByPath(normalizePath(`${folder}/${b}.md`));
  const path = normalizePath(`${folder}/${newEntryName(day, title, taken)}.md`);
  const text = entryMarkdown({ date: day, type: entryKind(start.type, l.people), title: withTitle ? title : undefined, keyElement: l.keyElement[0] ?? null, prompt, people: l.people, topics: l.topics, projects: l.projects, fields });
  const file = await app.vault.create(path, text);
  return { file, text };
}
