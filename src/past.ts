import { ItemView, Platform, WorkspaceLeaf, debounce } from 'obsidian';
import type JournalPlugin from './main';
import { segmentedControl } from './icor-kit';
import type { Entry } from './store';
import { renderMedia } from './media';
import { agoLabel, dayKey, dayWords, lookBacks, offLabel, parseDay } from './text';

export const PAST_VIEW_TYPE = 'icor-for-life-journal-past';


/** On this day: what you wrote 1, 3, 6 and 12 months before a day. That day is today, or, while you scroll the journal,
 *  the day of the entry you are reading, so the past moves along with you. */
export class PastView extends ItemView {
  private loaded = false;
  private tries = 0;
  /** Closed: nothing that comes back from a read or a timer draws any more. */
  private closed = false;
  private drawn = '';

  constructor(leaf: WorkspaceLeaf, private plugin: JournalPlugin) { super(leaf); }

  override getViewType() { return PAST_VIEW_TYPE; }
  override getDisplayText() { return 'On this day'; }
  override getIcon() { return 'history'; }

  override async onOpen() {
    this.contentEl.addClass('icor-journal', 'icj-past');
    this.contentEl.setAttr('data-ink-plugin', 'icor-for-life-journal');
    this.plugin.paint(this.contentEl);
    const shell = this.contentEl.createDiv({ cls: 'icj-past__shell is-loading' });
    for (let i = 0; i < 4; i++) shell.createDiv({ cls: 'icj-skel icj-skel--past' });
    await this.reload();
  }

  override async onClose() { this.closed = true; this.contentEl.empty(); }

  /** Called by the plugin when an entry changes. */
  readonly refresh = debounce(() => { void this.reload(); }, 300, true);

  /** 1.16.0 (ICOR-83): the days and each day's entries come from the store's index; only the entries shown are read. */
  private async reload() {
    await this.plugin.store.ensure(this.shown(this.anchor().day));
    if (this.closed) return;
    this.loaded = true;
    this.drawn = '';
    this.render();
  }

  /** One day's entries, in the journal's order (the newest file first). */
  private dayEntries(day: string): Entry[] { return this.plugin.store.onDay(day).sort((a, b) => b.file.stat.ctime - a.file.stat.ctime); }

  /** The entries the look-backs from a day show (up to three a day). */
  private shown(day: Date): Entry[] {
    return lookBacks(day, this.plugin.store.days() as Set<string>).flatMap((b) => (b.day ? this.dayEntries(b.day).slice(0, 3) : []));
  }

  /** The day the look-backs start from: today, or the entry in view in the journal. */
  private anchor(): { day: Date; following: boolean } {
    const seen = this.plugin.options.pastMode === 'follow' ? this.plugin.focusDay : null;
    const d = seen ? parseDay(seen) : null;
    return d ? { day: d, following: true } : { day: new Date(), following: false };
  }

  /** Draws again only when the day or the mode changed, so following the scroll costs nothing in between. */
  render() {
    if (!this.loaded || this.closed) return;
    const { day, following } = this.anchor();
    const key = `${this.plugin.options.pastMode}|${dayKey(day)}|${following}`;
    if (key === this.drawn) return;
    // the entries this look-back shows are read first (each once), then drawn
    const store = this.plugin.store;
    const need = this.shown(day);
    // at most three rounds of reading, each after a timer: it can never spin
    if (this.tries < 3 && need.some((e) => !store.isRead(e))) {
      this.tries++;
      void store.ensure(need).then(() => { if (typeof window.setTimeout === 'function') window.setTimeout(() => this.render(), 0); else this.render(); });
      return;
    }
    this.tries = 0;
    this.drawn = key;

    const root = this.contentEl;
    root.empty();
    const shell = root.createDiv({ cls: 'icj-past__shell' });
    const head = shell.createDiv({ cls: 'icj-past__head' });
    head.createDiv({ cls: 'icj-past__title', text: 'On this day' });

    // 1.10.0 (ICOR-70): the kit's one segmented control, a radiogroup sharing the head's width
    segmentedControl(head, {
      id: 'icj-past-modes', label: 'Which day to look back from', role: 'radiogroup', fill: true, cls: 'icj-past__modes', value: this.plugin.options.pastMode,
      options: [
        { value: 'today', label: 'Today', icon: 'sun', tip: 'Look back from today', cls: 'icj-past__mode' },
        { value: 'follow', label: 'As I scroll', icon: 'scroll-text', tip: 'Look back from the entry you are reading in the journal', cls: 'icj-past__mode' },
      ],
      onChange: (v) => { void this.plugin.setPastMode(v as 'today' | 'follow'); },
    });

    const sub = following
      ? `From ${dayWords(day)}, the entry in view`
      : this.plugin.options.pastMode === 'follow' ? `From today, ${dayWords(day)}. Scroll the journal and this follows.` : `From today, ${dayWords(day)}`;
    head.createDiv({ cls: 'icj-past__sub', text: sub });

    for (const back of lookBacks(day, store.days() as Set<string>)) {
      const sec = shell.createEl('section', { cls: 'icj-past__group' });
      const label = sec.createDiv({ cls: 'icj-past__label' });
      label.createSpan({ cls: 'icj-past__ago', text: agoLabel(back.months) });
      const shownDay = back.day ? parseDay(back.day) : parseDay(back.target);
      if (shownDay) label.createSpan({ cls: 'icj-past__date', text: dayWords(shownDay) });
      if (back.off) label.createSpan({ cls: 'icj-past__off', text: offLabel(back.off) });
      if (!back.day) { sec.createDiv({ cls: 'icj-past__none', text: 'Nothing written around then.' }); continue; }
      const list = this.dayEntries(back.day);
      for (const e of list.slice(0, 3)) this.renderItem(sec, e);
      if (list.length > 3) sec.createDiv({ cls: 'icj-past__more', text: `and ${list.length - 3} more that day` });
    }
  }

  private renderItem(parent: HTMLElement, e: Entry) {
    const item = parent.createEl('article', { cls: 'icj-past__item', attr: { tabindex: '0' } });
    if (e.media.length) renderMedia(item, e.media, 'icj-past__media');
    const words = item.createDiv({ cls: 'icj-past__words' });
    words.createDiv({ cls: 'icj-past__item-title', text: e.title });
    if (e.preview) words.createDiv({ cls: 'icj-past__text', text: e.preview });
    const open = (ev: MouseEvent | KeyboardEvent) => {
      const split = ev.metaKey || ev.ctrlKey;
      void this.app.workspace.getLeaf(split ? 'split' : Platform.isPhone ? false : 'tab').openFile(e.file);
    };
    item.addEventListener('click', (ev) => open(ev));
    item.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(ev); } });
  }
}
