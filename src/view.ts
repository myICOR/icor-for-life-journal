import { aixGlyph } from './aix';
import { ItemView, Menu, Platform, Scope, TFile, ViewStateResult, WorkspaceLeaf, debounce, setIcon } from 'obsidian';
import type JournalPlugin from './main';
import { segmentedControl } from './icor-kit';
import type { Entry } from './store';
import { renderMedia } from './media';
import { Filter, filterEntries, firstCount, matchesKind, nearEnd, nextCount } from './paging';
import { SelectTrigger, selectAction, stepCard } from './context-logic';
import {
  JOURNAL_TYPES, TYPE_INFO, dayKey, dayWords, longestStreak, monthGrid, parseDay, promptFor, streak, weekOf,
} from './text';

export const VIEW_TYPE = 'icor-for-life-journal';

const fmtMonth = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const fmtWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'narrow' });
const fmtNum = new Intl.NumberFormat();
/** Runs after a timer (never in the same turn), so a redraw that waits for reads always lets the window breathe. */
const later = (fn: () => void): void => { if (typeof window.setTimeout === 'function') window.setTimeout(fn, 0); else fn(); };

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
  /* the list is drawn a page at a time (1.8.2): the entries it shows, how many are drawn, the month being filled */
  private shownList: Entry[] = [];
  private drawn = 0;
  private month = '';
  private group: HTMLElement | null = null;
  private sentinel: HTMLElement | null = null;
  /** The list whose next page is being read before it is drawn (another list drawn meanwhile is not held up by it). */
  private reading: Entry[] | null = null;
  /** The view is closed: nothing that comes back from a read or a timer draws any more. */
  private closed = false;
  private renderTries = 0;
  /** Moves with every drawing of the list: a read that comes back for an older one draws nothing. */
  private listToken = 0;
  /** Rounds of reading before the next page is drawn (at most three, then it is drawn as it is). */
  private readTries = 0;
  private pinTries = 0;
  private observer: IntersectionObserver | null = null;
  /** The selected entry (1.9.0, decision 5): its path; null: the first entry the list shows. Context's Entry shows it. */
  private selected: string | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: JournalPlugin) { super(leaf); }

  override getViewType() { return VIEW_TYPE; }
  override getDisplayText() { return 'Journal'; }
  override getIcon() { return 'book-heart'; }

  override async onOpen() {
    this.contentEl.addClass('icor-journal');
    this.contentEl.setAttr('data-ink-plugin', 'icor-for-life-journal');
    this.plugin.paint(this.contentEl);
    this.renderSkeleton();
    this.registerDomEvent(this.contentEl, 'scroll', () => this.followScroll(), { passive: true });
    // the view's keys work while the journal is the active tab (Obsidian pushes a view's scope then)
    this.scope = new Scope(this.app.scope);
    for (const k of ['w', 'n']) this.scope.register([], k, (ev) => this.onKey(ev));
    await this.reload();
  }

  override async onClose() { this.closed = true; this.observer?.disconnect(); this.observer = null; this.offRead?.(); this.offRead = null; this.plugin.setFocusDay(null); this.contentEl.empty(); }

  /** The day shown, for a link that opens the journal at a day: `{ day: 'YYYY-MM-DD' }` shows that day's entries,
   *  `{ day: null }` every day (0.6.0; ICOR Objects opens it so from a journal entry's date badge). */
  override getState(): Record<string, unknown> { return { ...super.getState(), day: this.day }; }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const day = (state as { day?: unknown } | null)?.day;
    if (day === null || (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day))) {
      this.day = day;
      this.drawn = 0;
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

  /** The view's keys, shown on its buttons: W writes about the prompt, N starts a new entry (not while typing). */
  onKey(ev: KeyboardEvent): boolean {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.isComposing) return true;
    const t = ev.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return true;   // typing: let it through
    const k = ev.key.toLowerCase();
    if (k === 'w' && this.plugin.options.showPrompt) { this.plugin.newEntry(this.prompt(), 'list'); return false; }
    if (k === 'n') { this.plugin.newEntry(null, 'list'); return false; }
    return true;
  }

  /** The prompt shown now. */
  prompt(): string { return promptFor(new Date(), this.promptShift); }

  /** Called by the plugin when an entry changes. */
  readonly refresh = debounce(() => { void this.reload(); }, 250, true);

  /** 1.16.0 (ICOR-83): the entries come from the store's index, sorted from their metadata; only the cards about to be
   *  drawn (the first page, or as many as were drawn, and Pinned) are read before the page shows. The rest are read in
   *  idle moments; the word count and the search take them in as they come. */
  private async reload() {
    const store = this.plugin.store;
    this.entries = store.list();
    const first = this.visible().slice(0, firstCount(Number.MAX_SAFE_INTEGER, this.drawn));
    await store.ensure([...first, ...(this.filter !== 'pinned' ? this.entries.filter((e) => e.pinned) : [])]);
    if (this.closed) return;
    this.entries = store.list();   // the index may have moved on while the cards were read
    this.loaded = true;
    this.render();
    if (!this.offRead) this.offRead = store.onRead(() => this.readMore());
    void store.readRest();
  }

  /** Some more entries were read in the background: the year's words, once known, and a search's hits take them in. */
  private offRead: (() => void) | null = null;
  private readMore() {
    if (!this.loaded || this.closed) return;
    if (this.statusEl && this.statusWords === null) this.drawStatus();
    if (this.query.trim() && this.plugin.store.allRead()) this.renderList(this.drawn);
  }

  /* ─── shape first ─────────────────────────────────────────────────────── */
  private renderSkeleton() {
    const root = this.contentEl;
    root.empty();
    const shell = root.createDiv({ cls: 'icj-shell is-loading' });
    shell.createDiv({ cls: 'icj-skel icj-skel--head' });
    shell.createDiv({ cls: 'icj-skel icj-skel--status' });
    for (let i = 0; i < 3; i++) shell.createDiv({ cls: 'icj-skel icj-skel--card' });
  }

  /* ─── the page ────────────────────────────────────────────────────────── */
  private render() {
    if (!this.loaded || this.closed) return;
    // the cards about to be drawn (as many as are drawn now, at least a page, and Pinned) are read first; until then the
    // page stays as it is, so nothing goes blank and the scroll stays where it was. At most three rounds, each after a timer.
    const store = this.plugin.store;
    const need = store.current([
      ...this.visible().slice(0, firstCount(Number.MAX_SAFE_INTEGER, this.drawn)),
      ...(this.filter !== 'pinned' ? this.entries.filter((e) => e.pinned) : []),
    ]);
    if (this.renderTries < 3 && need.some((e) => !store.isRead(e))) {
      this.renderTries++;
      void store.ensure(need).then(() => later(() => this.render()));
      return;
    }
    this.renderTries = 0;
    const scroll = this.contentEl.scrollTop;
    const root = this.contentEl;
    root.empty();
    const shell = root.createDiv({ cls: 'icj-shell' });

    const head = shell.createDiv({ cls: 'icj-head' });
    const titles = head.createDiv({ cls: 'icj-head__titles' });
    titles.createEl('h1', { cls: 'icj-head__title ik-title', text: 'Journal' });
    this.renderStatus(titles);
    const tools = head.createDiv({ cls: 'icj-head__tools' });
    this.iconButton(tools, 'calendar-days', this.calendarOpen ? 'Hide the calendar' : 'Show the calendar', () => {
      this.calendarOpen = !this.calendarOpen; this.render();
    }).toggleClass('is-on', this.calendarOpen);
    this.iconButton(tools, 'plus', 'New entry (N)', () => this.plugin.newEntry(null, 'list'));

    if (this.filter !== 'pinned') this.renderPinned(shell);
    // the prompt is the view's one focus (INKLINER, 1.3.1): it comes first; the streak is one status line under the title (INKLINERL, 1.6.0)
    if (this.plugin.options.showPrompt) this.renderPrompt(shell);
    this.renderToolbar(shell);
    if (this.calendarOpen) this.renderCalendar(shell);
    this.listEl = shell.createDiv({ cls: 'icj-list' });
    // the keyboard walks every entry: a card near the end of what is drawn draws the next page
    this.listEl.addEventListener('focusin', (ev) => {
      const card = (ev.target as HTMLElement | null)?.closest?.('.icj-card');
      if (!card) return;
      const i = this.shownList.findIndex((e) => e.file.path === (card as HTMLElement).dataset.path);
      if (nearEnd(i, this.drawn, this.shownList.length)) this.drawMore();
    });
    this.renderList(this.drawn);
    this.plugin.parts?.entry.refresh();   // the selection may have changed with the list (1.9.0)
    window.requestAnimationFrame(() => this.followScroll());
    root.scrollTop = scroll;
  }

  /* ─── pinned: front and centre, the first thing under the title, whatever the filter ─── */
  private renderPinned(parent: HTMLElement) {
    const store = this.plugin.store;
    const pinned = store.current(this.entries.filter((e) => e.pinned));
    if (!pinned.length) return;
    // a pinned entry not read yet (the index was built again): read, then drawn again; at most a few rounds
    if (this.pinTries < 3 && pinned.some((e) => !store.isRead(e))) {
      this.pinTries++;
      void store.ensure(pinned).then(() => later(() => { if (!this.closed) this.render(); }));
    } else this.pinTries = 0;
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

  /* ─── the status line: the streak, this year (INKLINERL, 1.6.0: one line instead of the four-number card) ─── */
  private statusEl: HTMLElement | null = null;
  /** The year's words the status line shows; null: not known yet (some of the year's entries are still being read). */
  private statusWords: number | null = null;
  private renderStatus(parent: HTMLElement) {
    this.statusEl = parent.createDiv({ cls: 'icj-status' });
    this.drawStatus();
  }

  private drawStatus() {
    const line = this.statusEl;
    if (!line) return;
    line.empty();
    const today = new Date();
    const days = new Set(this.entries.map((e) => e.day));
    const year = String(today.getFullYear());
    const thisYear = this.entries.filter((e) => e.day.startsWith(year));
    // 1.16.0: the words are counted from the files, read in idle moments; until the year's are in, the line leaves them out
    const words = this.plugin.store.wordsIn(thisYear);
    this.statusWords = words;
    const run = streak(days, today);
    const best = longestStreak(days);
    const parts: string[] = [thisYear.length === 1 ? `1 entry in ${year}` : `${fmtNum.format(thisYear.length)} entries in ${year}`];
    if (words) parts.push(words === 1 ? '1 word' : `${fmtNum.format(words)} words`);
    if (best > 1 && best > run) parts.push(`longest streak ${fmtNum.format(best)} days`);
    // the streak leads in the text colour; the rest in text-2, a middle dot between (drawn by CSS, so it is not read out)
    if (run > 0) line.createSpan({ cls: 'icj-status__lead', text: run === 1 ? '1 day streak' : `${fmtNum.format(run)} day streak` });
    for (const t of parts) line.createSpan({ text: t });
  }

  /* ─── a prompt for today ──────────────────────────────────────────────── */
  private renderPrompt(parent: HTMLElement) {
    const text = this.prompt();
    const card = parent.createDiv({ cls: 'icj-prompt' });
    const top = card.createDiv({ cls: 'icj-prompt__top' });
    // 1.13.0 (ICOR-78): the sparkle only ever means the AI, so the prompt has its own glyph
    setIcon(top.createSpan({ cls: 'icj-prompt__icon' }), 'quote');
    top.createSpan({ cls: 'icj-prompt__eyebrow', text: 'A prompt for today' });
    card.createDiv({ cls: 'icj-prompt__text', text });
    const row = card.createDiv({ cls: 'icj-prompt__row' });
    // calm, not the accent (INKLINER, 1.2.0): the key it shows makes it the primary action
    const write = row.createEl('button', { cls: 'ik-btn icj-prompt__write', attr: { type: 'button', 'aria-keyshortcuts': 'W' } });
    write.createSpan({ text: 'Write about it' });
    write.createSpan({ cls: 'ik-key', text: 'W' });
    write.addEventListener('click', () => this.plugin.newEntry(text, 'list'));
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
    input.addEventListener('input', () => {
      this.query = input.value;
      this.renderList(0);
      this.plugin.parts?.entry.refresh();
      // 1.16.0: a search reaches into every entry's words: what is not read yet is read now, without waiting for idle
      // moments, and the list is drawn again once it is in
      const store = this.plugin.store;
      if (this.query.trim() && !store.allRead()) void store.readRest(true);
    });

    // 1.10.0 (ICOR-70): the kit's one segmented control, a radiogroup of words and quiet counts; it scrolls sideways
    // when the pane is narrow. One Tab stop, the arrows choose.
    const kinds: Array<[Filter, string]> = [['all', 'All'], ['pinned', 'Pinned'], ...JOURNAL_TYPES.map((t): [Filter, string] => [t, TYPE_INFO[t].label]), ['photos', 'Photos']];
    const options = kinds.map(([f, label]) => ({ value: f, label, count: this.entries.filter((e) => matchesKind(e, f)).length, cls: 'icj-chip' })).filter((o) => o.value === 'all' || o.count > 0);
    segmentedControl(bar, {
      id: 'icj-filters', label: 'Show', role: 'radiogroup', scroll: true, cls: 'icj-filters', value: this.filter, options,
      onChange: (f) => { this.filter = f as Filter; this.drawn = 0; this.render(); },
    });

    if (this.day) {
      const d = this.entries.find((e) => e.day === this.day)?.date ?? parseDay(this.day) ?? new Date();
      const pill = bar.createDiv({ cls: 'icj-daypill ik-chip' });
      pill.createSpan({ text: dayWords(d) });
      const x = pill.createEl('button', { cls: 'icj-daypill__x ik-icon-btn', attr: { type: 'button', 'aria-label': 'Show every day' } });
      setIcon(x, 'x');
      x.addEventListener('click', () => { this.day = null; this.drawn = 0; this.render(); });
    }
  }

  /** The entries the list shows: the search and the filters work on every entry, not on the drawn cards. */
  private visible(): Entry[] { return filterEntries(this.entries, { filter: this.filter, day: this.day, query: this.query }); }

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
        const cell = grid.createEl('button', { cls: 'icj-cal__cell', attr: { type: 'button', 'aria-label': `${dayWords(d)}: ${n === 1 ? '1 entry' : `${n} entries`}` } });
        cell.createSpan({ cls: 'icj-cal__num', text: String(d.getDate()) });
        if (n) cell.createSpan({ cls: 'icj-cal__dot' });
        cell.toggleClass('has-entries', n > 0);
        cell.toggleClass('is-today', k === today);
        cell.toggleClass('is-on', k === this.day);
        if (n) cell.addEventListener('click', () => { this.day = this.day === k ? null : k; this.drawn = 0; this.render(); });
        else cell.disabled = true;
      }
    }
  }

  /* ─── the entries ─────────────────────────────────────────────────────── */
  /** The list, a page at a time (1.8.2): the first page (or as many cards as `keep`), then one more page each time
   *  the end of what is drawn comes within reach of the scroll, so opening the tab lays out a page, not every entry. */
  private renderList(keep = 0, tries = 0) {
    const list = this.listEl;
    if (!list || this.closed) return;
    // 1.16.0 (ICOR-83): the cards to draw are read first (each file once); until then the list stays as it was. The
    // entries are taken as the index has them now (the list held may have older copies). However the reads go, this
    // draws after at most three rounds, each after a timer, so it can never spin.
    const IO = (window as unknown as { IntersectionObserver?: typeof IntersectionObserver }).IntersectionObserver;
    const store = this.plugin.store;
    const shown = store.current(this.visible());
    const first = shown.slice(0, IO ? firstCount(shown.length, keep) : shown.length);
    const token = ++this.listToken;
    if (tries < 3 && first.some((e) => !store.isRead(e))) {
      void store.ensure(first).then(() => later(() => { if (!this.closed && token === this.listToken && this.listEl === list) this.renderList(keep, tries + 1); }));
      return;
    }
    this.observer?.disconnect();
    this.observer = null;
    this.sentinel = null;
    this.readTries = 0;
    list.empty();
    this.shownList = shown;
    this.drawn = 0;
    this.month = '';
    this.group = null;
    if (!this.entries.length) return this.renderEmpty(list, 'Your journal is empty', 'Write your first entry: a thought, a note, a conversation or a milestone. It is saved as a note you own, in your journal folder.', true);
    if (!this.shownList.length) return this.renderEmpty(list, 'Nothing matches', 'Try other words, or show every entry.', false);
    // no IntersectionObserver (an old phone): every card at once, as before
    this.drawTo(IO ? firstCount(this.shownList.length, keep) : this.shownList.length);
    if (!IO || this.drawn >= this.shownList.length) return;
    this.sentinel = list.createDiv({ cls: 'icj-more', attr: { 'aria-hidden': 'true' } });
    this.observer = new IO((seen) => { if (seen.some((s) => s.isIntersecting)) this.drawMore(); }, { root: this.contentEl, rootMargin: '0px 0px 1200px 0px' });
    this.observer.observe(this.sentinel);
  }

  /** One more page of cards, in place, below the ones drawn. Their entries are read first when they are not yet (they
   *  usually are: the rest are read in idle moments). */
  drawMore() {
    if (this.closed || !this.listEl || this.drawn >= this.shownList.length) return;
    const store = this.plugin.store;
    const next = store.current(this.shownList.slice(this.drawn, nextCount(this.shownList.length, this.drawn)));
    this.shownList.splice(this.drawn, next.length, ...next);
    if (next.some((e) => !store.isRead(e)) && this.readTries < 3) {
      if (this.reading === this.shownList) return;
      const list = this.shownList;
      this.reading = list;
      this.readTries++;
      // once read, the next page of the list now shown is drawn, and its end is looked at again (it may still be in reach)
      void store.ensure(next).finally(() => later(() => {
        if (this.reading === list) this.reading = null;
        if (!this.closed && this.shownList === list) this.drawMore();
      }));
      return;
    }
    this.readTries = 0;
    const s = this.sentinel;
    s?.remove();
    this.drawTo(nextCount(this.shownList.length, this.drawn));
    if (!s) return;
    if (this.drawn >= this.shownList.length) { this.observer?.disconnect(); this.observer = null; this.sentinel = null; return; }
    this.listEl.appendChild(s);   // last again; observed anew, so a page that still leaves it in reach draws the next
    this.observer?.unobserve(s);
    this.observer?.observe(s);
  }

  private drawTo(n: number) {
    const list = this.listEl;
    if (!list) return;
    for (; this.drawn < n; this.drawn++) {
      const e = this.shownList[this.drawn] as Entry;
      const m = e.day.slice(0, 7);
      if (m !== this.month || !this.group) {
        this.month = m;
        const sec = list.createEl('section', { cls: 'icj-month' });
        sec.createEl('h2', { cls: 'icj-month__title ik-section-head', text: fmtMonth.format(e.date) });
        this.group = sec.createDiv({ cls: 'icj-month__cards' });
      }
      this.renderCard(this.group, e);
    }
  }

  private renderEmpty(parent: HTMLElement, title: string, text: string, write: boolean) {
    const box = parent.createDiv({ cls: 'icj-empty ik-empty' });
    setIcon(box.createDiv({ cls: 'icj-empty__icon ik-empty__icon' }), 'book-heart');
    box.createDiv({ cls: 'icj-empty__title ik-empty__title', text: title });
    box.createDiv({ cls: 'icj-empty__text', text });
    if (write) {
      const b = box.createEl('button', { cls: 'ik-btn', attr: { type: 'button', 'aria-keyshortcuts': 'N' } });
      b.createSpan({ text: 'Write your first entry' });
      b.createSpan({ cls: 'ik-key', text: 'N' });
      b.addEventListener('click', () => this.plugin.newEntry(null, 'list'));
    }
    else box.createEl('button', { cls: 'ik-btn', text: 'Show every entry', attr: { type: 'button' } }).addEventListener('click', () => { this.query = ''; this.filter = 'all'; this.day = null; this.drawn = 0; this.render(); });
  }

  private renderCard(parent: HTMLElement, e: Entry, inPinned = false) {
    // a pinned card is not a day in the scroll: only the list's cards carry data-day (On this day follows them)
    const attr: Record<string, string> = { tabindex: '0', 'data-type': e.type ?? 'none', 'data-path': e.file.path };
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
    body.createEl('h3', { cls: 'icj-card__title', text: e.title });
    if (e.preview) body.createEl('p', { cls: 'icj-card__text', text: e.preview });
    // 1.13.0 (ICOR-78): the entry is already a card, so the AI's part is one quiet line under the excerpt, no card in a card
    if (e.aix) {
      const ai = body.createDiv({ cls: 'icj-card__aix' });
      aixGlyph(ai);
      ai.createSpan({ cls: 'icj-card__aix-k', text: 'AI expansion' });
      ai.createSpan({ cls: 'icj-card__aix-ex', text: e.aix });
    }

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
    foot.createSpan({ cls: 'icj-card__date', text: dayWords(e.date) });
    const meta = [e.words ? `${fmtNum.format(e.words)} words` : '', e.mood ?? '', e.format && e.format !== 'text' ? e.format : ''].filter(Boolean).join(' · ');
    if (meta) foot.createSpan({ cls: 'icj-card__meta', text: meta });
    // the pin, by mouse: on every card, lit while the entry is pinned
    const pin = foot.createEl('button', { cls: 'icj-card__pin clickable-icon', attr: {
      type: 'button', 'aria-label': e.pinned ? 'Unpin from the journal' : 'Pin to the top of the journal', 'aria-pressed': String(e.pinned),
    } });
    pin.toggleClass('is-on', e.pinned);
    setIcon(pin, 'pin');
    pin.addEventListener('click', (ev) => { ev.stopPropagation(); void this.plugin.togglePin(e.file, !e.pinned); });
    pin.addEventListener('keydown', (ev) => ev.stopPropagation());
    const more = foot.createEl('button', { cls: 'icj-card__more clickable-icon', attr: { type: 'button', 'aria-label': 'More' } });
    setIcon(more, 'more-horizontal');
    more.addEventListener('click', (ev) => { ev.stopPropagation(); this.cardMenu(e.file, ev); });
    more.addEventListener('keydown', (ev) => ev.stopPropagation());

    // 1.9.0 (ICOR-71, decision 5): a click, ↵ or Space selects the entry and shows it in Context; the arrows move the
    // selection (Context follows only while it is showing); a double-click, ⌘↵ or ⌘-click opens the entry's note.
    // On a phone a tap or ↵ opens the entry's page, as before.
    card.toggleClass('is-selected', this.isSelected(e));
    if (this.isSelected(e)) card.setAttr('aria-current', 'true');
    card.addEventListener('click', (ev) => this.gesture(e, ev.metaKey || ev.ctrlKey ? 'mod-click' : Platform.isMobile ? 'tap' : 'click', ev));
    card.addEventListener('dblclick', (ev) => this.gesture(e, 'dblclick', ev));
    card.addEventListener('keydown', (ev) => {
      if (ev.target !== card) return;
      const mod = ev.metaKey || ev.ctrlKey;
      if (ev.key === 'Enter') { ev.preventDefault(); this.gesture(e, mod ? 'mod-enter' : 'enter', ev); return; }
      if (ev.key === ' ' && !mod) { ev.preventDefault(); this.gesture(e, 'space', ev); return; }
      if (!mod && !ev.altKey && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Home' || ev.key === 'End')) { ev.preventDefault(); this.step(card, ev.key); }
    });
    card.addEventListener('contextmenu', (ev) => { ev.preventDefault(); this.cardMenu(e.file, ev); });
  }

  /* ─── selection (1.9.0) ───────────────────────────────────────────────── */
  private isSelected(e: Entry): boolean { return e.file.path === this.selectedEntry()?.file.path; }

  /** The selected entry: the one picked, else the first the list shows (a list view always has a selection). */
  selectedEntry(): Entry | null {
    const picked = this.selected ? this.plugin.store.get(this.selected) ?? undefined : undefined;
    return picked ?? this.visible()[0] ?? null;
  }

  /** What a gesture on a card does (context-logic.ts's selectAction): open the note, or select and show it in Context. */
  gesture(e: Entry, trigger: SelectTrigger, ev?: MouseEvent | KeyboardEvent) {
    const act = selectAction(trigger, Platform.isMobile);
    if (act === 'open') { this.openEntry(e, ev); return; }
    this.select(e.file.path);
    this.plugin.parts?.entry.show({ open: act === 'show', title: e.title });
  }

  /** Selects an entry: its cards wear the selection at once, without drawing the list again. */
  select(path: string) {
    this.selected = path;
    for (const c of Array.from(this.contentEl.querySelectorAll?.<HTMLElement>('.icj-card') ?? [])) {
      const on = c.dataset.path === path;
      c.toggleClass('is-selected', on);
      if (on) c.setAttr('aria-current', 'true'); else c.removeAttribute('aria-current');
    }
  }

  /** The arrows: the next or previous card takes the focus and the selection; Context follows, never opens. */
  private step(from: HTMLElement, key: string) {
    const cards = Array.from(this.listEl?.querySelectorAll?.<HTMLElement>('.icj-card') ?? []);
    const at = stepCard(cards.indexOf(from), cards.length, key);
    const to = cards[at];
    if (!to || to === from) return;
    const e = this.entries.find((x) => x.file.path === to.dataset.path);
    if (!e) return;
    to.focus({ preventScroll: true });
    to.scrollIntoView?.({ block: 'nearest' });
    this.gesture(e, 'arrow');
  }

  /** Opens the entry's note, as the cards always did: a tab (or this one), ⌘ to the right. */
  private openEntry(e: Entry, ev?: MouseEvent | KeyboardEvent) {
    const split = !!ev && (ev.metaKey || ev.ctrlKey);
    void this.app.workspace.getLeaf(split ? 'split' : this.plugin.options.openIn === 'tab' && !Platform.isPhone ? 'tab' : false).openFile(e.file);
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
