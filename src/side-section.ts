/* The Journal's part of the daily page's side (1.8.0, ICOR-64): journal-today, drawn with the ICOR kit's side builders
 * (src/icor-kit/daily.ts). The kit draws the host, the part heads, the folded line, the dock, the keys and the commands;
 * this file draws only the rows. The choices (which entries, in what order, the count, On this day) are in side.ts. */
import { Platform, TFile, debounce } from 'obsidian';
import type JournalPlugin from './main';
import { dailySide, sideGroup, sideRow, todayKey, type SideCtx, type SideSection } from './icor-kit';
import {
  entriesWrittenElsewhere, entryDescription, onThisDay, onThisDayEntry, onThisDayText, summaryText, timeLabel,
  typeGlyph,
} from './side';
import { TYPE_INFO } from './text';

/** Registers journal-today with the side; refreshes it on journal changes (debounced) and when the day turns. */
export function startJournalSide(plugin: JournalPlugin): SideSection {
  const app = plugin.app;
  const side = dailySide(plugin);
  /** What the last render listed, per note: summary() reads it (the count is the rows'). */
  const listed = new Map<string, number>();
  /** Per daily note drawn: the journal entries it links or embeds (they are left out of its list), as one string. */
  const drawnLinks = new Map<string, string>();
  /** The days the side has shown entries of (the note's day, and its On this day). */
  const drawnDays = new Set<string>();
  const entryLinks = (path: string): string => Object.keys(app.metadataCache.resolvedLinks[path] ?? {}).filter((p) => !!plugin.store.get(p)).sort().join('\n');

  const open = (path: string, ev?: MouseEvent | KeyboardEvent) => {
    const file = app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const split = !!ev && (ev.metaKey || ev.ctrlKey);
    void app.workspace.getLeaf(split ? 'split' : Platform.isPhone ? false : 'tab').openFile(file);
  };

  const render = (host: HTMLElement, ctx: SideCtx) => {
    // 1.16.0 (ICOR-83): the day's entries from the store's index of entries by day; nothing else in the vault is looked at
    const linked = new Set(Object.keys(app.metadataCache.resolvedLinks[ctx.path] ?? {}));
    const list = entriesWrittenElsewhere(plugin.store.sideEntries(ctx.date), ctx.date, ctx.path, linked);
    listed.set(`${ctx.path}|${ctx.date}`, list.length);
    drawnLinks.set(ctx.path, entryLinks(ctx.path));
    drawnDays.add(ctx.date);
    // only the notes and days drawn lately are remembered (Context shows one note at a time)
    for (const m of [drawnLinks, listed] as Array<Map<string, unknown>>) while (m.size > 32) m.delete(m.keys().next().value as string);
    while (drawnDays.size > 64) drawnDays.delete(drawnDays.values().next().value as string);
    // 1.10.0 (ICOR-71 leftover): the Day part's Journal group has a head of its own, like Focus's To process and This
    // quarter: "Journal" and its count, foldable; its rows under it
    const el = sideGroup(host, { id: 'journal-today', title: 'Journal', count: list.length || '', ctx }).rows;
    for (const e of list) {
      sideRow(el, {
        id: `journal:${e.path}`,
        title: e.title,
        sub: e.type ? TYPE_INFO[e.type].label : undefined,
        glyph: { icon: typeGlyph(e.type) },
        kind: 'entry',
        meta: timeLabel(e.at) || undefined,
        path: e.path,
        onOpen: (ev) => open(e.path, ev),
        hints: '↑↓:move;↵:open;esc:back',
        description: entryDescription(e),
      });
    }
    sideRow(el, {
      id: 'journal:write',
      title: 'Write an entry',
      glyph: { icon: 'plus' },
      kind: 'add',
      onOpen: () => { void plugin.openNewEntry(ctx.isToday ? {} : { date: ctx.date }); },
      hints: '↑↓:move;↵:write;esc:back',
      description: ctx.isToday ? 'New journal entry for today' : 'New journal entry for this day',
    });
    const otd = onThisDay(ctx.date, plugin.store.days());
    const past = otd ? onThisDayEntry(plugin.store.sideEntries(otd.day), otd.day) : null;
    if (otd) drawnDays.add(otd.day);
    if (otd && past) {
      sideRow(el, {
        id: 'journal:on-this-day',
        title: onThisDayText(otd.year, past.title),
        glyph: { icon: 'history' },
        kind: 'more',
        path: past.path,
        onOpen: (ev) => open(past.path, ev),
        hints: '↑↓:move;↵:open;esc:back',
        description: 'Opens the entry',
      });
    }
  };

  const section = side.section({
    id: 'journal-today',
    part: 'journal',
    order: 10,
    owner: plugin.manifest.id,
    render,
    summary: (ctx) => {
      const t = summaryText(listed.get(`${ctx.path}|${ctx.date}`) ?? 0, ctx.isToday);
      return t ? [{ text: t, role: 'count' }] : [];
    },
  });

  // journal entries change (the store says which), or a daily note's links do: draw again, once things settle
  const refresh = debounce(() => section.refresh(), 400, true);
  plugin.register(plugin.store.onChange(() => refresh()));
  // an entry's title changed once it was read (its first heading): drawn again only when it is on a day the side shows
  plugin.register(plugin.store.onTitles((paths) => {
    if (paths.some((p) => { const e = plugin.store.get(p); return !!e && drawnDays.has(e.day); })) refresh();
  }));
  const touched = (f: unknown) => {
    if (!(f instanceof TFile) || f.extension !== 'md') return;
    if (side.dateOf(f.path)) refresh();
  };
  // the daily note's links are known once Obsidian has resolved them (an entry linked or embedded leaves the list).
  // 1.16.0 (ICOR-83): a save of a daily note draws the Day part again only when the entries it links changed, not at
  // every save while typing
  plugin.registerEvent(app.metadataCache.on('resolve', (f) => {
    if (!(f instanceof TFile) || !drawnLinks.has(f.path)) return;
    if (entryLinks(f.path) !== drawnLinks.get(f.path)) refresh();
  }));
  plugin.registerEvent(app.vault.on('delete', (f) => touched(f)));
  plugin.registerEvent(app.vault.on('rename', (f) => touched(f)));
  // the day turns: "today" moves, and On this day with it
  let day = todayKey();
  plugin.registerInterval(window.setInterval(() => { const d = todayKey(); if (d !== day) { day = d; section.refresh(); } }, 60_000));
  plugin.register(() => section.dispose());
  return section;
}
