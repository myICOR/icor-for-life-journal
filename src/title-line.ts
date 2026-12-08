import { App, MarkdownView, Menu, TFile, normalizePath, setIcon } from 'obsidian';
import { JOURNAL_TYPES, JournalType, TYPE_INFO, isJournalType, startLine, titleFromName } from './text';
import { dayOfEntry, renameTarget } from './create';
import { saveOpenEditors } from './pin';
import { isTemporaryName } from './icor-kit/fresh';

/* The title line of a journal entry, and the Kind row of a fresh one (1.12.0, ICOR-77, the design "Instant creation").

   A journal entry's file name is its date and a slug, so the words are kept in its `title` property, word for word.
   On journal entries Obsidian's inline title is hidden and the Journal draws its own title line from `title`
   (placeholder "What is it about?"), as Calm notes has the daily note's title drawn as one 22 px line. It is editable:
   on ↵ or on leaving it (blur, Tab, the tab closing), never mid-word, `title` is written and the file renamed to
   YYYY-MM-DD_<slug> (the date never changes; a taken name counts up with -2). ↵ moves the cursor under Original Text,
   Tab to the first property. An empty title leaves the name as it is.

   A fresh entry's Type (1.14.4: one quiet value with a menu, as ICOR Objects 1.22.0 draws a closed list; it was the four
   kinds as quiet words) sits inside Obsidian's own journal_type property row, in the kit's .ik-quiet-words holder; a
   click opens the menu, I, N, T, M or ←/→ change it at once. Once the entry has a title or words, the row is the plain
   property again. ICOR Objects leaves a journal_type row alone when it already holds .ik-quiet-words. */

export const TITLE_CLASS = 'icj-title-line';
export const TITLE_SELECTOR = `.${TITLE_CLASS}`;
export const TITLE_PLACEHOLDER = 'What is it about?';
export const KIND_CLASS = 'icj-kind-words';
/** The type a journal entry is until another is chosen (6 Dec 2026: default Note). */
export const DEFAULT_KIND: JournalType = 'note';
/** The kind a letter picks on the Kind row (I, N, T, M). Pure. */
export const kindForKey = (key: string): JournalType | null => JOURNAL_TYPES.find((t) => t[0] === key.toLowerCase() && key.length === 1) ?? null;
/** The kind ←/→ moves to, wrapping. Pure. */
export const kindStep = (now: JournalType, step: 1 | -1): JournalType => {
  const i = JOURNAL_TYPES.indexOf(now);
  return JOURNAL_TYPES[(i + step + JOURNAL_TYPES.length) % JOURNAL_TYPES.length] as JournalType;
};
/** What the Type row reads: the entry's value, or Note (the default, quiet) while it has none; a value not in the
 *  list (a hand-written one) reads as itself. Pure. */
export function kindShown(value: string): { text: string; chosen: boolean } {
  const v = value.trim();
  if (!v) return { text: TYPE_INFO[DEFAULT_KIND].label, chosen: false };
  return { text: isJournalType(v) ? TYPE_INFO[v].label : v, chosen: true };
}

/** The Type row (1.14.4, 6 Dec 2026, as ICOR Objects 1.22.0 draws a closed list): one quiet value and a small
 *  chevron, never a row of chips. A click, ↵, space or ↓ opens a menu of the four types with the chosen one checked;
 *  I, N, T, M pick one and ←/→ step through them without the menu. Picking the same value again writes nothing. */
/** Each Type button's menu opener, for the view's own capture listener (startTitleLines). */
export const kindOpeners = new WeakMap<HTMLElement, () => void>();

/** Whether a pointer event on `target` belongs to a Type button: the Journal takes it before anything inside Obsidian's
 *  properties does (ICOR Objects' option pickers listen on the properties block in the capture phase and would open
 *  their own list instead of this menu). Returns the button, or null. Pure. */
export function kindButtonAt(target: EventTarget | null): HTMLElement | null {
  const node = target as { closest?: (s: string) => HTMLElement | null; parentElement?: { closest?: (s: string) => HTMLElement | null } } | null;
  const el = node && typeof node.closest === 'function' ? node : node?.parentElement ?? null;
  return el && typeof el.closest === 'function' ? el.closest(`.${KIND_CLASS} .icj-choice`) : null;
}

export function kindButton(parent: HTMLElement, value: string, pick: (t: JournalType) => void): HTMLButtonElement {
  const shown = kindShown(value);
  const b = parent.createEl('button', {
    cls: `ik-choice icj-choice${shown.chosen ? '' : ' is-default'}`,
    attr: { type: 'button', 'aria-haspopup': 'menu', 'aria-label': `Type: ${shown.text}${shown.chosen ? '' : ' (not chosen yet)'}. Change` },
  });
  b.createSpan({ cls: 'icj-choice__t', text: shown.text });
  setIcon(b.createSpan({ cls: 'icj-choice__chev', attr: { 'aria-hidden': 'true' } }), 'chevron-down');
  const choose = (t: JournalType) => { if (t !== value) pick(t); };
  const open = () => {
    const menu = new Menu();
    for (const t of JOURNAL_TYPES) menu.addItem((i) => i.setTitle(TYPE_INFO[t].label).setChecked(t === value).onClick(() => choose(t)));
    const r = b.getBoundingClientRect();
    b.classList.add('is-open');
    menu.onHide(() => { b.classList.remove('is-open'); if (b.isConnected) b.focus(); });
    menu.showAtPosition({ x: r.left, y: r.bottom + 4, width: r.width, left: true }, b.ownerDocument);
  };
  kindOpeners.set(b, open);
  b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); open(); });
  b.addEventListener('mousedown', (ev) => ev.stopPropagation());
  b.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const now: JournalType = isJournalType(value) ? value : DEFAULT_KIND;
    if (ev.key === 'ArrowDown') { ev.preventDefault(); open(); return; }
    const next = ev.key === 'ArrowRight' ? kindStep(now, 1) : ev.key === 'ArrowLeft' ? kindStep(now, -1) : kindForKey(ev.key);
    if (!next) return;
    ev.preventDefault(); ev.stopPropagation();
    choose(next);
  });
  return b;
}
/** What the title line shows: the `title` property; nothing on an entry still under its temporary name; else its name
 *  made readable. Pure. */
export function shownTitle(fm: Record<string, unknown> | null | undefined, basename: string): string {
  if (fm && typeof fm.title === 'string' && fm.title.trim()) return fm.title.trim();
  if (isTemporaryName(basename)) return '';
  return titleFromName(basename);
}
/** The words of a title line as they are written: one line, spaces as typed inside, none at the ends. Pure. */
export const titleWords = (raw: string | null | undefined): string => String(raw ?? '').replace(/[\r\n\t]+/g, ' ').trim();

interface LineState { file: TFile; before: string; text: string; lines: HTMLElement[] }

export interface TitleLineHost {
  app: App;
  store: { isEntry(file: TFile): boolean };
  schemaHasTitle(): boolean;
  registerEvent(ref: never): void;
  register(cb: () => unknown): void;
}

export interface TitleLines {
  /** Draws (or takes away) the title line and the Kind row on every open markdown view. */
  sync(): void;
  /** Puts the cursor in the title line of the entry in `leaf`; resolves with it (null when there is none). */
  focus(leaf: { view?: unknown } | null | undefined): HTMLElement | null;
  /** The entry at `path` shows its Kind as quiet words until it is touched. */
  openKind(path: string): void;
}

export function startTitleLines(host: TitleLineHost): TitleLines {
  const app = host.app;
  const states = new Map<MarkdownView, LineState>();
  const kindOpen = new Set<string>();
  const committing = new Set<string>();
  const fmOf = (file: TFile): Record<string, unknown> | null => app.metadataCache.getFileCache(file)?.frontmatter ?? null;

  const commit = async (file: TFile, raw: string, before: string): Promise<void> => {
    const text = titleWords(raw);
    if (!text || text === before || committing.has(file.path)) return;
    committing.add(file.path);
    try {
      kindOpen.delete(file.path);
      const fm = fmOf(file);
      if (host.schemaHasTitle() || (fm && Object.prototype.hasOwnProperty.call(fm, 'title'))) {
        await saveOpenEditors(app, file);
        await app.fileManager.processFrontMatter(file, (f: Record<string, unknown>) => { f.title = text; });
      }
      const folder = file.parent?.path ?? '';
      const taken = (b: string) => !!app.vault.getAbstractFileByPath(normalizePath(`${folder}/${b}.${file.extension}`));
      const target = renameTarget(dayOfEntry(file.basename, fm?.date), text, file.basename, taken);
      if (target) await app.fileManager.renameFile(file, normalizePath(`${folder}/${target}.${file.extension}`));
      for (const s of states.values()) if (s.file === file) { s.before = text; s.text = text; }
    } finally { committing.delete(file.path); }
  };

  const editorTo = (view: MarkdownView) => {
    const ed = view.editor;
    if (!ed) return;
    ed.focus();
    ed.setCursor({ line: Math.min(startLine(ed.getValue()), ed.lastLine()), ch: 0 });
  };
  const firstProperty = (view: MarkdownView): HTMLElement | null =>
    view.containerEl.querySelector<HTMLElement>('.metadata-property .metadata-property-value input, .metadata-property .metadata-property-value [contenteditable="true"], .metadata-property .metadata-property-value button, .metadata-property .metadata-property-value [tabindex]');

  const makeLine = (view: MarkdownView, sizer: HTMLElement): HTMLElement => {
    const doc = sizer.ownerDocument;
    const el = sizer.createDiv({ cls: TITLE_CLASS });
    el.contentEditable = 'true';
    el.spellcheck = true;
    el.setAttribute('role', 'textbox');
    el.setAttribute('aria-label', 'Title');
    el.setAttribute('data-placeholder', TITLE_PLACEHOLDER);
    el.addEventListener('focus', () => { const s = states.get(view); if (s) s.text = s.before = titleWords(el.textContent); });
    el.addEventListener('input', () => {
      if (!titleWords(el.textContent)) el.textContent = '';
      const s = states.get(view);
      if (s) s.text = el.textContent ?? '';
    });
    el.addEventListener('paste', (ev: ClipboardEvent) => {
      ev.preventDefault();
      const words = (ev.clipboardData?.getData('text/plain') ?? '').replace(/[\r\n\t]+/g, ' ');
      const sel = doc.getSelection();
      if (!sel || !sel.rangeCount) return;
      const r = sel.getRangeAt(0);
      r.deleteContents();
      const t = doc.createTextNode(words);
      r.insertNode(t);
      r.setStartAfter(t); r.collapse(true);
      sel.removeAllRanges(); sel.addRange(r);
      el.dispatchEvent(new Event('input'));
    });
    const done = () => { const s = states.get(view); if (s) void commit(s.file, el.textContent ?? '', s.before); };
    el.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.isComposing) return;
      if (ev.key === 'Enter') { ev.preventDefault(); done(); editorTo(view); }
      else if (ev.key === 'Tab' && !ev.shiftKey) { ev.preventDefault(); done(); const p = firstProperty(view); if (p) p.focus(); else editorTo(view); }
    });
    el.addEventListener('blur', done);
    return el;
  };

  // the Type button's clicks, taken on the view before Obsidian's properties block and anything listening on it
  const claimed = new WeakSet<HTMLElement>();
  const claim = (root: HTMLElement) => {
    if (claimed.has(root)) return;
    claimed.add(root);
    const down = (ev: MouseEvent) => {
      const b = ev.button === 0 ? kindButtonAt(ev.target) : null;
      if (!b) return;
      ev.stopPropagation();
      ev.preventDefault();
      b.focus();
    };
    const click = (ev: MouseEvent) => {
      const b = ev.button === 0 ? kindButtonAt(ev.target) : null;
      if (!b) return;
      ev.stopPropagation();
      ev.preventDefault();
      kindOpeners.get(b)?.();
    };
    // focus on the button (a click, Tab, the menu closing) stays the button's: no other list opens over it
    const focus = (ev: FocusEvent) => { if (kindButtonAt(ev.target)) ev.stopPropagation(); };
    root.addEventListener('mousedown', down, true);
    root.addEventListener('click', click, true);
    root.addEventListener('focusin', focus, true);
    host.register(() => { root.removeEventListener('mousedown', down, true); root.removeEventListener('click', click, true); root.removeEventListener('focusin', focus, true); });
  };

  const drawKind = (view: MarkdownView, file: TFile) => {
    const root = view.containerEl;
    const row = root.querySelector<HTMLElement>('.metadata-property[data-property-key="journal_type"]');
    const show = kindOpen.has(file.path) && !!row;
    root.querySelectorAll<HTMLElement>(`.${KIND_CLASS}`).forEach((w) => { if (!show || !row?.contains(w)) { w.parentElement?.closest('.metadata-property')?.classList.remove('icj-kind-on'); w.remove(); } });
    if (!show || !row) return;
    const raw = fmOf(file)?.journal_type;
    const cur = typeof raw === 'string' ? raw.trim() : '';
    let box = row.querySelector<HTMLElement>(`.${KIND_CLASS}`);
    if (box && box.getAttribute('data-icj-sig') === cur) return;
    const hadFocus = !!box && box.contains(row.ownerDocument.activeElement);
    box?.remove();
    const value = row.querySelector<HTMLElement>('.metadata-property-value') ?? row;
    // the kit's quiet-words holder stays as the row's box (ICOR Objects draws no second value where it finds one)
    box = value.createDiv({ cls: `ik-quiet-words ${KIND_CLASS}`, attr: { 'data-icj-sig': cur } });
    const b = kindButton(box, cur, (t) => { void pick(file, t); });
    claim(root);
    row.classList.add('icj-kind-on');
    if (hadFocus) b.focus();
  };
  // the Journal's own write of the type is no word in the body: the entry stays fresh and the row stays the button
  const picking = new Set<string>();
  const pick = async (file: TFile, t: JournalType) => {
    picking.add(file.path);
    try { await app.fileManager.processFrontMatter(file, (f: Record<string, unknown>) => { f.journal_type = t; }); }
    finally { window.setTimeout(() => picking.delete(file.path), 250); }
  };

  const sync = () => {
    const seen = new Set<MarkdownView>();
    for (const leaf of app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      const root = view.containerEl;
      const file = view.file;
      const entry = !!file && host.store.isEntry(file);
      root.classList.toggle('icj-entry-view', entry);
      if (!file || !entry) { root.querySelectorAll(TITLE_SELECTOR).forEach((e) => e.remove()); continue; }
      seen.add(view);
      let s = states.get(view);
      if (s && s.file !== file) { if (titleWords(s.text) !== s.before) void commit(s.file, s.text, s.before); s = undefined; }
      const shown = shownTitle(fmOf(file), file.basename);
      if (!s) { s = { file, before: shown, text: shown, lines: [] }; states.set(view, s); }
      const doc = root.ownerDocument;
      const lines: HTMLElement[] = [];
      // the note's own sizers only: an embed inside the entry (a person's note in the AI's text) has a sizer of its own,
      // and the entry's title is never drawn into it (1.14.0)
      for (const sizer of Array.from(root.querySelectorAll<HTMLElement>('.cm-sizer, .markdown-preview-sizer')).filter((z) => !z.closest('.markdown-embed, .internal-embed'))) {
        let line = sizer.querySelector<HTMLElement>(`:scope > ${TITLE_SELECTOR}`);
        if (!line) {
          line = makeLine(view, sizer);
          const inline = sizer.querySelector<HTMLElement>(':scope > .inline-title');
          if (inline) inline.insertAdjacentElement('afterend', line);
          else sizer.insertBefore(line, sizer.firstChild);
        }
        if (doc.activeElement !== line && titleWords(line.textContent) !== shown) line.textContent = shown;
        lines.push(line);
      }
      s.lines = lines;
      if (doc.activeElement && !lines.includes(doc.activeElement as HTMLElement)) { s.before = shown; s.text = shown; }
      drawKind(view, file);
    }
    for (const [view, s] of states) {
      if (seen.has(view)) continue;
      // the tab closed (or shows something else) with words not committed: commit them now
      if (titleWords(s.text) !== s.before) void commit(s.file, s.text, s.before);
      states.delete(view);
    }
    // a fresh entry no tab shows any more is no longer fresh to draw
    for (const p of [...kindOpen]) if (![...states.values()].some((s) => s.file.path === p)) kindOpen.delete(p);
  };

  let timer: number | null = null;
  const later = () => { if (timer !== null) window.clearTimeout(timer); timer = window.setTimeout(() => { timer = null; sync(); }, 30); };
  host.registerEvent(app.workspace.on('layout-change', later) as never);
  host.registerEvent(app.workspace.on('file-open', later) as never);
  host.registerEvent(app.workspace.on('active-leaf-change', later) as never);
  host.registerEvent(app.metadataCache.on('changed', later) as never);
  host.registerEvent(app.vault.on('rename', (f, old) => {
    if (kindOpen.delete(old) && f instanceof TFile) kindOpen.add(f.path);
    later();
  }) as never);
  // a word in the body: the entry is touched, Kind is the plain property again
  host.registerEvent(app.workspace.on('editor-change', (_ed, info) => {
    const p = info?.file?.path;
    if (p && !picking.has(p) && kindOpen.delete(p)) later();
  }) as never);
  host.register(() => {
    if (timer !== null) window.clearTimeout(timer);
    for (const view of states.keys()) { view.containerEl.classList.remove('icj-entry-view'); view.containerEl.querySelectorAll(`${TITLE_SELECTOR}, .${KIND_CLASS}`).forEach((e) => e.remove()); view.containerEl.querySelectorAll('.icj-kind-on').forEach((e) => e.classList.remove('icj-kind-on')); }
    states.clear();
  });

  return {
    sync,
    openKind: (path) => { kindOpen.add(path); },
    focus: (leaf) => {
      const view = leaf?.view;
      if (!(view instanceof MarkdownView)) return null;
      sync();
      const lines = Array.from(view.containerEl.querySelectorAll<HTMLElement>(TITLE_SELECTOR));
      const line = lines.find((l) => l.offsetParent !== null) ?? lines[0] ?? null;
      if (!line) return null;
      line.focus();
      const doc = line.ownerDocument, sel = doc.getSelection();
      if (sel) { const r = doc.createRange(); r.selectNodeContents(line); r.collapse(false); sel.removeAllRanges(); sel.addRange(r); }
      return line;
    },
  };
}
