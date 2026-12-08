/* The Journal's parts of Context (1.9.0, ICOR-71), drawn with the ICOR kit's rows (src/icor-kit/daily.ts) into the
 * right sidebar's Context tab (src/icor-kit/context.ts). The kit draws the host, the segment bar, the pin, the keys
 * and the foot; this file draws the parts. The choices (which entries, in what order) are in context-logic.ts.
 *
 *   On this day   the On this day view (past.ts) as a part: the same date in earlier years, "Something from before",
 *                 Show me another. It replaces the old right-sidebar tab: the host closes that tab once this is here.
 *   Entry         the entry selected in the journal: its people, projects, what it is about, its other links, words. */
import { Platform, TFile, setIcon } from 'obsidian';
import type JournalPlugin from './main';
import type { Entry } from './store';
import { JournalView } from './view';
import { contextPart, kitGroup, kitNote, kitRow, type ContextCtx, type ContextPartHandle } from './icor-kit';
import { PARTS, entryFacts, kicker, onThisDayStatus, sameDateEarlierYears, somethingFromBefore, yearsAgo } from './context-logic';
import { TYPE_INFO, dayWords, parseDay, photoAlt } from './text';

export interface JournalParts { onThisDay: ContextPartHandle; entry: ContextPartHandle }

const fmtNum = new Intl.NumberFormat();
/** One day's entries in the journal's order: the newest file first. */
const byWritten = (a: Entry, b: Entry) => b.file.stat.ctime - a.file.stat.ctime;
const wordsText = (n: number) => (n === 1 ? '1 word' : `${fmtNum.format(n)} words`);

/** Registers On this day and Entry with Context; the plugin refreshes them when entries change. */
export function startJournalContext(plugin: JournalPlugin): JournalParts {
  const app = plugin.app;
  let seed = 1;

  const openPath = (path: string, ev?: MouseEvent | KeyboardEvent) => {
    const file = app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const split = !!ev && (ev.metaKey || ev.ctrlKey);
    void app.workspace.getLeaf(split ? 'split' : Platform.isPhone ? false : 'tab').openFile(file);
  };
  /** A link as the entry writes it ("Brian", "Projects/Cabin dock rebuild"): its note, else nothing. */
  const fileOf = (link: string, from: string): TFile | null => {
    const f = app.metadataCache.getFirstLinkpathDest(link, from) ?? app.vault.getAbstractFileByPath(link);
    return f instanceof TFile ? f : null;
  };

  /** An entry as a card in the tree: its type and when on the first line (with its icon), title, a few lines, meta. */
  const card = (el: HTMLElement, e: Entry, id: string, top: string, meta?: string) => {
    const c = el.createDiv({ cls: 'icj-cx-card', attr: { role: 'treeitem', 'aria-level': '2', tabindex: '-1', 'data-row-id': id, 'data-path': e.file.path, 'data-hints': '↑↓:move;↵:open;esc:back' } });
    // 1.14.2 (6 Dec 2026: "on this day shows no embedded images, but it should to make it more engaging"): the
    // entry's first photo across the top of the card, 16:9, cropped to fill, loaded as it scrolls into view. A photo
    // that cannot load takes its frame with it; a card without a photo is drawn as before.
    if (e.image) {
      c.addClass('has-thumb');
      const frame = c.createDiv({ cls: 'icj-cx-card__thumb' });
      const img = frame.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: photoAlt(e.image), draggable: 'false' } });
      img.setAttribute('src', e.image); // after loading="lazy", so the photo waits until it scrolls into view
      img.addEventListener('error', () => { frame.remove(); c.removeClass('has-thumb'); }, { once: true });
    }
    const k = c.createDiv({ cls: 'icj-cx-card__kicker' });
    const ic = k.createSpan({ cls: 'icj-cx-card__icon', attr: { 'aria-hidden': 'true' } });
    setIconSafe(ic, e.type ? TYPE_INFO[e.type].icon : 'book-heart');
    k.createSpan({ text: top });
    c.createDiv({ cls: 'icj-cx-card__title', text: e.title });
    if (e.preview) c.createDiv({ cls: 'icj-cx-card__text', text: e.preview });
    if (meta) c.createDiv({ cls: 'icj-cx-card__meta', text: meta });
    c.addEventListener('click', (ev) => openPath(e.file.path, ev));
    c.addEventListener('icor-daily:key', (ev) => {
      if ((ev as CustomEvent<{ key: string }>).detail?.key !== 'enter') return;
      ev.preventDefault();
      openPath(e.file.path);
    });
    return c;
  };

  /** The day On this day looks back from: today, or the entry in view while the journal scrolls (the setting). */
  const anchor = (): { day: Date; following: boolean } => {
    const seen = plugin.options.pastMode === 'follow' ? plugin.focusDay : null;
    const d = seen ? parseDay(seen) : null;
    return d ? { day: d, following: true } : { day: new Date(), following: false };
  };

  // 1.16.0 (ICOR-83): from the store's index (the days, one day's entries, the entries oldest first); only the entries
  // shown are read, and only those not read before
  const renderOnThisDay = async (el: HTMLElement) => {
    const store = plugin.store;
    const { day, following } = anchor();
    if (!store.size()) {
      el.createDiv({ cls: 'icj-cx-status', text: onThisDayStatus(dayWords(day), following) });
      kitNote(el, 'Nothing written yet. What you write today shows here on this day next year.');
      return;
    }
    const hits = sameDateEarlierYears(day, store.days(), (d) => store.onDay(d).sort(byWritten));
    const before = somethingFromBefore(day, store.oldestFirst(), new Set(hits.map((h) => h.entry.file.path)), seed, 2, true);
    await store.ensure([...hits.map((h) => h.entry), ...before]);
    el.createDiv({ cls: 'icj-cx-status', text: onThisDayStatus(dayWords(day), following) });
    if (!hits.length) kitNote(el, 'Nothing written on this day in earlier years.');
    for (const h of hits) card(el, h.entry, `otd:${h.entry.file.path}`, kicker(h.entry.type, yearsAgo(h.years)), [dayWords(h.entry.date), h.entry.words ? wordsText(h.entry.words) : ''].filter(Boolean).join(' · '));
    if (!before.length) return;
    el.createDiv({ cls: 'icj-cx-head', text: 'Something from before', attr: { role: 'none' } });
    for (const e of before) card(el, e, `before:${e.file.path}`, kicker(e.type, dayWords(e.date)));
    kitRow(el, {
      id: 'journal:another',
      title: 'Show me another',
      glyph: { icon: 'shuffle' },
      kind: 'more',
      onOpen: () => { seed++; onThisDay.refresh(); },
      hints: '↑↓:move;↵:another;esc:back',
      description: 'Shows two other entries from before',
    });
  };

  /** The journal view Context follows (it is in front when this part is drawn), else the first open one. */
  const journalOf = (ctx: ContextCtx | null): JournalView | null => {
    if (ctx?.view instanceof JournalView) return ctx.view;
    for (const l of app.workspace.getLeavesOfType(PARTS.entry.views[0])) if (l.view instanceof JournalView) return l.view;
    return null;
  };

  const renderEntry = (el: HTMLElement, ctx: ContextCtx) => {
    const e = journalOf(ctx)?.selectedEntry() ?? null;
    if (!e) { kitNote(el, 'Select an entry in the journal: its people, projects and links show here.'); return; }
    const head = el.createDiv({ cls: 'icj-cx-entry', attr: { role: 'treeitem', 'aria-level': '2', tabindex: '-1', 'data-row-id': `entry:${e.file.path}`, 'data-landing': 'true', 'data-hints': '↑↓:move;↵:open;esc:back', 'aria-description': 'Opens the entry' } });
    const k = head.createDiv({ cls: 'icj-cx-card__kicker' });
    setIconSafe(k.createSpan({ cls: 'icj-cx-card__icon', attr: { 'aria-hidden': 'true' } }), e.type ? TYPE_INFO[e.type].icon : 'book-heart');
    k.createSpan({ text: [e.type ? TYPE_INFO[e.type].label : 'Entry', dayWords(e.date), e.words ? wordsText(e.words) : ''].filter(Boolean).join(' · ') });
    head.createDiv({ cls: 'icj-cx-entry__title', text: e.title });
    head.addEventListener('click', (ev) => openPath(e.file.path, ev));
    head.addEventListener('icor-daily:key', (ev) => { if ((ev as CustomEvent<{ key: string }>).detail?.key === 'enter') { ev.preventDefault(); openPath(e.file.path); } });

    const linked = Object.keys(app.metadataCache.resolvedLinks?.[e.file.path] ?? {}).filter((p) => p !== e.file.path && p.endsWith('.md'));
    const facts = entryFacts(e, linked);
    const group = (id: string, title: string, icon: string, names: string[]) => {
      if (!names.length) return;
      const g = kitGroup(el, { id: `journal-entry-${id}`, title, count: names.length });
      for (const n of names) {
        const f = fileOf(n, e.file.path);
        kitRow(g.rows, {
          id: `entry-${id}:${n}`,
          title: f?.basename ?? (n.split('/').pop() ?? n).replace(/\.md$/i, ''),
          glyph: { icon },
          kind: 'line',
          ...(f ? { path: f.path, onOpen: (ev: MouseEvent | KeyboardEvent) => openPath(f.path, ev), hints: '↑↓:move;↵:open;esc:back' } : { meta: 'no note yet', hints: '↑↓:move;esc:back' }),
        });
      }
    };
    group('people', 'People', 'user', facts.people);
    group('projects', 'Projects', 'folder-kanban', facts.projects);
    group('about', 'About', 'hash', facts.about);
    group('links', 'Links', 'link', facts.links);
    if (!facts.people.length && !facts.projects.length && !facts.about.length && !facts.links.length) kitNote(el, 'No people, projects or links in this entry yet.');
  };

  const onThisDay = contextPart(plugin, {
    ...PARTS.onThisDay, views: [...PARTS.onThisDay.views], replaces: [...PARTS.onThisDay.replaces],
    render: (el) => renderOnThisDay(el),
    title: () => 'On this day',
  });
  const entry = contextPart(plugin, {
    ...PARTS.entry, views: [...PARTS.entry.views],
    render: (el, ctx) => renderEntry(el, ctx),
    title: (ctx) => journalOf(ctx)?.selectedEntry()?.title ?? 'Entry',
  });
  return { onThisDay, entry };
}

function setIconSafe(el: HTMLElement, icon: string) { try { setIcon(el, icon); } catch { /* no icon */ } }
