import { App, MarkdownView, Modal, Notice, TFile, TFolder, normalizePath, setIcon } from 'obsidian';
import { JOURNAL_TYPES, JournalType, TYPE_INFO, dayKey, entryMarkdown, slugify, startLine } from './text';

export interface NewEntry { type: JournalType; title: string; keyElement: string | null; prompt: string | null }

async function ensureFolder(app: App, path: string) {
  const parts = normalizePath(path).split('/');
  let at = '';
  for (const p of parts) {
    at = at ? `${at}/${p}` : p;
    const have = app.vault.getAbstractFileByPath(at);
    if (!have) await app.vault.createFolder(at);
    else if (!(have instanceof TFolder)) throw new Error(`${at} is a file, not a folder`);
  }
}

/** Writes the entry where GL-1003 keeps it, <journal folder>/YYYY/MM/YYYY-MM-DD_<slug>.md (03 Journal by default), and opens it. */
export async function createEntry(app: App, root: string, e: NewEntry, where: 'tab' | 'same'): Promise<TFile> {
  const now = new Date();
  const day = dayKey(now);
  const folder = normalizePath(`${root}/${day.slice(0, 4)}/${day.slice(5, 7)}`);
  await ensureFolder(app, folder);
  const slug = slugify(e.title) || `${e.type}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
  let path = normalizePath(`${folder}/${day}_${slug}.md`);
  for (let n = 2; app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${folder}/${day}_${slug}-${n}.md`);
  const md = entryMarkdown({ date: day, type: e.type, keyElement: e.keyElement, prompt: e.prompt });
  const file = await app.vault.create(path, md);
  const leaf = app.workspace.getLeaf(where === 'tab' ? 'tab' : false);
  await leaf.openFile(file, { state: { mode: 'source' }, active: true });
  const view = leaf.view instanceof MarkdownView ? leaf.view : null;
  if (view) {
    const line = startLine(md);
    view.editor.setCursor({ line, ch: 0 });
    view.editor.focus();
  }
  return file;
}

/** "New journal entry": one of the ICOR four, a few words for the name, and the Key Element it is about. */
export class NewEntryModal extends Modal {
  private type: JournalType = 'thought';
  private title = '';
  private keyElement: string | null = null;

  constructor(app: App, private keyElements: string[], private prompt: string | null, private done: (e: NewEntry) => Promise<void>) {
    super(app);
  }

  override onOpen() {
    const { contentEl, modalEl } = this;
    modalEl.addClass('icj-modal');
    modalEl.setAttr('data-ink-plugin', 'icor-for-life-journal');
    this.setTitle('New journal entry');

    if (this.prompt) {
      const p = contentEl.createDiv({ cls: 'icj-modal__prompt' });
      setIcon(p.createSpan({ cls: 'icj-modal__prompt-icon' }), 'sparkles');
      p.createSpan({ text: this.prompt });
    }

    contentEl.createDiv({ cls: 'icj-modal__label', text: 'What kind of entry is it?' });
    const types = contentEl.createDiv({ cls: 'icj-types', attr: { role: 'radiogroup', 'aria-label': 'Entry type' } });
    const buttons = new Map<JournalType, HTMLButtonElement>();
    const pick = (t: JournalType) => {
      this.type = t;
      for (const [k, b] of buttons) { b.toggleClass('is-on', k === t); b.setAttr('aria-checked', String(k === t)); }
    };
    for (const t of JOURNAL_TYPES) {
      const info = TYPE_INFO[t];
      const b = types.createEl('button', { cls: 'icj-type', attr: { type: 'button', role: 'radio', 'data-type': t } });
      setIcon(b.createSpan({ cls: 'icj-type__icon' }), info.icon);
      const words = b.createSpan({ cls: 'icj-type__words' });
      words.createSpan({ cls: 'icj-type__name', text: info.label });
      words.createSpan({ cls: 'icj-type__hint', text: info.hint });
      b.addEventListener('click', () => pick(t));
      buttons.set(t, b);
    }
    pick(this.type);

    contentEl.createEl('label', { cls: 'icj-modal__label', text: 'What is it about?', attr: { for: 'icj-title' } });
    const input = contentEl.createEl('input', { cls: 'icj-modal__input', attr: { id: 'icj-title', type: 'text', placeholder: 'A few words, for the name of the note', maxlength: '80' } });
    input.addEventListener('input', () => { this.title = input.value; });
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); void this.submit(); } });

    if (this.keyElements.length) {
      contentEl.createEl('label', { cls: 'icj-modal__label', text: 'Key Element (optional)', attr: { for: 'icj-ke' } });
      const sel = contentEl.createEl('select', { cls: 'dropdown icj-modal__select', attr: { id: 'icj-ke' } });
      sel.createEl('option', { text: 'None', value: '' });
      for (const k of this.keyElements) sel.createEl('option', { text: k, value: k });
      sel.addEventListener('change', () => { this.keyElement = sel.value || null; });
    }

    const row = contentEl.createDiv({ cls: 'modal-button-container' });
    row.createEl('button', { text: 'Cancel', attr: { type: 'button' } }).addEventListener('click', () => this.close());
    row.createEl('button', { cls: 'mod-cta', text: 'Start writing', attr: { type: 'button' } }).addEventListener('click', () => { void this.submit(); });
    window.setTimeout(() => input.focus(), 0);
  }

  private async submit() {
    const e: NewEntry = { type: this.type, title: this.title.trim(), keyElement: this.keyElement, prompt: this.prompt };
    this.close();
    try { await this.done(e); } catch (err) { new Notice(`The entry could not be created: ${(err as Error).message}`); }
  }

  override onClose() { this.contentEl.empty(); }
}
