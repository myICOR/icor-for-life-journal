import { ItemView, Menu, Platform, TFile, ViewStateResult, WorkspaceLeaf, debounce, setIcon } from 'obsidian';
import type JournalPlugin from './main';
import type { Entry } from './store';
import { renderMedia } from './media';
import {
  JOURNAL_TYPES, JournalType, TYPE_INFO, dayKey, longestStreak, monthGrid, parseDay, promptFor, streak, weekOf,
} from './text';

export const VIEW_TYPE = 'icor-for-life-journal';

type Filter = 'all' | JournalType | 'photos';

const fmtMonth = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const fmtDay = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
const fmtDayYear = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
const fmtWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'narrow' });
const fmtNum = new Intl.NumberFormat();

/** The Journal: every entry as a card, newest first, grouped by month, with a streak, a calendar and a prompt. */
export class JournalView extends ItemView {
  private entries: Entry[] = [];
  private filter: Filter = 'all';
  private query = '';
  private day: string | null = null;
  private shown = new Date();
  private promptShift = 0;
  private calendarOpen = false;
  private listEl: HTMLElement | null = null;
  private loaded = false;

  constructor(leaf: WorkspaceLeaf, private plugin: JournalPlugin) { super(leaf); }

  override getViewType() { return VIEW_TYPE; }
  override getDisplayText() { return 'Journal'; }
  override getIcon() { return 'book-heart'; }

  override async onOpen() {
    this.contentEl.addClass('icor-journal');
    this.contentEl.setAttr('data-ink-plugin', 'icor-for-life-journal');
    this.renderSkeleton();
    this.registerDomEvent(this.contentEl, 'scroll', () => this.followScroll(), { passive: true });
    await this.reload();
  }

  override async onClose() { this.plugin.setFocusDay(null); this.contentEl.empty(); }

  /** The day shown, for a link that opens the journal at a day: `{ day: 'YYYY-MM-DD' }` shows that day's entries,
   *  `{ day: null }` every day (0.6.0; ICOR Objects opens it so from a journal entry's date badge). */
  override getState(): Record<string, unknown> { return { ...super.getState(), day: this.day }; }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const day = (state as { day?: unknown } | null)?.day;
    if (day === null || (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day))) {
      this.day = day;
      if (day) this.shown = parseDay(day) ?? this.shown;
      this.render();
      this.contentEl.scrollTop = 0;
    }
    await super.setState(state, result);
  }

  /** The entry in view: the first card whose lower edge is past a third of the way down. Once per frame. */
  private scrollFrame = 0;
  private followScroll() {
    if (this.scrollFrame) return;
    this.scrollFrame = window.requestAnimationFrame(() => {
      this.scrollFrame = 0;
      const box = this.contentEl.getBoundingClientRect();
      const line = box.top + box.height / 3;
      const cards = this.listEl?.querySelectorAll<HTMLElement>('.icj-card') ?? [];
      // at the top of the page (stats, prompt) nothing is read yet: look back from today
      const first = cards[0];
      if (!first || first.getBoundingClientRect().top > line) { this.plugin.setFocusDay(null); return; }
      let lo = 0, hi = cards.length - 1;   // the cards are in order: find the first one reaching past the line
      while (lo < hi) { const mid = (lo + hi) >> 1; if ((cards[mid] as HTMLElement).getBoundingClientRect().bottom < line) lo = mid + 1; else hi = mid; }
      this.plugin.setFocusDay((cards[lo] as HTMLElement).dataset.day ?? null);
    });
  }

  /** Called by the plugin when an entry changes. */
  readonly refresh = debounce(() => { void this.reload(); }, 250, true);

  private async reload() {
    this.entries = await this.plugin.store.all();
    this.loaded = true;
    this.render();
  }

  /* ─── shape first ─────────────────────────────────────────────────────── */
  private renderSkeleton() {
    const root = this.contentEl;
    root.empty();
    const shell = root.createDiv({ cls: 'icj-shell is-loading' });
    shell.createDiv({ cls: 'icj-skel icj-skel--head' });
    shell.createDiv({ cls: 'icj-skel icj-skel--plate' });
    for (let i = 0; i < 3; i++) shell.createDiv({ cls: 'icj-skel icj-skel--card' });
  }

  /* ─── the page ────────────────────────────────────────────────────────── */
  private render() {
    if (!this.loaded) return;
    const scroll = this.contentEl.scrollTop;
    const root = this.contentEl;
    root.empty();
    const shell = root.createDiv({ cls: 'icj-shell' });

    const head = shell.createDiv({ cls: 'icj-head' });
    const titles = head.createDiv({ cls: 'icj-head__titles' });
    titles.createEl('h1', { cls: 'icj-head__title ik-title', text: 'Journal' });
    titles.createDiv({ cls: 'icj-head__sub ik-meta', text: this.entries.length === 1 ? '1 entry' : `${fmtNum.format(this.entries.length)} entries` });
    const tools = head.createDiv({ cls: 'icj-head__tools' });
    this.iconButton(tools, 'calendar-days', this.calendarOpen ? 'Hide the calendar' : 'Show the calendar', () => {
      this.calendarOpen = !this.calendarOpen; this.render();
    }).toggleClass('is-on', this.calendarOpen);
    this.iconButton(tools, 'plus', 'New entry', () => this.plugin.newEntry(null));

    this.renderPinned(shell);
    this.renderInsights(shell);
    if (this.plugin.options.showPrompt) this.renderPrompt(shell);
    this.renderToolbar(shell);
    if (this.calendarOpen) this.renderCalendar(shell);
    this.listEl = shell.createDiv({ cls: 'icj-list' });
    this.renderList();
    window.requestAnimationFrame(() => this.followScroll());
    root.scrollTop = scroll;
  }

  /* ─── pinned: front and centre, the first thing under the title, whatever the filter ─── */
  private renderPinned(parent: HTMLElement) {
    const pinned = this.entries.filter((e) => e.pinned);
    if (!pinned.length) return;
    const sec = parent.createEl('section', { cls: 'icj-pinned', attr: { 'aria-label': 'Pinned entries' } });
    const head = sec.createEl('h2', { cls: 'icj-pinned__title' });
    setIcon(head.createSpan({ cls: 'icj-pinned__icon' }), 'pin');
    head.createSpan({ text: 'Pinned' });
    const cards = sec.createDiv({ cls: 'icj-pinned__cards' });
    for (const e of pinned) this.renderCard(cards, e, true);
  }

  /** The open journal shows a pin at once, before the note is written (and undoes it if the write fails). */
  showPinned(path: string, on: boolean) {
    const e = this.entries.find((x) => x.file.path === path);
    if (!e || e.pinned === on) return;
    e.pinned = on;
    this.render();
  }

  private iconButton(parent: HTMLElement, icon: string, label: string, run: () => void) {
    const b = parent.createEl('button', { cls: 'icj-iconbtn ik-icon-btn', attr: { type: 'button', 'aria-label': label } });
    setIcon(b, icon);
    b.addEventListener('click', run);
    return b;
  }

  /* ─── insights: the streak, this year, this week ──────────────────────── */
  private renderInsights(parent: HTMLElement) {
    const today = new Date();
    const days = new Set(this.entries.map((e) => e.day));
    const year = String(today.getFullYear());
    const thisYear = this.entries.filter((e) => e.day.startsWith(year));
    const words = thisYear.reduce((n, e) => n + e.words, 0);
    const run = streak(days, today);

    const plate = parent.createDiv({ cls: 'icj-plate' });
    const stats = plate.createDiv({ cls: 'icj-stats' });
    const stat = (value: string, label: string, icon: string) => {
      const s = stats.createDiv({ cls: 'icj-stat' });
      setIcon(s.createDiv({ cls: 'icj-stat__icon' }), icon);
      s.createDiv({ cls: 'icj-stat__value', text: value });
      s.createDiv({ cls: 'icj-stat__label', text: label });
    };
    stat(run === 1 ? '1 day' : `${run} days`, 'Streak', 'flame');
    stat(fmtNum.format(thisYear.length), `Entries in ${year}`, 'book-open');
    stat(fmtNum.format(words), `Words in ${year}`, 'pen-line');
    stat(fmtNum.format(new Set(thisYear.map((e) => e.day)).size), 'Days journaled', 'calendar-check');

    const week = plate.createDiv({ cls: 'icj-week', attr: { 'aria-label': 'This week' } });
    for (const d of weekOf(today, this.plugin.options.mondayFirst)) {
      const k = dayKey(d);
      const cell = week.createDiv({ cls: 'icj-week__day' });
      cell.createDiv({ cls: 'icj-week__name', text: fmtWeekday.format(d) });
      const dot = cell.createDiv({ cls: 'icj-week__dot' });
      dot.toggleClass('is-done', days.has(k));
      dot.toggleClass('is-today', k === dayKey(today));
      dot.toggleClass('is-future', d > today);
      cell.setAttr('aria-label', `${fmtDay.format(d)}${days.has(k) ? ', journaled' : ''}`);
    }
    const best = longestStreak(days);
    if (best > 1) plate.createDiv({ cls: 'icj-plate__note', text: `Longest streak: ${best} days` });
  }

  /* ─── a prompt for today ──────────────────────────────────────────────── */
  private renderPrompt(parent: HTMLElement) {
    const text = promptFor(new Date(), this.promptShift);
    const card = parent.createDiv({ cls: 'icj-prompt' });
    const top = card.createDiv({ cls: 'icj-prompt__top' });
    setIcon(top.createSpan({ cls: 'icj-prompt__icon' }), 'sparkles');
    top.createSpan({ cls: 'icj-prompt__eyebrow', text: 'A prompt for today' });
    card.createDiv({ cls: 'icj-prompt__text', text });
    const row = card.createDiv({ cls: 'icj-prompt__row' });
    row.createEl('button', { cls: 'ik-btn ik-btn--marker icj-prompt__write', text: 'Write about it', attr: { type: 'button' } })
      .addEventListener('click', () => this.plugin.newEntry(text));
    const next = row.createEl('button', { cls: 'ik-btn ik-btn--ghost icj-prompt__next', attr: { type: 'button', 'aria-label': 'Another prompt' } });
    setIcon(next, 'refresh-cw');
    next.createSpan({ text: 'Another' });
    next.addEventListener('click', () => { this.promptShift++; this.render(); });
  }

  /* ─── search and filters ──────────────────────────────────────────────── */
  private renderToolbar(parent: HTMLElement) {
    const bar = parent.createDiv({ cls: 'icj-toolbar' });
    const search = bar.createDiv({ cls: 'icj-search ik-field' });
    setIcon(search.createSpan({ cls: 'icj-search__icon' }), 'search');
    const input = search.createEl('input', { cls: 'icj-search__input', attr: { type: 'search', placeholder: 'Search your journal', 'aria-label': 'Search your journal' } });
    input.value = this.query;
    input.addEventListener('input', () => { this.query = input.value; this.renderList(); });

    const chips = bar.createDiv({ cls: 'icj-chips ik-seg', attr: { role: 'tablist' } });
    const chip = (f: Filter, label: string, icon: string | null) => {
      const count = this.entries.filter((e) => this.matchesKind(e, f)).length;
      if (f !== 'all' && !count) return;
      const b = chips.createEl('button', { cls: 'icj-chip', attr: { type: 'button', role: 'tab', 'aria-selected': String(this.filter === f) } });
      if (icon) setIcon(b.createSpan({ cls: 'icj-chip__icon' }), icon);
      b.createSpan({ text: label });
      b.createSpan({ cls: 'icj-chip__count', text: String(count) });
      b.toggleClass('is-on', this.filter === f);
      b.toggleClass('is-sel', this.filter === f);
      b.addEventListener('click', () => { this.filter = f; this.render(); });
    };
    chip('all', 'All', null);
    for (const t of JOURNAL_TYPES) chip(t, TYPE_INFO[t].label, TYPE_INFO[t].icon);
    chip('photos', 'Photos', 'image');

    if (this.day) {
      const d = this.entries.find((e) => e.day === this.day)?.date ?? parseDay(this.day) ?? new Date();
      const pill = bar.createDiv({ cls: 'icj-daypill ik-chip' });
      pill.createSpan({ text: fmtDayYear.format(d) });
      const x = pill.createEl('button', { cls: 'icj-daypill__x ik-icon-btn', attr: { type: 'button', 'aria-label': 'Show every day' } });
      setIcon(x, 'x');
      x.addEventListener('click', () => { this.day = null; this.render(); });
    }
  }

  private matchesKind(e: Entry, f: Filter) {
    if (f === 'all') return true;
    if (f === 'photos') return e.media.length > 0;
    return e.type === f;
  }

  private visible(): Entry[] {
    const q = this.query.trim().toLowerCase();
    return this.entries.filter((e) => {
      if (!this.matchesKind(e, this.filter)) return false;
      if (this.day && e.day !== this.day) return false;
      if (!q) return true;
      const hay = [e.title, e.preview, e.keyElement ?? '', ...e.people, ...e.topics, ...e.projects, e.mood ?? ''].join(' ').toLowerCase();
      return q.split(/\s+/).every((w) => hay.includes(w));
    });
  }

  /* ─── the calendar ────────────────────────────────────────────────────── */
  private renderCalendar(parent: HTMLElement) {
    const counts = new Map<string, number>();
    for (const e of this.entries) counts.set(e.day, (counts.get(e.day) ?? 0) + 1);
    const cal = parent.createDiv({ cls: 'icj-cal' });
    const nav = cal.createDiv({ cls: 'icj-cal__nav' });
    this.iconButton(nav, 'chevron-left', 'Previous month', () => { this.shown = new Date(this.shown.getFullYear(), this.shown.getMonth() - 1, 1); this.render(); });
    nav.createDiv({ cls: 'icj-cal__month', text: fmtMonth.format(this.shown) });
    this.iconButton(nav, 'chevron-right', 'Next month', () => { this.shown = new Date(this.shown.getFullYear(), this.shown.getMonth() + 1, 1); this.render(); });

    const mondayFirst = this.plugin.options.mondayFirst;
    const grid = cal.createDiv({ cls: 'icj-cal__grid', attr: { role: 'grid' } });
    for (const d of weekOf(new Date(), mondayFirst)) grid.createDiv({ cls: 'icj-cal__wd', text: fmtWeekday.format(d) });
    const today = dayKey(new Date());
    for (const row of monthGrid(this.shown.getFullYear(), this.shown.getMonth(), mondayFirst)) {
      for (const d of row) {
        if (!d) { grid.createDiv({ cls: 'icj-cal__cell is-empty' }); continue; }
        const k = dayKey(d);
        const n = counts.get(k) ?? 0;
        const cell = grid.createEl('button', { cls: 'icj-cal__cell', attr: { type: 'button', 'aria-label': `${fmtDay.format(d)}: ${n === 1 ? '1 entry' : `${n} entries`}` } });
        cell.createSpan({ cls: 'icj-cal__num', text: String(d.getDate()) });
        if (n) cell.createSpan({ cls: 'icj-cal__dot' });
        cell.toggleClass('has-entries', n > 0);
        cell.toggleClass('is-today', k === today);
        cell.toggleClass('is-on', k === this.day);
        if (n) cell.addEventListener('click', () => { this.day = this.day === k ? null : k; this.render(); });
        else cell.disabled = true;
      }
    }
  }

  /* ─── the entries ─────────────────────────────────────────────────────── */
  private renderList() {
    const list = this.listEl;
    if (!list) return;
    list.empty();
    const shown = this.visible();
    if (!this.entries.length) return this.renderEmpty(list, 'Your journal is empty', 'Write your first entry: a thought, a note, a conversation or a milestone. It is saved as a note you own, in your journal folder.', true);
    if (!shown.length) return this.renderEmpty(list, 'Nothing matches', 'Try other words, or show every entry.', false);

    let month = '';
    let group: HTMLElement | null = null;
    for (const e of shown) {
      const m = e.day.slice(0, 7);
      if (m !== month || !group) {
        month = m;
        const sec = list.createEl('section', { cls: 'icj-month' });
        sec.createEl('h2', { cls: 'icj-month__title ik-section-head', text: fmtMonth.format(e.date) });
        group = sec.createDiv({ cls: 'icj-month__cards' });
      }
      this.renderCard(group, e);
    }
  }

  private renderEmpty(parent: HTMLElement, title: string, text: string, write: boolean) {
    const box = parent.createDiv({ cls: 'icj-empty ik-empty' });
    setIcon(box.createDiv({ cls: 'icj-empty__icon ik-empty__icon' }), 'book-heart');
    box.createDiv({ cls: 'icj-empty__title ik-empty__title', text: title });
    box.createDiv({ cls: 'icj-empty__text', text });
    // one marker per view: the prompt's Write is it when the prompt shows, otherwise this button
    if (write) box.createEl('button', { cls: this.plugin.options.showPrompt ? 'ik-btn' : 'ik-btn ik-btn--marker', text: 'Write your first entry', attr: { type: 'button' } }).addEventListener('click', () => this.plugin.newEntry(null));
    else box.createEl('button', { cls: 'ik-btn', text: 'Show every entry', attr: { type: 'button' } }).addEventListener('click', () => { this.query = ''; this.filter = 'all'; this.day = null; this.render(); });
  }

  private renderCard(parent: HTMLElement, e: Entry, inPinned = false) {
    // a pinned card is not a day in the scroll: only the list's cards carry data-day (On this day follows them)
    const attr: Record<string, string> = { tabindex: '0', 'data-type': e.type ?? 'none' };
    if (!inPinned) attr['data-day'] = e.day;
    const card = parent.createEl('article', { cls: inPinned ? 'icj-card icj-card--pinned' : 'icj-card', attr });
    card.toggleClass('has-media', e.media.length > 0);
    if (e.media.length) renderMedia(card, e.media, 'icj-card__media');
    const body = card.createDiv({ cls: 'icj-card__body' });
    const kicker = body.createDiv({ cls: 'icj-card__kicker' });
    if (e.type) {
      setIcon(kicker.createSpan({ cls: 'icj-card__type-icon' }), TYPE_INFO[e.type].icon);
      kicker.createSpan({ text: TYPE_INFO[e.type].label });
    }
    if (e.keyElement) {
      if (e.type) kicker.createSpan({ cls: 'icj-card__sep', text: '·' });
      kicker.createSpan({ cls: 'icj-card__ke', text: e.keyElement });
    }
    if (e.pinned && !inPinned) {
      const pin = kicker.createSpan({ cls: 'icj-card__pin', attr: { 'aria-label': 'Pinned' } });
      setIcon(pin, 'pin');
    }
    body.createEl('h3', { cls: 'icj-card__title', text: e.title });
    if (e.preview) body.createEl('p', { cls: 'icj-card__text', text: e.preview });

    const links = [...e.people.map((n) => ({ n, icon: 'user' })), ...e.topics.map((n) => ({ n, icon: 'hash' })), ...e.projects.map((n) => ({ n, icon: 'folder-kanban' }))];
    if (links.length) {
      const row = body.createDiv({ cls: 'icj-card__links' });
      for (const l of links.slice(0, 4)) {
        const c = row.createSpan({ cls: 'icj-link' });
        setIcon(c.createSpan({ cls: 'icj-link__icon' }), l.icon);
        c.createSpan({ text: l.n });
      }
      if (links.length > 4) row.createSpan({ cls: 'icj-link icj-link--more', text: `+${links.length - 4}` });
    }

    const foot = card.createDiv({ cls: 'icj-card__foot' });
    const thisYear = e.date.getFullYear() === new Date().getFullYear();
    foot.createSpan({ cls: 'icj-card__date', text: (thisYear ? fmtDay : fmtDayYear).format(e.date) });
    const meta = [e.words ? `${fmtNum.format(e.words)} words` : '', e.mood ?? '', e.format && e.format !== 'text' ? e.format : ''].filter(Boolean).join(' · ');
    if (meta) foot.createSpan({ cls: 'icj-card__meta', text: meta });
    const more = foot.createEl('button', { cls: 'icj-card__more clickable-icon', attr: { type: 'button', 'aria-label': 'More' } });
    setIcon(more, 'more-horizontal');
    more.addEventListener('click', (ev) => { ev.stopPropagation(); this.cardMenu(e.file, ev); });

    const open = (ev: MouseEvent | KeyboardEvent) => {
      const split = ev.metaKey || ev.ctrlKey;
      void this.app.workspace.getLeaf(split ? 'split' : this.plugin.options.openIn === 'tab' && !Platform.isPhone ? 'tab' : false).openFile(e.file);
    };
    card.addEventListener('click', (ev) => open(ev));
    card.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(ev); } });
    card.addEventListener('contextmenu', (ev) => { ev.preventDefault(); this.cardMenu(e.file, ev); });
  }

  private cardMenu(file: TFile, ev: MouseEvent) {
    const m = new Menu();
    m.addItem((i) => i.setTitle('Open').setIcon('file-text').onClick(() => { void this.app.workspace.getLeaf(false).openFile(file); }));
    m.addItem((i) => i.setTitle('Open in a new tab').setIcon('file-plus').onClick(() => { void this.app.workspace.getLeaf('tab').openFile(file); }));
    m.addItem((i) => i.setTitle('Open to the right').setIcon('separator-vertical').onClick(() => { void this.app.workspace.getLeaf('split').openFile(file); }));
    m.addSeparator();
    m.addItem((i) => i.setTitle('Copy link').setIcon('link').onClick(() => {
      void navigator.clipboard.writeText(this.app.fileManager.generateMarkdownLink(file, ''));
    }));
    this.app.workspace.trigger('file-menu', m, file, 'icor-for-life-journal');
    m.showAtMouseEvent(ev);
  }
}
