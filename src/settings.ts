/* The Journal's settings page (1.5.0), drawn with the ICOR kit (kit 1.1.1): the header, Start here (the prompt, the
 * week, On this day), Opening, and the folded Advanced last (the folder new entries go to). Every word a member reads
 * is in COPY, so the tests hold it to the INKLINER rules: a label of two to four words, a subline of one line (at most
 * 70 characters), an "i" of at most 240, and no jargon outside Advanced.
 *
 * No Obsidian import: the settings tab (main.ts) hands the kit Obsidian's classes through useObsidian, so the tests
 * draw this page in plain Node. Drawn through the element (el.doc, el.win), never the global document or window. */
import { advanced, contextSettingRow, folderPicker, group, header, segmented, setRow, settingsPage, toggleRow, type RowOptions, type SearchRow } from './icor-kit';

/** The settings this page shows, by the keys data.json keeps them under (unchanged since 1.4). */
export interface PageSettings {
  folder: string;
  mondayFirst: boolean;
  showPrompt: boolean;
  openIn: 'tab' | 'same';
  openOnStart: boolean;
  pastMode: 'today' | 'follow';
}

export const COPY = {
  head: { title: 'Journal', lede: 'Your journal, by day and by month.' },
  prompt: { name: 'Show a prompt for today', sub: 'A question to write about, above your entries.' },
  monday: { name: 'Week starts on Monday', sub: 'Off: the week starts on Sunday, in the calendar and the week row.' },
  past: {
    name: 'On this day',
    sub: 'What you wrote on this date in earlier years, in Context.',
    info: 'From today looks back from today\'s date. From the entry I\'m reading follows the entry in view as you scroll the journal.',
  },
  newTab: { name: 'Open entries in a tab', sub: 'Keeps the journal open beside the entry you read or write.' },
  onStart: { name: 'Open on start', sub: 'Opens the journal when Obsidian starts.' },
  folder: {
    name: 'Use another folder',
    sub: 'Where new entries go, in year and month folders.',
    info: 'By default your vault\'s structure names the journal folder, so you never need to set it. Journal entries elsewhere in the vault show in the journal too.',
  },
} as const satisfies Record<string, RowOptions | { title: string; lede: string }>;

/** On this day's two choices (J2), by the values data.json keeps. */
export const PAST_OPTIONS: Array<[PageSettings['pastMode'], string]> = [['today', 'From today'], ['follow', 'From the entry I\'m reading']];
/** The kit's shared row's name (kit 1.7.0, contextSettingRow), for the settings search. */
export const CONTEXT_ROW = 'Open the sidebar when I select something';
export const ADVANCED_SUB = 'The folder new entries go to';

export const LINKS = [
  { label: 'How it works', href: 'https://myicor.com/obsidian' },
  { label: 'What\'s new', href: 'https://github.com/myICOR/icor-for-life-journal/releases' },
];

/** Every setting the page shows, as Obsidian 1.13+'s settings search lists it (kit 1.1.4, searchableSettings): the same
 *  names and sublines as the page, with the control Obsidian draws in a result. The folder stays on the page. */
export function searchRows(): SearchRow[] {
  return [
    { ...COPY.prompt, control: { type: 'toggle', key: 'showPrompt' } },
    { ...COPY.monday, control: { type: 'toggle', key: 'mondayFirst' } },
    { ...COPY.past, control: { type: 'dropdown', key: 'pastMode', options: Object.fromEntries(PAST_OPTIONS) } },
    { ...COPY.newTab, control: { type: 'toggle', key: 'openIn' } },
    { ...COPY.onStart, control: { type: 'toggle', key: 'openOnStart' } },
    // the kit's shared row (one value for every ICOR plugin, kept by the kit): found by the search, set on the page
    { name: CONTEXT_ROW },
    COPY.folder,
  ];
}

/** What a search result's control shows, by its key: a toggle's on or off, a choice's value. */
export function controlValue(s: PageSettings, key: string): unknown {
  switch (key) {
    case 'showPrompt': case 'mondayFirst': case 'openOnStart': return s[key] === true;
    case 'openIn': return s.openIn === 'tab';
    case 'pastMode': return s.pastMode === 'today' ? 'today' : 'follow';
    default: return undefined;
  }
}

/** A change, from the page or a search result, as the patch saved under data.json's keys (null: not a setting here). */
export function controlPatch(key: string, value: unknown): Partial<PageSettings> | null {
  switch (key) {
    case 'showPrompt': return { showPrompt: value === true };
    case 'mondayFirst': return { mondayFirst: value === true };
    case 'openOnStart': return { openOnStart: value === true };
    case 'openIn': return { openIn: value === true ? 'tab' : 'same' };
    case 'pastMode': return { pastMode: value === 'today' ? 'today' : 'follow' };
    default: return null;
  }
}

export interface PageContext {
  app: object;
  pluginId: string;
  version: string;
  settings: PageSettings;
  /** the journal folder the vault's structure names: what "↺ Default" goes back to */
  home: string;
  /** the journal type's colour, as light on the header icon */
  place?: string;
  /** writes the changed settings and saves them */
  save: (patch: Partial<PageSettings>) => unknown;
}

/** Draws the whole page into the tab's container and returns its root. */
export function drawSettingsPage(containerEl: HTMLElement, ctx: PageContext): HTMLElement {
  const s = ctx.settings;
  const page = settingsPage(containerEl, ctx.pluginId);
  header(page, { ...COPY.head, icon: 'book-heart', ...(ctx.place ? { place: ctx.place } : {}), version: ctx.version, links: LINKS });

  const start = group(page, { name: 'Start here' });
  // the same patches a search result saves (controlPatch)
  const change = (key: keyof PageSettings) => (v: unknown) => { const patch = controlPatch(key, v); if (patch) void ctx.save(patch); };
  toggleRow(start.body, { ...COPY.prompt, value: s.showPrompt, onChange: change('showPrompt') });
  toggleRow(start.body, { ...COPY.monday, value: s.mondayFirst, onChange: change('mondayFirst') });
  segmented(setRow(start.body, COPY.past), { options: PAST_OPTIONS, value: s.pastMode, label: COPY.past.name, onChange: change('pastMode') });

  const opening = group(page, { name: 'Opening' });
  toggleRow(opening.body, { ...COPY.newTab, value: s.openIn === 'tab', onChange: change('openIn') });
  toggleRow(opening.body, { ...COPY.onStart, value: s.openOnStart, onChange: change('openOnStart') });
  // 1.9.0 (kit 1.7.0): the one shared value every ICOR plugin shows: a selected entry opens the right sidebar's Context
  // (the kit hands its line as `desc`; the kit's rows call it the "i", so it is one: the subline stays one line)
  contextSettingRow(opening.body, ctx.app, (c, o) => toggleRow(c, { name: o.name, ...(o.desc ? { info: o.desc } : {}), value: o.value, onChange: o.onChange }));

  const adv = advanced(page, { pluginId: ctx.pluginId, sub: ADVANCED_SUB });
  const where = group(adv.body, { name: 'Folder' });
  folderPicker(setRow(where.body, COPY.folder), {
    app: ctx.app, value: s.folder || ctx.home, defaultValue: ctx.home,
    onChange: (p) => ctx.save({ folder: p.trim() || ctx.home }),
  });
  return page;
}
