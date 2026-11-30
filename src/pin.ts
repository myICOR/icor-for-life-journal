import { App, TFile } from 'obsidian';

/* Pinned entries (0.5.0, Tom 2026-11-28: "pin journal entries so they stay front and center when I open the journal").
 * The pin is the entry's own property, `pinned: true`, an optional field of the journal type in _System/schema.json,
 * so it lives in the note, shows as a checkbox in Properties, and any tool or AI can read it. Unpinning removes the
 * line rather than writing `false`, so an entry that was never pinned and one that was unpinned look the same. */

/** Whether a note's frontmatter pins it: `pinned: true` (Obsidian's checkbox), or the text "true" a hand edit leaves. */
export function isPinned(fm: unknown): boolean {
  if (!fm || typeof fm !== 'object') return false;
  const v = (fm as Record<string, unknown>).pinned;
  return v === true || (typeof v === 'string' && v.trim().toLowerCase() === 'true');
}

/** Pin or unpin one entry, in its own frontmatter. */
export async function setPinned(app: App, file: TFile, on: boolean): Promise<void> {
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    if (on) fm.pinned = true;
    else delete fm.pinned;
  });
}
