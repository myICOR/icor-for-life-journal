import type { Entry } from './store';
import type { JournalType } from './text';

/** What the list shows: every entry, the pinned ones, one of the four types, or the ones with photos. */
export type Filter = 'all' | 'pinned' | JournalType | 'photos';

/** How many cards the Journal draws at a time (1.8.2): the first page when the tab opens, one more each time the
 *  reader nears the end of what is drawn. The search, the filters and their counts work on every entry, never on the
 *  drawn cards. */
export const PAGE = 30;

export function matchesKind(e: Entry, f: Filter): boolean {
  if (f === 'all') return true;
  if (f === 'photos') return e.media.length > 0;
  if (f === 'pinned') return e.pinned === true;
  return e.type === f;
}

/** The entries the list shows, from all of them: the filter, the day and every word of the search. */
export function filterEntries(entries: Entry[], o: { filter: Filter; day: string | null; query: string }): Entry[] {
  const words = o.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if (!matchesKind(e, o.filter)) return false;
    if (o.day && e.day !== o.day) return false;
    if (!words.length) return true;
    const hay = [e.title, e.preview, e.keyElement ?? '', ...e.people, ...e.topics, ...e.projects, e.mood ?? ''].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** How many cards to draw first: one page, or as many as were drawn before when the list is drawn again in place (an
 *  entry changed, a pin), so the reader keeps their place; never more than there are. */
export function firstCount(total: number, keep = 0, page = PAGE): number {
  return Math.max(0, Math.min(total, Math.max(page, keep)));
}

/** How many cards are drawn after one more page. */
export function nextCount(total: number, drawn: number, page = PAGE): number {
  return Math.max(0, Math.min(total, drawn + page));
}

/** Whether a card the keyboard reached is close enough to the end of what is drawn to draw the next page. */
export function nearEnd(index: number, drawn: number, total: number, ahead = 3): boolean {
  return drawn < total && index >= drawn - ahead;
}
