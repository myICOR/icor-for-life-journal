import { ItemView, Platform, WorkspaceLeaf, debounce, setIcon } from 'obsidian';
import type JournalPlugin from './main';
import type { Entry } from './store';
import { renderMedia } from './media';
import { agoLabel, dayKey, lookBacks, offLabel, parseDay } from './text';

export const PAST_VIEW_TYPE = 'icor-for-life-journal-past';

const fmtDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fmtAnchor = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** On this day: what you wrote 1, 3, 6 and 12 months before a day. That day is today, or, while you scroll the journal,
 *  the day of the entry you are reading, so the past moves along with you. */
export class PastView extends ItemView {
  private entries: Entry[] = [];
  private byDay = new Map<string, Entry[]>();
  private loaded = false;
  private drawn = '';

  constructor(leaf: WorkspaceLeaf, private plugin: JournalPlugin) { super(leaf); }

  override getViewType() { return PAST_VIEW_TYPE; }
  override getDisplayText() { return 'On this day'; }
  override getIcon() { return 'history'; }

  override async onOpen() {
    this.contentEl.addClass('icor-journal', 'icj-past');
    this.contentEl.setAttr('data-ink-plugin', 'icor-for-life-journal');
    const shell = this.contentEl.createDiv({ cls: 'icj-past__shell is-loading' });
    for (let i = 0; i < 4; i++) shell.createDiv({ cls: 'icj-skel icj-skel--past' });
    await this.reload();
  }

  override async onClose() { this.contentEl.empty(); }

  /** Called by the plugin when an entry changes. */
  readonly refresh = debounce(() => { void this.reload(); }, 300, true);

  private async reload() {
    this.entries = await this.plugin.store.all();
    this.byDay.clear();
    for (const e of this.entries) {
      const list = this.byDay.get(e.day) ?? [];
      list.push(e);
      this.byDay.set(e.day, list);
    }
    this.loaded = true;
    this.drawn = '';
    this.render();
  }

  /** The day the look-backs start from: today, or the entry in view in the journal. */
  private anchor(): { day: Date; following: boolean } {
    const seen = this.plugin.options.pastMode === 'follow' ? this.plugin.focusDay : null;
    const d = seen ? parseDay(seen) : null;
    return d ? { day: d, following: true } : { day: new Date(), following: false };
  }

  /** Draws again only when the day or the mode changed, so following the scroll costs nothing in between. */
  render() {
    if (!this.loaded) return;
    const { day, following } = this.anchor();
    const key = `${this.plugin.options.pastMode}|${dayKey(day)}|${following}`;
    if (key === this.drawn) return;
    this.drawn = key;

    const root = this.contentEl;
    root.empty();
    const shell = root.createDiv({ cls: 'icj-past__shell' });
    const head = shell.createDiv({ cls: 'icj-past__head' });
    head.createDiv({ cls: 'icj-past__title', text: 'On this day' });

    const modes = head.createDiv({ cls: 'icj-past__modes ik-seg', attr: { role: 'radiogroup', 'aria-label': 'Which day to look back from' } });
    const mode = (value: 'today' | 'follow', label: string, icon: string, hint: string) => {
      const on = this.plugin.options.pastMode === value;
      const b = modes.createEl('button', { cls: 'icj-past__mode', attr: { type: 'button', role: 'radio', 'aria-checked': String(on), 'aria-label': hint } });
      setIcon(b.createSpan({ cls: 'icj-past__mode-icon' }), icon);
      b.createSpan({ text: label });
      b.toggleClass('is-on', on);
      b.toggleClass('is-sel', on);
      b.addEventListener('click', () => { void this.plugin.setPastMode(value); });
    };
    mode('today', 'Today', 'sun', 'Look back from today');
    mode('follow', 'As I scroll', 'scroll-text', 'Look back from the entry you are reading in the journal');

    const sub = following
      ? `From ${fmtAnchor.format(day)}, the entry in view`
      : this.plugin.options.pastMode === 'follow' ? `From today, ${fmtAnchor.format(day)}. Scroll the journal and this follows.` : `From today, ${fmtAnchor.format(day)}`;
    head.createDiv({ cls: 'icj-past__sub', text: sub });

    const days = new Set(this.byDay.keys());
    for (const back of lookBacks(day, days)) {
      const sec = shell.createEl('section', { cls: 'icj-past__group' });
      const label = sec.createDiv({ cls: 'icj-past__label' });
      label.createSpan({ cls: 'icj-past__ago', text: agoLabel(back.months) });
      const shownDay = back.day ? parseDay(back.day) : parseDay(back.target);
      if (shownDay) label.createSpan({ cls: 'icj-past__date', text: fmtDay.format(shownDay) });
      if (back.off) label.createSpan({ cls: 'icj-past__off', text: offLabel(back.off) });
      if (!back.day) { sec.createDiv({ cls: 'icj-past__none', text: 'Nothing written around then.' }); continue; }
      const list = this.byDay.get(back.day) ?? [];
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
