import { App, TAbstractFile, TFile, normalizePath } from 'obsidian';
import {
  JournalType, isJournalType, parseDay, dayFromName, dayKey, titleFromName, firstHeading,
  originalText, aixText, plain, countWords, linkName, linkNames, linkTarget, linkTargets, readableTitle,
} from './text';
import { isPinned } from './pin';
import { writtenAt, type SideEntry } from './side';
import type { ApiEntry } from './api';

export interface Media { src: string; kind: 'image' | 'video' }

export interface Entry {
  file: TFile;
  date: Date;
  day: string;
  type: JournalType | null;
  title: string;
  /** The first words of the entry; '' until the entry has been read (see JournalStore.isRead). */
  preview: string;
  /** How many words the entry has; 0 until it has been read. */
  words: number;
  /** the first words of the AI Expansion (1.13.0, ICOR-78); null: the entry has none (or is not read yet) */
  aix: string | null;
  image: string | null;
  /** the photos and videos of the entry, in the order they appear (the card shows up to five) */
  media: Media[];
  keyElement: string | null;
  people: string[];
  topics: string[];
  projects: string[];
  mood: string | null;
  format: string | null;
  /** `pinned: true`: shown in Pinned, at the top of the journal */
  pinned: boolean;
}

type Read = { mtime: number; heading: string | null; preview: string; words: number; aix: string | null };

/** One entry as the index keeps it: the Entry the views draw, and what the side and the API need beside it. */
interface Row {
  entry: Entry;
  fm: Record<string, unknown>;
  /** the entry's first level-1 heading in Obsidian's cache: its title until the file is read */
  cacheHeading: string | null;
  /** the names the entry links (Key Element, people, topics, projects), for a title made from its file name */
  names: string[];
  /** the read applied to the entry, when it is the file as it is now */
  read: Read | null;
  /** the link generation its media were resolved in */
  linkGen: number;
  /** the vault paths of the photos and videos it shows (an overwritten one gives them a new address) */
  mediaPaths: string[];
  /** made before Obsidian had the note's metadata (from its path alone): made again once it has */
  metaless: boolean;
}

/** What changed in the index: the paths of the entries added, changed or gone (empty: everything may have changed). */
export type StoreChange = readonly string[];

/** Days are YYYY-MM-DD: their order is the text's. */
const dayOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** The order localeCompare gives, without its cost per call. */
const collator = new Intl.Collator();

/** How often the index is checked against the notes in idle time, and how many notes per idle moment. */
const RECONCILE_EVERY = 4 * 60_000;
const RECONCILE_CHUNK = 2000;

/** How many files the reading in the background reads at once, between idle moments. */
const CHUNK = 48;

/** Waits for an idle moment of the main thread (or a moment, where there is no requestIdleCallback, or when asked to hurry). */
function idle(hurry: boolean): Promise<void> {
  const w = typeof window === 'undefined' ? null : (window as Partial<Window>);
  if (!hurry && typeof w?.requestIdleCallback === 'function') return new Promise((r) => { w.requestIdleCallback?.(() => r(), { timeout: 400 }); });
  if (typeof w?.setTimeout === 'function') return new Promise((r) => { w.setTimeout?.(r, 0); });
  return Promise.resolve();
}

/** Every journal entry in the vault (1.16.0, ICOR-83): an index kept from Obsidian's metadata cache and its events,
 *  built once, never by scanning the vault per draw. What only the file itself says (the first words, the word count,
 *  the AI Expansion) is read when an entry is shown, and the rest in idle moments; a file is read once until it changes.
 *
 *    list()            every entry, newest first, from metadata only (no file read)
 *    onDay(day)        one day's entries, from a Map<day, paths>
 *    days()            the days with an entry, kept as entries come and go
 *    ensure(entries)   reads the files of the entries given (each once), so their cards can be drawn
 *    readRest()        reads every entry not read yet, a few at a time in idle moments
 *    summaries()       every entry for the suite API, kept until an entry or a link changes */
export class JournalStore {
  private rows: Map<string, Row> | null = null;
  private byDay = new Map<string, Set<string>>();
  private daySet = new Set<string>();
  private sorted: Entry[] | null = null;
  private ascending: Entry[] | null = null;
  /** The generation each sorted list was made in: made again once per change, never per call. */
  private sortedGen = -1;
  private ascGen = -1;
  private reads = new Map<string, Read>();
  private inflight = new Map<string, Promise<void>>();
  private summaryCache: { gen: number; linkGen: number; titleGen: number; list: ApiEntry[] } | null = null;
  private listeners = new Set<(c: StoreChange) => void>();
  private readListeners = new Set<() => void>();
  private bg: Promise<void> | null = null;
  private hurry = false;
  private stopped = false;
  /** Moves on every change to the index (an entry added, changed or gone). */
  gen = 0;
  /** Moves when a file is created, renamed or deleted: links may point elsewhere now. */
  linkGen = 0;
  /** Moves when reading an entry changed its title (a title made from the file name takes the entry's own words). */
  private titleGen = 0;
  /** How many times the vault was scanned to build the index (the tests check it stays one). */
  scans = 0;
  /** Entries whose title changed when they were read: the daily side and the API are told (titleListeners). */
  private retitled = new Set<string>();
  private titleListeners = new Set<(paths: StoreChange) => void>();
  private reconcileTimer: number | null = null;
  private reconciling = false;
  /** How many entries the safety nets (a folder looked at again, the reconcile in idle time) had to put right. */
  repairs = 0;
  /** The link generation every row's photos were last resolved in. */
  private freshFor = -1;
  /** The journal folder and Obsidian's Templates folder the index was built for. */
  private builtFor = '';
  /** Notes whose metadata was not there when an event came (a rename before Obsidian moved its cache, a create never
   *  parsed): looked at again when Obsidian resolves them, or a moment later. */
  private recheck = new Set<string>();
  private recheckTimer: number | null = null;
  /** Built before Obsidian's layout was ready: its metadata may not all have been there yet. */
  private builtEarly = false;

  /** `typeOf`: a note's type, from its `type` property (the ICOR kit's; templates have none). */
  constructor(private app: App, private folder: () => string, private typeOf: (file: TFile) => string | null) {}

  /** Obsidian's Templates folder (core Templates plugin), or ''. */
  private templatesFolder(): string {
    const v = (this.app as unknown as { internalPlugins?: { getPluginById?: (id: string) => { instance?: { options?: { folder?: unknown } } } | null } })
      .internalPlugins?.getPluginById?.('templates')?.instance?.options?.folder;
    return typeof v === 'string' ? normalizePath(v.trim()) : '';
  }

  /** What the index depends on beyond each note: the journal folder and the Templates folder. */
  private key(): string { return `${normalizePath(this.folder())}|${this.templatesFolder()}`; }

  /** A journal entry is a note with `type: journal` (GL-1002), or any note in the journal folder but its README. */
  isEntry(file: TFile): boolean {
    if (file.extension !== 'md') return false;
    if (/(^|\/)templates\//i.test(file.path)) return false;
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    // a template is not an entry: its date is still a placeholder
    if (typeof fm?.date === 'string' && fm.date.includes('{{')) return false;
    const type = this.typeOf(file);
    if (type === 'journal') return true;
    if (type) return false;
    const root = normalizePath(this.folder());
    return file.path.startsWith(root + '/') && file.basename.toLowerCase() !== 'readme';
  }

  /* ─── the index and its events ──────────────────────────────────────────────────────────────────────────────── */

  /** Keeps the index in step with Obsidian: a note parsed (new, edited, its type or date changed), created, renamed or
   *  deleted. `register` is the plugin's registerEvent, so the listeners go when the plugin does. */
  watch(register: (ref: ReturnType<App['vault']['on']>) => void): void {
    const mc = this.app.metadataCache, v = this.app.vault;
    register(mc.on('changed', (f) => this.touch(f)));
    register(v.on('create', (f) => { this.linkGen++; this.touch(f); }));
    register(v.on('delete', (f) => { this.linkGen++; this.drop(f); }));
    register(v.on('rename', (f, old) => { this.linkGen++; this.renamed(f, old); }));
    // a photo or video overwritten in place: its address carries its time, so the entries showing it take the new one
    register(v.on('modify', (f) => this.mediaChanged(f)));
    // a note Obsidian has resolved: if the index and the note disagree (an event came before its metadata), it is fixed
    register(mc.on('resolve', (f) => this.check(f)));
    register(mc.on('resolved', () => {
      // an index built while Obsidian was still starting is built again once its metadata is all in
      if (this.rows && this.builtEarly) { this.reset(); return; }
      this.flushRecheck();
      this.settings();
    }));
    // the Templates folder (and the journal folder) can change in the settings: looked at as the layout changes
    register(this.app.workspace.on('layout-change', () => this.settings()));
    // the safety net: every few minutes, in idle moments, the index is checked against the notes and put right
    if (typeof window !== 'undefined' && typeof window.setInterval === 'function') {
      this.reconcileTimer = window.setInterval(() => { void this.reconcile(); }, RECONCILE_EVERY);
    }
  }

  /** Checks the index against the notes as Obsidian's metadata has them, a few thousand notes per idle moment, and puts
   *  right what an event missed: an entry missing or extra, one whose properties changed unseen. Silent; counts what it
   *  fixed in `repairs` (and says so in the console's debug level). Returns how many it fixed. */
  async reconcile(): Promise<number> {
    if (!this.rows || this.reconciling || this.stopped) return 0;
    this.settings();   // the folders it is checked against are the ones set now
    this.reconciling = true;
    const fixed: string[] = [];
    try {
      const files = this.app.vault.getMarkdownFiles();
      for (let i = 0; i < files.length; i += RECONCILE_CHUNK) {
        await idle(false);
        if (this.stopped || !this.rows) return 0;
        const now: string[] = [];
        for (const f of files.slice(i, i + RECONCILE_CHUNK)) {
          if (this.app.vault.getAbstractFileByPath(f.path) !== f) continue;   // gone or moved since: its event tells
          if (!this.app.metadataCache.getFileCache(f)) continue;   // not parsed yet: its 'changed' will come
          const is = this.isEntry(f), row = this.rows.get(f.path);
          if (is && !row) { this.put(f); now.push(f.path); }
          else if (!is && row) { this.remove(f.path); now.push(f.path); }
          else if (is && row && this.stale(row, f)) { this.put(f); now.push(f.path); }
        }
        // what was put right is told at once: the lists and days are never left out of step between idle moments
        if (now.length) { fixed.push(...now); this.changed(now); }
      }
      const gone = [...this.rows.keys()].filter((p) => !this.app.vault.getAbstractFileByPath(p));
      for (const p of gone) this.remove(p);
      if (gone.length) { fixed.push(...gone); this.changed(gone); }
      if (fixed.length) {
        this.repairs += fixed.length;
        console.debug(`ICOR Journal: the index was put right for ${fixed.length} entries (${this.repairs} in this session)`);
      }
      return fixed.length;
    } finally { this.reconciling = false; }
  }

  /** The journal folder or the Templates folder changed (the settings, or the schema at startup): the index is built
   *  again now and whoever draws the journal draws it again. Cheap when nothing changed. */
  settings(): void {
    if (this.rows && this.key() !== this.builtFor) this.index();
  }

  /** A note's place in the index, checked against what it is now: added or taken out when they disagree. An entry still
   *  in the index is not drawn again for this (its own 'changed' does that). */
  private check(f: TAbstractFile | null | undefined): void {
    if (!this.rows || !(f instanceof TFile) || f.extension !== 'md') return;
    // not parsed yet: it stays to be looked at again (its 'changed', a later 'resolve', or the timer)
    if (!this.app.metadataCache.getFileCache(f)) { this.later(f.path); return; }
    this.recheck.delete(f.path);
    const row = this.rows.get(f.path);
    const is = this.isEntry(f);
    if (!!row !== is) { this.touch(f); return; }
    // an entry made before its metadata was there, or whose properties changed unseen: made again from them
    if (row && this.stale(row, f)) { this.put(f); this.changed([f.path]); }
  }

  /** Whether a row no longer says what the note's metadata says (or was made without it, or for another file). */
  private stale(row: Row, f: TFile): boolean {
    if (row.metaless || row.entry.file !== f) return true;
    const fm = this.app.metadataCache.getFileCache(f)?.frontmatter ?? {};
    return row.fm !== fm && JSON.stringify(row.fm) !== JSON.stringify(fm);
  }

  private later(path: string) {
    this.recheck.add(path);
    this.arm();
  }

  /** The recheck timer: every half second while something waits, for at most a minute per wait (then the reconcile
   *  in idle time catches it). */
  private recheckTries = 0;
  private arm() {
    if (this.stopped || this.recheckTimer !== null || typeof window === 'undefined' || typeof window.setTimeout !== 'function') return;
    this.recheckTimer = window.setTimeout(() => {
      this.recheckTimer = null;
      if (this.stopped) return;
      this.flushRecheck();
      if ((this.recheck.size || this.folderChecks.size) && ++this.recheckTries < 120) this.arm(); else this.recheckTries = 0;
    }, 500);
  }

  private flushRecheck() {
    // no index (it was reset): it is built from the notes as they are at its next use, nothing to look at again
    if (!this.rows) { this.recheck.clear(); this.folderChecks.clear(); return; }
    for (const p of [...this.recheck]) {
      const f = this.app.vault.getAbstractFileByPath(p);
      if (!f) { this.recheck.delete(p); continue; }
      this.check(f);
    }
    // folders renamed: their notes, once Obsidian has moved them all (whether or not it told of each)
    for (const pair of [...this.folderChecks]) {
      this.folderChecks.delete(pair);
      const [old, dir] = pair.split('\n') as [string, string];
      // entries still at the old folder's paths, now gone: moved with it (their new paths are looked at below)
      const gone = [...(this.rows?.keys() ?? [])].filter((p) => p.startsWith(`${old}/`) && !this.app.vault.getAbstractFileByPath(p));
      for (const p of gone) this.remove(p);
      if (gone.length) { this.repairs += gone.length; this.changed(gone); }
      const folder = this.app.vault.getAbstractFileByPath(dir);
      if (folder) this.reconcileFolder(folder);
    }
  }

  /** Folders renamed or moved, to be looked at again once their notes have all moved. */
  private folderChecks = new Set<string>();

  /** A folder's notes against the index: those that are entries in, those that are not out, each at its own path. */
  private reconcileFolder(folder: TAbstractFile) {
    if (!this.rows) return;
    const prefix = `${folder.path}/`;
    const fixed: string[] = [];
    const here = new Set<string>();
    for (const file of notesIn(folder)) {
      here.add(file.path);
      const has = this.rows.has(file.path);
      if (!this.app.metadataCache.getFileCache(file)) { if (!has) this.later(file.path); continue; }
      const is = this.isEntry(file);
      if (is && !has) { this.put(file); fixed.push(file.path); }
      else if (!is && has) { this.remove(file.path); fixed.push(file.path); }
      else if (is && has && this.stale(this.rows.get(file.path) as Row, file)) { this.put(file); fixed.push(file.path); }
    }
    for (const p of [...this.rows.keys()]) if (p.startsWith(prefix) && !here.has(p) && !this.app.vault.getAbstractFileByPath(p)) { this.remove(p); fixed.push(p); }
    if (fixed.length) { this.repairs += fixed.length; this.changed(fixed); }
  }

  /** A file was overwritten: when it is a photo or video an entry shows, those entries take its new address. */
  private mediaChanged(f: TAbstractFile) {
    if (!this.rows || !(f instanceof TFile) || f.extension === 'md') return;
    if (!/^(png|jpe?g|gif|webp|avif|bmp|svg|mp4|mov|m4v|webm)$/i.test(f.extension)) return;
    const hit: string[] = [];
    for (const row of this.rows.values()) {
      if (!row.mediaPaths.includes(f.path)) continue;
      row.entry.media = this.media(row.entry.file, row);
      row.entry.image = row.entry.media.find((m) => m.kind === 'image')?.src ?? null;
      hit.push(row.entry.file.path);
    }
    if (hit.length) this.changed(hit);
  }

  /** Called with what changed, each time the index changes. Returns the way to stop listening. */
  onChange(fn: (c: StoreChange) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  /** Called with the entries whose title changed once read (a title made from the file name, or its first heading);
   *  the journal's own cards are read before they are drawn, so only the side and the API need it. */
  onTitles(fn: (paths: StoreChange) => void): () => void { this.titleListeners.add(fn); return () => this.titleListeners.delete(fn); }

  private flushTitles() {
    if (!this.retitled.size) return;
    const paths = [...this.retitled];
    this.retitled.clear();
    this.summaryCache = null;
    for (const fn of [...this.titleListeners]) { try { fn(paths); } catch (e) { console.error('ICOR Journal:', e); } }
  }

  /** Called each time some more entries have been read (their previews and word counts are in). */
  onRead(fn: () => void): () => void { this.readListeners.add(fn); return () => this.readListeners.delete(fn); }

  /** The index is built again at its next use: the journal folder or the schema changed, a folder moved. */
  reset(): void {
    const had = this.rows !== null;
    this.clear();
    if (had) this.emit([]);
  }

  private clear() {
    this.rows = null;
    this.byDay.clear();
    this.daySet.clear();
    this.sorted = null;
    this.ascending = null;
    this.summaryCache = null;
    this.gen++;
  }

  /** Stops the reading in the background (the plugin unloads). */
  stop(): void {
    this.stopped = true;
    this.listeners.clear();
    this.readListeners.clear();
    const w = typeof window === 'undefined' ? null : (window as Partial<Window>);
    if (this.recheckTimer !== null) w?.clearTimeout?.(this.recheckTimer);
    if (this.reconcileTimer !== null) w?.clearInterval?.(this.reconcileTimer);
    this.recheckTimer = null;
    this.reconcileTimer = null;
    this.titleListeners.clear();
  }

  /** A note was parsed or created: it is an entry now (added or changed), or no longer one. True when the index changed. */
  touch(f: TAbstractFile): boolean {
    if (!this.rows || !(f instanceof TFile) || f.extension !== 'md') return false;
    // created but not parsed yet: what it is shows once Obsidian has its metadata ('changed', or 'resolve' if that never
    // comes); until then the folder decides, as it always did
    if (!this.app.metadataCache.getFileCache(f)) this.later(f.path);
    const was = this.rows.has(f.path);
    if (!this.isEntry(f)) {
      if (!was) return false;
      this.remove(f.path);
      this.changed([f.path]);
      return true;
    }
    this.put(f);
    this.changed([f.path]);
    return true;
  }

  /** A file or folder was deleted. A folder takes every entry under it (Obsidian may or may not tell of each file). */
  drop(f: TAbstractFile): boolean {
    if (!(f instanceof TFile)) {
      const prefix = `${f.path}/`;
      for (const p of [...this.reads.keys()]) if (p.startsWith(prefix)) this.reads.delete(p);
      if (!this.rows) return false;
      const gone = [...this.rows.keys()].filter((p) => p.startsWith(prefix));
      for (const p of gone) this.remove(p);
      if (gone.length) this.changed(gone);
      return gone.length > 0;
    }
    this.reads.delete(f.path);
    this.recheck.delete(f.path);
    if (!this.rows || !this.rows.has(f.path)) return false;
    this.remove(f.path);
    this.changed([f.path]);
    return true;
  }

  /** A file or folder was renamed or moved: an entry may have left the journal, or a note joined it. A folder: every
   *  note under it, at its new path (whether or not Obsidian also tells of each file, and in either order). */
  renamed(f: TAbstractFile, old: string): boolean {
    if (!(f instanceof TFile)) {
      const from = `${old}/`, to = `${f.path}/`;
      for (const [p, r] of [...this.reads]) if (p.startsWith(from)) { this.reads.delete(p); this.reads.set(to + p.slice(from.length), r); }
      for (const p of [...this.recheck]) if (p.startsWith(from)) { this.recheck.delete(p); this.recheck.add(to + p.slice(from.length)); }
      if (!this.rows) return false;
      const touched: string[] = [];
      for (const [p, row] of [...this.rows]) {
        if (!p.startsWith(from)) continue;
        const moved = this.app.vault.getAbstractFileByPath(to + p.slice(from.length));
        const file = moved instanceof TFile ? moved : row.entry.file;
        // not moved yet (Obsidian told of the folder first): it stays where it is until the folder is looked at again
        if (!file.path.startsWith(to)) continue;
        this.remove(p);
        touched.push(p);
        this.move(file, row);
      }
      // notes moved in that were no entries before (a folder moved into the journal folder): the folder's own notes only
      for (const file of notesIn(f)) {
        if (this.rows.has(file.path)) continue;
        if (this.isEntry(file)) { this.put(file); touched.push(file.path); }
      }
      // Obsidian may tell of the folder before it has moved every note in it: look at the folder again in a moment
      this.folderChecks.add(`${old}\n${f.path}`);
      this.arm();
      if (touched.length) this.changed(touched);
      return touched.length > 0;
    }
    const read = this.reads.get(old);
    this.reads.delete(old);
    if (read) this.reads.set(f.path, read);   // the same file: what it says has not changed
    if (this.recheck.delete(old)) this.recheck.add(f.path);
    if (!this.rows) return false;
    const before = this.rows.get(old);
    if (before) this.remove(old);
    let is = f.extension === 'md' && this.isEntry(f);
    // renamed before Obsidian moved its metadata to the new path: it stays what it was, and is looked at again
    if (f.extension === 'md' && !this.app.metadataCache.getFileCache(f)) {
      this.later(f.path);
      if (before) { this.move(f, before); is = true; }
    } else if (is) this.put(f);
    if (!before && !is) return false;
    this.changed([old, f.path]);
    return true;
  }

  /** An entry at its new path, keeping what its metadata said (Obsidian's cache may not have moved yet). */
  private move(file: TFile, row: Row) {
    const rows = this.rows as Map<string, Row>;
    const cached = this.app.metadataCache.getFileCache(file);
    if (cached && this.isEntry(file)) { this.put(file); return; }
    if (cached) return;   // its metadata is there and says it is no entry (moved out of the journal)
    rows.set(file.path, { ...row, entry: { ...row.entry, file } });
    this.addDay(file.path, row.entry.day);
  }

  private changed(paths: string[]) {
    this.gen++;
    this.sorted = null;
    this.ascending = null;
    this.emit(paths);
  }

  private emit(c: StoreChange) { for (const fn of [...this.listeners]) { try { fn(c); } catch (e) { console.error('ICOR Journal:', e); } } }

  /** The index, built on first use: the one pass over the vault's notes. Built again when the journal folder changed
   *  (the setting, or the schema's name for it). */
  private index(): Map<string, Row> {
    const key = this.key();
    if (this.rows && key === this.builtFor) return this.rows;
    const moved = this.rows !== null;
    if (moved) this.clear();
    this.builtFor = key;
    this.builtEarly = !this.app.workspace?.layoutReady;
    this.scans++;
    this.byDay.clear();
    this.daySet.clear();
    const rows = new Map<string, Row>();
    this.rows = rows;
    for (const f of this.app.vault.getMarkdownFiles()) if (this.isEntry(f)) this.put(f);
    this.sorted = null;
    this.ascending = null;
    if (moved) this.emit([]);   // the journal is another folder now: whoever drew it draws it again
    return rows;
  }

  private put(file: TFile) {
    const rows = this.rows as Map<string, Row>;
    const before = rows.get(file.path);
    if (before) this.unday(file.path, before.entry.day);
    const row = this.rowOf(file);
    rows.set(file.path, row);
    this.addDay(file.path, row.entry.day);
  }

  private addDay(path: string, day: string) {
    let set = this.byDay.get(day);
    if (!set) { set = new Set(); this.byDay.set(day, set); this.daySet.add(day); }
    set.add(path);
  }

  private remove(path: string) {
    const rows = this.rows as Map<string, Row>;
    const row = rows.get(path);
    if (!row) return;
    rows.delete(path);
    this.unday(path, row.entry.day);
  }

  private unday(path: string, day: string) {
    const set = this.byDay.get(day);
    if (!set) return;
    set.delete(path);
    if (!set.size) { this.byDay.delete(day); this.daySet.delete(day); }
  }

  /** An entry from the metadata cache alone; what an earlier read of the same file says is put in at once. */
  private rowOf(file: TFile): Row {
    const cache = this.app.metadataCache.getFileCache(file);
    const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;
    const date = parseDay(fm.date) ?? dayFromName(file.basename) ?? new Date(file.stat.ctime);
    const people = linkNames(fm.linked_people), topics = linkNames(fm.linked_topics), projects = linkNames(fm.linked_projects);
    const keyElement = linkName(fm.key_element);
    const entry: Entry = {
      file,
      date,
      day: dayKey(date),
      type: isJournalType(fm.journal_type) ? fm.journal_type : null,
      title: '',
      preview: '',
      words: 0,
      aix: null,
      media: [],
      image: null,
      keyElement,
      people,
      topics,
      projects,
      mood: typeof fm.mood === 'string' && fm.mood.trim() ? fm.mood.trim() : null,
      format: typeof fm.format === 'string' && fm.format.trim() ? fm.format.trim() : null,
      pinned: isPinned(fm),
    };
    const row: Row = {
      entry, fm,
      cacheHeading: cache?.headings?.find((h) => h.level === 1)?.heading ?? null,
      names: [keyElement ?? '', ...people, ...topics, ...projects],
      read: null,
      linkGen: this.linkGen,
      mediaPaths: [],
      metaless: !cache,
    };
    entry.media = this.media(file, row);
    entry.image = entry.media.find((m) => m.kind === 'image')?.src ?? null;
    const r = this.reads.get(file.path);
    if (r && r.mtime === file.stat.mtime) this.apply(row, r);
    else row.entry.title = this.titleOf(row, null);
    return row;
  }

  /** The title the journal shows: the `title` property, else the first heading, else the file name made readable
   *  (with the entry's first words, once read), else the file name. */
  private titleOf(row: Row, r: Read | null): string {
    const file = row.entry.file;
    const named = titleFromName(file.basename);
    return fmTitle(row.fm) || (r ? r.heading : row.cacheHeading) || (named ? readableTitle(named, r?.preview ?? '', row.names) : file.basename);
  }

  private apply(row: Row, r: Read) {
    row.read = r;
    const e = row.entry;
    e.preview = r.preview;
    e.words = r.words;
    e.aix = r.aix;
    const title = this.titleOf(row, r);
    if (title !== e.title) { e.title = title; this.titleGen++; }
  }

  /** Every photo and video the entry embeds, as the browser can load them. */
  private media(file: TFile, row: Row): Media[] {
    const out: Media[] = [];
    row.mediaPaths = [];
    for (const e of this.app.metadataCache.getFileCache(file)?.embeds ?? []) {
      const link = e.link.split('|')[0]?.split('#')[0] ?? '';
      if (/^https?:\/\//.test(link)) {
        if (/\.(png|jpe?g|gif|webp|avif)(\?|$)/i.test(link)) out.push({ src: link, kind: 'image' });
        continue;
      }
      const target = this.app.metadataCache.getFirstLinkpathDest(link, file.path);
      if (!target) continue;
      row.mediaPaths.push(target.path);
      if (/^(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(target.extension)) out.push({ src: this.app.vault.getResourcePath(target), kind: 'image' });
      else if (/^(mp4|mov|m4v|webm)$/i.test(target.extension)) out.push({ src: this.app.vault.getResourcePath(target), kind: 'video' });
    }
    return out;
  }

  /** A row whose embeds were resolved before a file was created, renamed or deleted: resolved again. */
  private fresh(row: Row): Row {
    if (row.linkGen !== this.linkGen) {
      row.linkGen = this.linkGen;
      if (this.app.metadataCache.getFileCache(row.entry.file)?.embeds?.length) {
        row.entry.media = this.media(row.entry.file, row);
        row.entry.image = row.entry.media.find((m) => m.kind === 'image')?.src ?? null;
      }
    }
    return row;
  }

  /* ─── what the views ask ────────────────────────────────────────────────────────────────────────────────────── */

  /** Every entry, newest first (then the newest file first), from the index: no file is read. */
  list(): Entry[] {
    const rows = this.index();
    if (!this.sorted || this.sortedGen !== this.gen) {
      this.sortedGen = this.gen;
      this.ascending = null;
      this.sorted = [...rows.values()].map((r) => r.entry)
        .sort((a, b) => dayOrder(b.day, a.day) || b.file.stat.ctime - a.file.stat.ctime);
    }
    if (this.freshFor !== this.linkGen) { for (const r of rows.values()) this.fresh(r); this.freshFor = this.linkGen; }
    return this.sorted;
  }

  /** Every entry, oldest first (by day, then path): "Something from before" picks from it. */
  oldestFirst(): Entry[] {
    const list = this.list();
    if (!this.ascending || this.ascGen !== this.gen) {
      this.ascGen = this.gen;
      this.ascending = [...list].sort((a, b) => dayOrder(a.day, b.day) || collator.compare(a.file.path, b.file.path));
    }
    return this.ascending;
  }

  /** The entry of a path, when it is one. */
  get(path: string): Entry | null {
    const row = this.index().get(path);
    return row ? this.fresh(row).entry : null;
  }

  /** One day's entries (YYYY-MM-DD), in no set order. */
  onDay(day: string): Entry[] {
    const rows = this.index();
    const out: Entry[] = [];
    for (const p of this.byDay.get(day) ?? []) { const r = rows.get(p); if (r) out.push(this.fresh(r).entry); }
    return out;
  }

  /** The days with an entry. Kept current; not to be changed by the caller. */
  days(): ReadonlySet<string> { this.index(); return this.daySet; }

  /** How many entries there are. */
  size(): number { return this.index().size; }

  /** Whether the entry's preview, word count and AI Expansion are in (its file read as it is now). */
  isRead(e: Entry): boolean {
    const row = (this.rows ?? this.index()).get(e.file.path);
    if (!row) return true;   // not an entry any more: nothing to read
    // the entry as the index has it now (the one given may be an older copy, or of a file deleted and made again)
    return !!row.read && row.read.mtime === row.entry.file.stat.mtime;
  }

  /** Whether every entry has been read. */
  allRead(): boolean {
    for (const r of this.index().values()) if (!r.read || r.read.mtime !== r.entry.file.stat.mtime) return false;
    return true;
  }

  /** The words in these entries, counting what an earlier read of a changed entry said until it is read again; null
   *  while some entry has never been read. */
  wordsIn(entries: readonly Entry[]): number | null {
    let n = 0;
    for (const e of entries) {
      const r = this.rows?.get(e.file.path)?.read ?? this.reads.get(e.file.path);
      if (!r) return null;
      n += r.words;
    }
    return n;
  }

  /** Reads the files of these entries (each once, however often it is asked for), so their cards can be drawn. */
  async ensure(entries: readonly Entry[]): Promise<void> {
    const todo = entries.filter((e) => !this.isRead(e));
    if (!todo.length) return;
    await Promise.all(todo.map((e) => this.readEntry(e.file.path)));
    this.flushTitles();
  }

  /** The entries as the index has them now, for drawing (a list held since may have older copies); one that is gone stays
   *  as it was given. */
  current(entries: readonly Entry[]): Entry[] {
    const rows = this.index();
    return entries.map((e) => rows.get(e.file.path)?.entry ?? e);
  }

  /** Reads every entry not read yet, CHUNK files at a time in idle moments (`hurry`: without waiting for them, for a
   *  search). Resolves once every entry is read; one run at a time. */
  readRest(hurry = false): Promise<void> {
    if (hurry) this.hurry = true;
    if (this.bg) return this.bg;
    const run = async () => {
      for (let round = 0; round < 5; round++) {
        const todo = this.list().filter((e) => !this.isRead(e)).map((e) => e.file.path);
        if (!todo.length) return;
        for (let i = 0; i < todo.length; i += CHUNK) {
          await idle(this.hurry);
          if (this.stopped) return;
          await Promise.all(todo.slice(i, i + CHUNK).map((p) => this.readEntry(p)));
          this.flushTitles();
          for (const fn of [...this.readListeners]) { try { fn(); } catch (e) { console.error('ICOR Journal:', e); } }
        }
      }
    };
    this.bg = run().finally(() => { this.bg = null; this.hurry = false; });
    return this.bg;
  }

  /** Reads one entry's file, once: a second ask while it is being read waits for the same read. */
  private readEntry(path: string): Promise<void> {
    const have = this.inflight.get(path);
    if (have) return have;
    const p = this.read(path).finally(() => this.inflight.delete(path));
    this.inflight.set(path, p);
    return p;
  }

  private async read(path: string): Promise<void> {
    const row = this.rows?.get(path);
    if (!row) return;
    const file = row.entry.file;
    const mtime = file.stat.mtime;
    let r = this.reads.get(path);
    if (!r || r.mtime !== mtime) {
      let md = '';
      try { md = await this.app.vault.cachedRead(file); } catch { /* gone or unreadable: shown without its words */ }
      const text = plain(originalText(md));
      const ai = plain(aixText(md));
      r = { mtime, heading: firstHeading(md), preview: text.slice(0, 420), words: countWords(text), aix: ai ? ai.slice(0, 160) : null };
    }
    // the entry may have changed, gone, or been made again while its file was read: the words are kept and put in only
    // where they still belong (the same file, as it was read)
    const now = this.rows?.get(path);
    if (!now || now.entry.file !== file || now.entry.file.stat.mtime !== r.mtime) return;
    this.reads.set(path, r);
    const title = now.entry.title;
    this.apply(now, r);
    if (now.entry.title !== title) this.retitled.add(path);
  }

  /* ─── the daily page's side and the suite API ──────────────────────────────────────────────────────────────── */

  /** One day's entries as the daily page's side lists them (side.ts), from the index: no file is read. */
  sideEntries(day: string): SideEntry[] {
    const rows = this.index();
    const out: SideEntry[] = [];
    for (const p of this.byDay.get(day) ?? []) {
      const row = rows.get(p);
      if (!row) continue;
      const f = row.entry.file;
      const from = linkTarget(row.fm.from);
      out.push({
        path: f.path,
        day,
        type: row.entry.type,
        title: row.entry.title,
        at: writtenAt(row.fm.created, f.stat.ctime, day),
        from: from ? (this.app.metadataCache.getFirstLinkpathDest(from, f.path)?.path ?? null) : null,
      });
    }
    return out;
  }

  /** Every entry for the suite API, at once, from the index: no file is read. The title is the one the journal shows
   *  (its first heading, or its file name made readable, until the entry has been read). Kept until an entry changes
   *  or a file is created, renamed or deleted (links may point elsewhere then). */
  summaries(): ApiEntry[] {
    const rows = this.index();
    const c = this.summaryCache;
    if (c && c.gen === this.gen && c.linkGen === this.linkGen && c.titleGen === this.titleGen) return c.list;
    const list = [...rows.values()].map((row): ApiEntry => {
      const { entry: e, fm } = row;
      const path = e.file.path;
      const resolve = (target: string) => this.app.metadataCache.getFirstLinkpathDest(target, path)?.path ?? linkName(target) ?? target;
      const ke = linkTarget(fm.key_element);
      return {
        path,
        date: e.day,
        type: e.type,
        title: e.title,
        pinned: e.pinned,
        linkedPeople: linkTargets(fm.linked_people).map(resolve),
        linkedProjects: linkTargets(fm.linked_projects).map(resolve),
        keyElement: ke ? resolve(ke) : null,
      };
    });
    this.summaryCache = { gen: this.gen, linkGen: this.linkGen, titleGen: this.titleGen, list };
    return list;
  }
}

/** Every note in a folder and its folders. */
function notesIn(folder: TAbstractFile): TFile[] {
  const out: TFile[] = [];
  const walk = (f: TAbstractFile) => {
    if (f instanceof TFile) { if (f.extension === 'md') out.push(f); return; }
    for (const c of (f as { children?: TAbstractFile[] }).children ?? []) walk(c);
  };
  walk(folder);
  return out;
}

/** The entry's own `title` property (the journal's title field, ICOR for Life 3.0), when it has one. */
function fmTitle(fm: Record<string, unknown>): string {
  return typeof fm.title === 'string' ? fm.title.trim() : '';
}
