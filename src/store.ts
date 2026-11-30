import { App, TFile, normalizePath } from 'obsidian';
import {
  JournalType, isJournalType, parseDay, dayFromName, dayKey, titleFromName, firstHeading,
  originalText, plain, countWords, linkName, linkNames, readableTitle,
} from './text';
import { isPinned } from './pin';

export interface Media { src: string; kind: 'image' | 'video' }

export interface Entry {
  file: TFile;
  date: Date;
  day: string;
  type: JournalType | null;
  title: string;
  preview: string;
  words: number;
  image: string | null;
  /** the photos and videos of the entry, in the order they appear (the card shows up to five) */
  media: Media[];
  keyElement: string | null;
  people: string[];
  topics: string[];
  projects: string[];
  mood: string | null;
  format: string | null;
  /** `pinned: true`: shown in Pinned, at the top of the journal */
  pinned: boolean;
}

type Read = { mtime: number; heading: string | null; preview: string; words: number };

/** Every journal entry in the vault, read once and kept until its file changes. */
export class JournalStore {
  private reads = new Map<string, Read>();

  constructor(private app: App, private folder: () => string) {}

  /** A journal entry is a note with `type: journal` (GL-1002), or any note in the journal folder but its README. */
  isEntry(file: TFile): boolean {
    if (file.extension !== 'md') return false;
    if (/(^|\/)templates\//i.test(file.path)) return false;
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    // a template is not an entry: its date is still a placeholder
    if (typeof fm?.date === 'string' && fm.date.includes('{{')) return false;
    if (fm?.type === 'journal') return true;
    if (fm?.type) return false;
    const root = normalizePath(this.folder());
    return file.path.startsWith(root + '/') && file.basename.toLowerCase() !== 'readme';
  }

  forget(path: string) { this.reads.delete(path); }

  async all(): Promise<Entry[]> {
    const files = this.app.vault.getMarkdownFiles().filter((f) => this.isEntry(f));
    const entries = await Promise.all(files.map((f) => this.entry(f)));
    return entries.sort((a, b) => b.day.localeCompare(a.day) || b.file.stat.ctime - a.file.stat.ctime);
  }

  private async read(file: TFile): Promise<Read> {
    const have = this.reads.get(file.path);
    if (have && have.mtime === file.stat.mtime) return have;
    const md = await this.app.vault.cachedRead(file);
    const text = plain(originalText(md));
    const r: Read = { mtime: file.stat.mtime, heading: firstHeading(md), preview: text.slice(0, 420), words: countWords(text) };
    this.reads.set(file.path, r);
    return r;
  }

  /** Every photo and video the entry embeds, as the browser can load them. */
  private media(file: TFile): Media[] {
    const out: Media[] = [];
    for (const e of this.app.metadataCache.getFileCache(file)?.embeds ?? []) {
      const link = e.link.split('|')[0]?.split('#')[0] ?? '';
      if (/^https?:\/\//.test(link)) {
        if (/\.(png|jpe?g|gif|webp|avif)(\?|$)/i.test(link)) out.push({ src: link, kind: 'image' });
        continue;
      }
      const target = this.app.metadataCache.getFirstLinkpathDest(link, file.path);
      if (!target) continue;
      if (/^(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(target.extension)) out.push({ src: this.app.vault.getResourcePath(target), kind: 'image' });
      else if (/^(mp4|mov|m4v|webm)$/i.test(target.extension)) out.push({ src: this.app.vault.getResourcePath(target), kind: 'video' });
    }
    return out;
  }

  private async entry(file: TFile): Promise<Entry> {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const r = await this.read(file);
    const date = parseDay(fm.date) ?? dayFromName(file.basename) ?? new Date(file.stat.ctime);
    const people = linkNames(fm.linked_people), topics = linkNames(fm.linked_topics), projects = linkNames(fm.linked_projects);
    const keyElement = linkName(fm.key_element);
    const named = titleFromName(file.basename);
    const media = this.media(file);
    const title = r.heading || (named ? readableTitle(named, r.preview, [keyElement ?? '', ...people, ...topics, ...projects]) : file.basename);
    return {
      file,
      date,
      day: dayKey(date),
      type: isJournalType(fm.journal_type) ? fm.journal_type : null,
      title,
      preview: r.preview,
      words: r.words,
      media,
      image: media.find((m) => m.kind === 'image')?.src ?? null,
      keyElement,
      people,
      topics,
      projects,
      mood: typeof fm.mood === 'string' && fm.mood.trim() ? fm.mood.trim() : null,
      format: typeof fm.format === 'string' && fm.format.trim() ? fm.format.trim() : null,
      pinned: isPinned(fm),
    };
  }

  /** Key Elements to pick a subject from: notes with `type: key-element`. */
  keyElements(): string[] {
    return this.app.vault.getMarkdownFiles()
      .filter((f) => this.app.metadataCache.getFileCache(f)?.frontmatter?.type === 'key-element')
      .map((f) => f.basename)
      .sort((a, b) => a.localeCompare(b));
  }
}
