import { App, Editor, FuzzySuggestModal, ItemView, MarkdownView, Menu, Notice, Platform, Plugin, PluginSettingTab, Scope, Setting, TAbstractFile, TFile, WorkspaceLeaf, normalizePath, setIcon, setTooltip, Modal } from 'obsidian';
import { isPinned, setPinned } from './pin';
import { JournalStore } from './store';
import { JournalView, VIEW_TYPE } from './view';
import { EntryStart, EntryVia, remembersEntry, writeEntry } from './create';
import { TITLE_SELECTOR, TitleLines, startTitleLines } from './title-line';
import { PAST_VIEW_TYPE, PastView } from './past';
import { JournalApi, OpenTarget, makeApi } from './api';
import { FreshHandle, Kit, KitObsidian, TypeColor, contextHost, freshNotes, defaultSchema, folderIn, folderVariants, kitFor, nameSleepingTabs, searchableSettings, typeColorIn, useObsidian } from './icor-kit';
import { JournalParts, startJournalContext } from './context-parts';
import { COPY, PageSettings, controlPatch, controlValue, drawSettingsPage, searchRows } from './settings';
import { addLineAt, promptFor, startLine } from './text';
import { aixEditor, aixReading } from './aix';
import { startJournalSide } from './side-section';
import { updateGuard, type BreakingChange, type UpdateGuard } from './icor-kit';

/** The ICOR kit draws the settings page with Obsidian's classes; FuzzySuggestModal is abstract in its types, and the kit
 *  sets the three methods it needs on the instance. Scope (1.8.0): the daily side's keys, only while focus is in it.
 *  ItemView (1.9.0, kit 1.7.0): the Context tab, which the Journal hosts only when ICOR Objects is off. */
useObsidian({ Setting, Modal, setIcon, setTooltip, Menu, Platform, ItemView, Scope: Scope as unknown as KitObsidian['Scope'], FuzzySuggestModal: FuzzySuggestModal as unknown as KitObsidian['FuzzySuggestModal'] });

export interface JournalSettings {
  folder: string;
  mondayFirst: boolean;
  showPrompt: boolean;
  openIn: 'tab' | 'same';
  openOnStart: boolean;
  /** On this day looks back from today, or from the entry in view while you scroll the journal */
  pastMode: 'today' | 'follow';
}

const DEFAULTS: JournalSettings = {
  folder: '',   // the journal folder the schema names (see homeFolder); never saved unless the member chose one
  mondayFirst: true,
  showPrompt: true,
  openIn: 'tab',
  openOnStart: false,
  pastMode: 'follow',
};

/** The journal type, as the schema names it. */
const JOURNAL = 'journal';

/** The journal folder of ICOR for Life 3.0 under every name it has had (the ICOR kit's: 02 Journal, 03 Journal). */
const journalFolders = (): string[] => folderVariants(folderIn(defaultSchema(), JOURNAL) ?? '');

/** The defaults the Journal has had: 2.x and early 3.0 (Inner World), then 3.0's own folders (from the kit).
 *  Saving any setting saved the default too, so many members hold one without ever having chosen it. It stays while
 *  the vault still has that folder; once the vault has moved, it follows. Any other folder is the member's own and is
 *  never moved. */
const OLD_DEFAULT_FOLDERS: readonly string[] = ['04 Inner World/Journal', '02 Inner World/Journal', ...journalFolders()];
const topFolder = (path: string) => path.split('/')[0] ?? path;

/** Where the journal lives by default: the schema's journal folder, under the name the vault has it (the ICOR kit);
 *  a vault with none of its names yet: the name the older scaffold makes, so nothing moves under it. */
async function homeFolder(kit: Kit, exists: (path: string) => Promise<boolean>): Promise<string> {
  const names = folderVariants(kit.folderOf(JOURNAL) ?? '').filter(Boolean);
  for (const f of names) if (await exists(f)) return f;
  return kit.source() === 'built in' ? (journalFolders()[1] ?? names[0] ?? '') : (names[0] ?? '');
}

/** The journal's colour, from the vault's schema through the kit; Input's blue when the schema does not know it. */
function journalColor(kit: Kit | null): TypeColor {
  return kit?.typeColor(JOURNAL) ?? (typeColorIn(defaultSchema(), JOURNAL) as TypeColor);
}

/** The journal folder to use for a saved one, and whether to save the change. `exists` asks the vault (by path, so it
 *  works before Obsidian has listed the files). */
async function followFolders(saved: string, home: string, exists: (path: string) => Promise<boolean>): Promise<{ folder: string; save: boolean }> {
  if (!saved) return { folder: home, save: false };
  if (saved === home || !OLD_DEFAULT_FOLDERS.includes(saved) || await exists(topFolder(saved))) return { folder: saved, save: false };
  // Saved only once the vault has the new folder; until then the old default is read again on the next start.
  return { folder: home, save: await exists(topFolder(home)) };
}

/** Breaking changes, oldest first (ICOR kit 1.12.0, the update guard): each says what changes in plain words, names the
 *  files its migration touches (only those are backed up) and migrates only after the person's Continue. Empty: no
 *  release has broken anything yet. */
export const BREAKING_CHANGES: BreakingChange[] = [];

export default class JournalPlugin extends Plugin {
  /** the update guard (kit 1.12.0): while it is `waiting`, keep the old behaviour and never write the new format */
  guard!: UpdateGuard;
  options: JournalSettings = { ...DEFAULTS };
  store!: JournalStore;
  /** The day of the entry in view in the journal, for On this day (null: none, look back from today) */
  focusDay: string | null = null;
  /** The default journal folder: the schema's, or the one the vault has */
  home = '';
  /** How the Journal reads the vault's structure: the ICOR kit (src/icor-kit, copied from ICOR Objects) */
  kit!: Kit;
  /** The journal type's colour from the schema (Input's blue by default): its palette key, hex and text shade */
  color: TypeColor = journalColor(null);
  /** The suite API (1.2.0): app.plugins.plugins["icor-for-life-journal"].api */
  api!: JournalApi;
  /** The Journal's parts of the right sidebar's Context tab (1.9.0): On this day and Entry */
  parts: JournalParts | null = null;
  /** New entries made at once on this device (kit 1.9.0, ICOR-77): trashed when left untouched */
  fresh!: FreshHandle;
  /** The title line of every journal entry, and the Kind row of a fresh one (1.12.0) */
  titles!: TitleLines;
  /** The pin in each journal entry's own header, by view */
  private headerPins = new Map<MarkdownView, HTMLElement>();

  override async onload() {
    // 1.15.0: the update guard (kit 1.12.0), first: a breaking update tells what changes, backs up and waits for an OK
    // before it touches a note.
    this.guard = updateGuard(this, { changes: BREAKING_CHANGES, views: [VIEW_TYPE, PAST_VIEW_TYPE] });
    await this.guard.check();
    this.api = makeApi(this.manifest.version, () => this.store.summaries(), (start, open) => this.openNewEntry(start, open, 'api'), (t) => this.openFor(t));
    const data = ((await this.loadData()) as Partial<JournalSettings> | null) ?? {};
    this.kit = kitFor(this.app, this);
    await this.kit.load();
    this.color = journalColor(this.kit);
    const exists = (p: string) => this.app.vault.adapter.exists(p);
    this.home = await homeFolder(this.kit, exists);
    this.options = { ...DEFAULTS, ...data };
    const moved = await followFolders(typeof data.folder === 'string' ? data.folder.trim() : '', this.home, exists);
    this.options.folder = moved.folder;
    if (moved.save) await this.saveData(this.toSave());
    this.store = new JournalStore(this.app, () => this.options.folder, (f) => this.kit.typeOf(f));
    this.registerView(VIEW_TYPE, (leaf) => new JournalView(leaf, this));
    // the old On this day tab stays registered (a saved one never says "plugin no longer active"); Context closes it in
    // the right sidebar once On this day is a part there (1.9.0)
    this.registerView(PAST_VIEW_TYPE, (leaf) => new PastView(leaf, this));
    // 1.9.0 (ICOR-71): the right sidebar's Context tab. ICOR Objects hosts it; the Journal only when Objects is off
    contextHost(this);
    this.parts = startJournalContext(this);
    // 1.12.0 (ICOR-77): a new entry opens at once; one left untouched goes to the trash (per device, kit 1.9.0)
    this.fresh = freshNotes(this, { owner: this.manifest.id, onTrashed: () => this.refreshViews() });
    this.titles = startTitleLines(this);

    this.addRibbonIcon('book-heart', 'Open the journal', () => { void this.open(); });
    this.addCommand({ id: 'open', name: 'Open the journal', callback: () => { void this.open(); } });
    this.addCommand({ id: 'new-entry', name: 'New journal entry', callback: () => this.newEntry(null) });
    this.addCommand({ id: 'on-this-day', name: 'Look back: on this day in earlier years', callback: () => { void this.showPast(); } });
    this.addCommand({
      id: 'toggle-pin',
      name: 'Pin or unpin this entry',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || !this.store.isEntry(file)) return false;
        if (!checking) void this.togglePin(file);
        return true;
      },
    });
    // Pin / Unpin wherever a journal entry has a menu: its card here, the file explorer, a note's own ⋯ menu
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || !this.store.isEntry(file)) return;
      const on = !this.pinned(file);
      menu.addItem((i) => i.setSection('action').setTitle(on ? 'Pin to the top of the journal' : 'Unpin from the journal')
        .setIcon(on ? 'pin' : 'pin-off').onClick(() => { void this.togglePin(file, on); }));
    }));
    // 1.13.0 (ICOR-78): the AI Expansion card. Live Preview and reading view of a journal entry; the theme draws it
    const isEntryPath = (path: string) => { const f = this.app.vault.getAbstractFileByPath(path); return f instanceof TFile && this.store.isEntry(f); };
    this.registerEditorExtension(aixEditor(isEntryPath));
    // 1.14.0: a reading view drawn before the Journal loaded (a reload) is drawn again once, so its blocks say where
    // in the note they come from (a long note's card no longer needs its heading drawn)
    this.registerMarkdownPostProcessor(aixReading(isEntryPath, (fn) => this.register(fn), (sizer) => {
      for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
        const v = leaf.view;
        if (v instanceof MarkdownView && v.previewMode.containerEl.contains(sizer)) { v.previewMode.rerender(true); return; }
      }
    }));
    // the person's new line goes above ## AI Expansion, under Original Text, so it never ends up in the AI's card
    this.addCommand({
      id: 'add-to-entry',
      name: 'Add to this entry',
      editorCheckCallback: (checking, editor, ctx) => {
        const file = ctx.file;
        if (!file || !this.store.isEntry(file)) return false;
        if (!checking) addToEntry(editor);
        return true;
      },
    });
    this.addCommand({ id: 'write-prompt', name: "Write about today's prompt", callback: () => this.newEntry(this.currentPrompt()) });
    this.addSettingTab(new JournalSettingTab(this.app, this));

    // the pin in each journal entry's own header, beside its ⋯ (mouse first)
    const pins = () => this.syncHeaderPins();
    this.registerEvent(this.app.workspace.on('file-open', pins));
    this.registerEvent(this.app.workspace.on('layout-change', pins));
    this.registerEvent(this.app.workspace.on('active-leaf-change', pins));
    // a new colour in the schema shows at once (the kit reads the schema again the moment it changes)
    this.register(this.kit.onChange(() => { this.reloadColor(); this.store.settings(); }));

    // keep the open journal in step with the files, whoever changes them. 1.16.0 (ICOR-83): the store keeps its index of
    // entries from Obsidian's events and says when an entry was added, changed or went; the views draw again only then
    // (a save of any other note no longer reloads the journal), and once links settle after a file was created, renamed
    // or deleted (a photo an entry embeds may have arrived)
    this.store.watch((ref) => this.registerEvent(ref));
    this.register(this.store.onChange(() => this.refreshViews()));
    this.register(() => this.store.stop());
    const headerPins = (f: TAbstractFile) => { if (f instanceof TFile && f.extension === 'md') this.syncHeaderPins(); };
    this.registerEvent(this.app.metadataCache.on('changed', (f) => headerPins(f)));
    this.registerEvent(this.app.vault.on('delete', (f) => headerPins(f)));
    this.registerEvent(this.app.vault.on('rename', (f) => headerPins(f)));
    let linksSeen = this.store.linkGen;
    this.registerEvent(this.app.metadataCache.on('resolved', () => {
      if (this.store.linkGen === linksSeen) return;
      linksSeen = this.store.linkGen;
      this.refreshViews();
    }));

    // 1.8.1: a Journal tab still asleep after a reload or an update says its name, not "icor-for-life-journal"
    this.app.workspace.onLayoutReady(() => nameSleepingTabs(this.app, { [VIEW_TYPE]: { title: 'Journal', icon: 'book-heart' }, [PAST_VIEW_TYPE]: { title: 'On this day', icon: 'history' } }));
    this.app.workspace.onLayoutReady(() => {
      // the vault's folders are all listed now: the default follows the name the vault has its journal under
      void homeFolder(this.kit, exists).then((home) => {
        if (home && home !== this.home && this.options.folder === this.home) { this.home = home; this.options.folder = home; this.store.settings(); }
      });
      this.syncHeaderPins();
      this.titles.sync();
      // 1.8.0: the Journal's part of the daily page's side (the day's entries written elsewhere, Write an entry, On this day)
      startJournalSide(this);
      if (this.options.openOnStart && !this.app.workspace.getLeavesOfType(VIEW_TYPE).length) void this.open();
    });
  }

  override onunload() {
    for (const el of this.headerPins.values()) el.remove();
    this.headerPins.clear();
  }

  private reloadColor() {
    this.color = journalColor(this.kit);
    for (const leaf of [...this.app.workspace.getLeavesOfType(VIEW_TYPE), ...this.app.workspace.getLeavesOfType(PAST_VIEW_TYPE)]) {
      if (leaf.view instanceof JournalView || leaf.view instanceof PastView) this.paint(leaf.view.contentEl);
    }
  }

  /** The journal's colour as light on a view: the type's hex, and its readable text shade from INKLINE. */
  paint(el: HTMLElement) {
    el.setCssProps({ '--icj-type': this.color.hex, '--icj-type-text': this.color.textVar });
  }

  /** The prompt the open journal shows (its Another moves it on), else today's. */
  currentPrompt(): string {
    const v = this.app.workspace.getLeavesOfType(VIEW_TYPE).map((l) => l.view).find((x): x is JournalView => x instanceof JournalView);
    return v ? v.prompt() : promptFor(new Date());
  }

  /** A pin button in the header of every open journal entry, showing whether it is pinned; gone from other notes. */
  syncHeaderPins() {
    if (!this.store) return;
    const seen = new Set<MarkdownView>();
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      const file = view.file;
      if (!file || !this.store.isEntry(file)) continue;
      seen.add(view);
      const on = this.pinned(file);
      const label = on ? 'Unpin from the journal' : 'Pin to the top of the journal';
      // one pin, as on the cards: lit while the entry is pinned; its label says what a click does
      let el = this.headerPins.get(view);
      if (!el || !el.isConnected) {
        el?.remove();
        el = view.addAction('pin', label, () => { if (view.file) void this.togglePin(view.file); });
        el.addClass('icj-header-pin');
        this.paint(el);
        this.headerPins.set(view, el);
      }
      el.toggleClass('is-on', on);
      el.setAttr('aria-label', label);
      el.setAttr('aria-pressed', String(on));
    }
    for (const [view, el] of this.headerPins) if (!seen.has(view)) { el.remove(); this.headerPins.delete(view); }
  }

  private refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof JournalView) leaf.view.refresh();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(PAST_VIEW_TYPE)) {
      if (leaf.view instanceof PastView) leaf.view.refresh();
    }
    this.parts?.onThisDay.refresh();
    this.parts?.entry.refresh();
  }

  private pastViews(): PastView[] {
    return this.app.workspace.getLeavesOfType(PAST_VIEW_TYPE).map((l) => l.view).filter((v): v is PastView => v instanceof PastView);
  }

  /** The journal reports the entry in view as you scroll; On this day follows it. */
  setFocusDay(day: string | null) {
    if (day === this.focusDay) return;
    this.focusDay = day;
    if (this.options.pastMode !== 'follow') return;
    for (const v of this.pastViews()) v.render();
    this.parts?.onThisDay.refresh();
  }

  async setPastMode(mode: 'today' | 'follow') {
    this.options.pastMode = mode;
    for (const v of this.pastViews()) v.render();   // the press shows at once; the setting is saved after
    this.parts?.onThisDay.refresh();
    await this.saveData(this.toSave());   // 1.5.0: without the default folder, so it keeps following the schema
  }

  /** On this day (1.9.0): the journal in front, and On this day in the right sidebar's Context tab. */
  async showPast() {
    await this.open();
    this.parts?.onThisDay.show({ open: true, noPage: true, title: 'On this day' });
  }

  /** Opens the journal (one view, made once); with `day` (YYYY-MM-DD) it shows that day's entries, with `null` every day. */
  async open(day?: string | null) {
    const have = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    // a journal waiting in a background tab loads first, with the day it was saved with, so the day asked for wins
    if (have?.isDeferred) await have.loadIfDeferred();
    const leaf = have ?? this.app.workspace.getLeaf('tab');
    if (!have) await leaf.setViewState({ type: VIEW_TYPE, active: true, ...(day !== undefined ? { state: { day } } : {}) });
    else if (day !== undefined) await leaf.setViewState({ type: VIEW_TYPE, active: true, state: { day } });
    await this.app.workspace.revealLeaf(leaf);
  }

  /** api.open (1.3.0): the journal; at a day (`date`, YYYY-MM-DD); or one entry (`path`), opened as its card opens it.
   *  Resolves to whether it opened: false for a path that is no journal entry, or a date that is no day. */
  async openFor(target: OpenTarget): Promise<boolean> {
    if (target.path !== undefined) {
      const file = this.app.vault.getAbstractFileByPath(normalizePath(target.path));
      if (!(file instanceof TFile) || !this.store.isEntry(file)) return false;
      await this.app.workspace.getLeaf(this.options.openIn === 'tab' && !Platform.isPhone ? 'tab' : false).openFile(file);
      return true;
    }
    if (target.date !== undefined) {
      if (target.date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(target.date)) return false;
      await this.open(target.date);
      return true;
    }
    await this.open();
    return true;
  }

  pinned(file: TFile): boolean {
    return isPinned(this.app.metadataCache.getFileCache(file)?.frontmatter);
  }

  /** Pin or unpin an entry. The open journal shows it at once; if the note cannot be written, it goes back and says so. */
  async togglePin(file: TFile, on = !this.pinned(file)) {
    const views = this.app.workspace.getLeavesOfType(VIEW_TYPE).map((l) => l.view).filter((v): v is JournalView => v instanceof JournalView);
    for (const v of views) v.showPinned(file.path, on);
    try {
      await setPinned(this.app, file, on);
      this.syncHeaderPins();
    } catch (err) {
      for (const v of views) v.showPinned(file.path, !on);
      new Notice(`Journal: could not ${on ? 'pin' : 'unpin'} ${file.basename}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** New journal entry, from a button, a key or a command: made at once (1.12.0, no dialog), with the prompt it answers.
   *  `from: 'list'` (the Journal view's + and N): it opens in a new tab and the list keeps its place. */
  newEntry(prompt: string | null, from?: 'list') {
    void this.openNewEntry(prompt ? { prompt } : {}, true, 'own', from === 'list' ? 'tab' : 'auto');
  }

  /** Whether the vault's schema gives the journal a `title` field (3.0's scaffold does; older vaults don't). */
  schemaHasTitle(): boolean {
    const fields = this.kit?.schema()?.types?.[JOURNAL]?.fields;
    return Array.isArray(fields) && fields.includes('title');
  }

  /** The journal's fields in the vault's schema (1.14.5), or null when the schema does not list them: a new entry
   *  writes only these, so it never carries a field the schema dropped (`format`, 6 Dec 2026). */
  schemaFields(): string[] | null {
    const fields = this.kit?.schema()?.types?.[JOURNAL]?.fields;
    const names = Array.isArray(fields) ? fields.filter((f): f is string => typeof f === 'string') : [];
    return names.length ? names : null;
  }

  /** Makes a new entry at once (1.12.0, ICOR-77: no dialog) and resolves with its path as soon as the file exists.
   *  `via: 'own'` with nothing filled in (a command, the view, the prompt, the daily side) goes on the fresh list:
   *  opened with the cursor in the title line, Esc right away undoes it, and left untouched it goes to the trash.
   *  An entry a caller filled in (words, links, a kind) or made through the API is never on that list: the caller
   *  holds it, and it opens with the cursor under Original Text. `open: false` opens nothing. */
  async openNewEntry(start: EntryStart = {}, open = true, via: EntryVia = 'own', where: 'auto' | 'tab' = 'auto'): Promise<string | null> {
    try {
      const { file, text } = await writeEntry(this.app, normalizePath(this.options.folder), start, this.schemaHasTitle(), new Date(), this.schemaFields());
      const remember = remembersEntry(start, via);
      if (remember) this.fresh.remember(file, text);
      if (open) void this.showNewEntry(file, remember, where);
      return file.path;
    } catch (err) {
      new Notice(`Journal: the entry could not be created: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  /** Opens a new entry: a fresh one through the kit (the title line focused, the hint line, Esc-undo), with its Kind
   *  as quiet words; one a caller filled in, editing under Original Text. */
  private async showNewEntry(file: TFile, fresh: boolean, where: 'auto' | 'tab') {
    if (fresh) {
      const leaf = (await this.fresh.open(file, { where, title: { selector: TITLE_SELECTOR }, first: 'write under Original Text', noun: 'journal entry', guardName: false })) as WorkspaceLeaf;
      this.titles.openKind(file.path);
      this.titles.focus(leaf);
      // Obsidian draws the properties a moment after the file opens: draw the Kind row once they are there
      for (const ms of [120, 400]) window.setTimeout(() => this.titles.sync(), ms);
      return;
    }
    const ws = this.app.workspace;
    const here = ws.getMostRecentLeaf?.() ?? null;
    const leaf = where === 'auto' && here?.view?.getViewType?.() === 'empty' ? here : ws.getLeaf('tab');
    await leaf.openFile(file, { state: { mode: 'source' }, active: true });
    const view = leaf.view instanceof MarkdownView ? leaf.view : null;
    if (view) {
      view.editor.setCursor({ line: Math.min(startLine(view.editor.getValue()), view.editor.lastLine()), ch: 0 });
      view.editor.focus();
    }
  }

  /** The settings as saved: the default folder is left out, so it follows the schema (and an older Journal reads its own). */
  private toSave(): Partial<JournalSettings> {
    const { folder, ...rest } = this.options;
    return folder === this.home ? rest : { folder, ...rest };
  }

  async save() {
    await this.saveData(this.toSave());
    this.store.settings();   // the journal folder may have changed: the index follows, and the views draw again
    this.refreshViews();
  }
}

/** The settings tab (1.5.0): the ICOR kit's settings page (src/settings.ts). Every key and its stored value stay. */
class JournalSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: JournalPlugin) { super(app, plugin); }

  /** Obsidian 1.13 and newer: the page, and every setting beside it for the settings search (kit 1.1.4). */
  override getSettingDefinitions(): ReturnType<PluginSettingTab['getSettingDefinitions']> {
    return searchableSettings(this, { name: COPY.head.title, draw: (el: HTMLElement) => this.drawPage(el), rows: searchRows() }) as ReturnType<PluginSettingTab['getSettingDefinitions']>;
  }

  override getControlValue(key: string): unknown {
    return controlValue(this.plugin.options, key);
  }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    const patch = controlPatch(key, value);
    if (patch) await this.save(patch);
  }

  /** A change, from the page or a search result: On this day's mode through the plugin, the rest saved as they are. */
  private async save(patch: Partial<PageSettings>): Promise<void> {
    const p = this.plugin;
    if (patch.pastMode && patch.pastMode !== p.options.pastMode) { await p.setPastMode(patch.pastMode); return; }
    Object.assign(p.options, patch);
    await p.save();
  }

  /** Obsidian before 1.13: the page alone. */
  override display() {
    this.containerEl.empty();
    this.drawPage(this.containerEl);
  }

  /** The page, into the tab (never emptying it: on Obsidian 1.13+ its own rows for the search are there too). */
  drawPage(containerEl: HTMLElement) {
    const p = this.plugin;
    drawSettingsPage(containerEl, {
      app: this.app, pluginId: p.manifest.id, version: p.manifest.version, settings: p.options, home: p.home, place: p.color.textVar,
      save: (patch) => this.save(patch),
    });
  }
}

/** "Add to this entry" (1.13.0, ICOR-78): a new line under the person's words, above `## AI Expansion` (one blank line
 *  on each side), the cursor on it. An entry without the AI's section: a new line at the end. */
export function addToEntry(editor: Editor) {
  const lines = editor.getValue().split('\n');
  const at = addLineAt(lines);
  if (!at) {
    const last = editor.lastLine();
    const text = editor.getLine(last);
    const insert = text.trim() ? '\n\n' : '';
    editor.replaceRange(insert, { line: last, ch: text.length });
    editor.setCursor({ line: editor.lastLine(), ch: 0 });
    editor.focus();
    return;
  }
  const from = at.after >= 0 ? { line: at.after, ch: (lines[at.after] ?? '').length } : { line: 0, ch: 0 };
  editor.replaceRange(at.after >= 0 ? '\n\n\n\n' : '\n\n', from, { line: at.head, ch: 0 });
  editor.setCursor({ line: at.after + 2, ch: 0 });
  editor.focus();
}
