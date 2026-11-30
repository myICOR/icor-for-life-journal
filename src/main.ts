import { App, Notice, Plugin, PluginSettingTab, Setting, TAbstractFile, TFile, normalizePath } from 'obsidian';
import { isPinned, setPinned } from './pin';
import { JournalStore } from './store';
import { JournalView, VIEW_TYPE } from './view';
import { NewEntryModal, createEntry } from './create';
import { PAST_VIEW_TYPE, PastView } from './past';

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
  folder: '03 Journal',
  mondayFirst: true,
  showPrompt: true,
  openIn: 'tab',
  openOnStart: false,
  pastMode: 'follow',
};

/** The defaults before the Workbench layout gave the journal its own folder: 2.x and early 3.0. Saving any setting
 *  saved the default too, so many members hold one without ever having chosen it. It stays while the vault still has
 *  that folder; once the vault has moved, it follows. Any other folder is the member's own and is never moved. */
const OLD_DEFAULT_FOLDERS = ['04 Inner World/Journal', '02 Inner World/Journal'];
const topFolder = (path: string) => path.split('/')[0] ?? path;

/** The journal folder to use for a saved one, and whether to save the change. `exists` asks the vault (by path, so it
 *  works before Obsidian has listed the files). */
async function followFolders(saved: string, exists: (path: string) => Promise<boolean>): Promise<{ folder: string; save: boolean }> {
  if (!OLD_DEFAULT_FOLDERS.includes(saved) || await exists(topFolder(saved))) return { folder: saved, save: false };
  // Saved only once the vault has the new folder; until then the old default is read again on the next start.
  return { folder: DEFAULTS.folder, save: await exists(topFolder(DEFAULTS.folder)) };
}

export default class JournalPlugin extends Plugin {
  options: JournalSettings = { ...DEFAULTS };
  store!: JournalStore;
  /** The day of the entry in view in the journal, for On this day (null: none, look back from today) */
  focusDay: string | null = null;

  override async onload() {
    this.options = { ...DEFAULTS, ...((await this.loadData()) as Partial<JournalSettings> | null) };
    const moved = await followFolders(this.options.folder, (p) => this.app.vault.adapter.exists(p));
    if (moved.folder !== this.options.folder) {
      this.options.folder = moved.folder;
      if (moved.save) await this.saveData(this.options);
    }
    this.store = new JournalStore(this.app, () => this.options.folder);
    this.registerView(VIEW_TYPE, (leaf) => new JournalView(leaf, this));
    this.registerView(PAST_VIEW_TYPE, (leaf) => new PastView(leaf, this));

    this.addRibbonIcon('book-heart', 'Open the journal', () => { void this.open(); });
    this.addCommand({ id: 'open', name: 'Open the journal', callback: () => { void this.open(); } });
    this.addCommand({ id: 'new-entry', name: 'New journal entry', callback: () => this.newEntry(null) });
    this.addCommand({ id: 'on-this-day', name: 'Look back: on this day 1, 3, 6 and 12 months ago', callback: () => { void this.showPast(true); } });
    this.addCommand({
      id: 'toggle-pin',
      name: 'Pin or unpin this journal entry',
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
    this.addSettingTab(new JournalSettingTab(this.app, this));

    // keep the open journal in step with the files, whoever changes them
    const touched = (f: TAbstractFile) => {
      if (!(f instanceof TFile) || f.extension !== 'md') return;
      this.store.forget(f.path);
      this.refreshViews();
    };
    this.registerEvent(this.app.metadataCache.on('changed', (f) => touched(f)));
    this.registerEvent(this.app.vault.on('delete', (f) => touched(f)));
    this.registerEvent(this.app.vault.on('rename', (f, old) => { this.store.forget(old); touched(f); }));
    this.registerEvent(this.app.metadataCache.on('resolved', () => this.refreshViews()));

    this.app.workspace.onLayoutReady(() => {
      if (this.options.openOnStart && !this.app.workspace.getLeavesOfType(VIEW_TYPE).length) void this.open();
    });
  }

  private refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof JournalView) leaf.view.refresh();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(PAST_VIEW_TYPE)) {
      if (leaf.view instanceof PastView) leaf.view.refresh();
    }
  }

  private pastViews(): PastView[] {
    return this.app.workspace.getLeavesOfType(PAST_VIEW_TYPE).map((l) => l.view).filter((v): v is PastView => v instanceof PastView);
  }

  /** The journal reports the entry in view as you scroll; On this day follows it. */
  setFocusDay(day: string | null) {
    if (day === this.focusDay) return;
    this.focusDay = day;
    if (this.options.pastMode === 'follow') for (const v of this.pastViews()) v.render();
  }

  async setPastMode(mode: 'today' | 'follow') {
    this.options.pastMode = mode;
    for (const v of this.pastViews()) v.render();   // the press shows at once; the setting is saved after
    await this.saveData(this.options);
  }

  /** On this day in the right sidebar: made once, revealed only when asked. */
  async showPast(reveal: boolean) {
    let leaf = this.app.workspace.getLeavesOfType(PAST_VIEW_TYPE)[0];
    if (!leaf) {
      const right = this.app.workspace.getRightLeaf(false);
      if (!right) return;
      await right.setViewState({ type: PAST_VIEW_TYPE, active: reveal });
      leaf = right;
    }
    if (reveal) await this.app.workspace.revealLeaf(leaf);
  }

  async open() {
    const have = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    const leaf = have ?? this.app.workspace.getLeaf('tab');
    if (!have) await leaf.setViewState({ type: VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
    await this.showPast(false);   // On this day waits in the right sidebar, as its own tab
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
    } catch (err) {
      for (const v of views) v.showPinned(file.path, !on);
      new Notice(`Journal: could not ${on ? 'pin' : 'unpin'} ${file.basename}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  newEntry(prompt: string | null) {
    new NewEntryModal(this.app, this.store.keyElements(), prompt, async (e) => {
      await createEntry(this.app, normalizePath(this.options.folder), e, this.options.openIn);
    }).open();
  }

  async save() {
    await this.saveData(this.options);
    this.refreshViews();
  }
}

class JournalSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: JournalPlugin) { super(app, plugin); }

  override display() {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.options;

    new Setting(containerEl)
      .setName('Journal folder')
      .setDesc('Where new entries are written, in year and month folders. Journal entries elsewhere in the vault are shown too.')
      .addText((t) => t.setPlaceholder(DEFAULTS.folder).setValue(s.folder).onChange(async (v) => {
        s.folder = v.trim() || DEFAULTS.folder; await this.plugin.save();
      }));
    new Setting(containerEl)
      .setName('Week starts on Monday')
      .setDesc('Off: the week starts on Sunday, in the calendar and the week row.')
      .addToggle((t) => t.setValue(s.mondayFirst).onChange(async (v) => { s.mondayFirst = v; await this.plugin.save(); }));
    new Setting(containerEl)
      .setName('Show a prompt for today')
      .setDesc('A question to write about, above your entries.')
      .addToggle((t) => t.setValue(s.showPrompt).onChange(async (v) => { s.showPrompt = v; await this.plugin.save(); }));
    new Setting(containerEl)
      .setName('Open entries in a new tab')
      .setDesc('Keeps the journal open beside the entry you are reading or writing.')
      .addToggle((t) => t.setValue(s.openIn === 'tab').onChange(async (v) => { s.openIn = v ? 'tab' : 'same'; await this.plugin.save(); }));
    new Setting(containerEl)
      .setName('On this day looks back from')
      .setDesc('What you wrote 1, 3, 6 and 12 months before, in the right sidebar: from today, or from the entry in view as you scroll the journal.')
      .addDropdown((d) => d.addOption('follow', 'The entry in view').addOption('today', 'Today').setValue(s.pastMode)
        .onChange(async (v) => { await this.plugin.setPastMode(v === 'today' ? 'today' : 'follow'); }));
    new Setting(containerEl)
      .setName('Open the journal when Obsidian starts')
      .addToggle((t) => t.setValue(s.openOnStart).onChange(async (v) => { s.openOnStart = v; await this.plugin.save(); }));
  }
}
