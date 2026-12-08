/* The AI Expansion card (1.13.0, ICOR-78). 5 Dec 2026: "I want the AI Expansion INKLINERL designed like a Card,
   so it stands out as a separate content vs my personal content." The design: 08 Workbench/2026-12-04 Linear UI study
   and INKLINER upgrade/design - AI Expansion card.md.

   The file stays plain Markdown (## Original Text, the person's words, ## AI Expansion, the AI's text); only how it is
   drawn changes. The Journal finds the sections (text.ts findSections) and puts INKLINE's class contract on them; the
   theme draws the card. Without the theme the classes do nothing but the bundled plain fallback in journal.css.

   Live Preview (a journal entry only): every line of the section gets `ik-aix` (the heading also `ik-aix--first`, the
   last line `ik-aix--last`, the blank lines under the heading `ik-aix--blank`), and `is-edit` while the selection is in
   it. The heading's text is replaced by the label (the AI glyph and "AI expansion") unless the selection touches its
   line, where it shows raw. `## Original Text` is not drawn (`ik-aix-hide`) unless the cursor is on it, where it is a
   quiet raw line (`ik-aix-orig`). Line decorations only, no block widget, so the AI's text stays directly editable.

   Reading view: a post-processor puts the same classes on the section's blocks, and again whenever Obsidian renders
   more of the note (a MutationObserver on the sizer). The theme's :has() fallback covers it with the Journal off. */
import { MarkdownPostProcessorContext, editorInfoField, editorLivePreviewField } from 'obsidian';
import { Extension, Prec, RangeSetBuilder } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view';
import { AIX_HEAD, ORIGINAL_HEAD, findSections } from './text';

/** INKLINE's AI glyph (the kit's `sparkle`, the glyph of the AI place): eight short rays. Our own, drawn here so it is
 *  the same in every Obsidian version. Its colour is the theme's (--aix-glyph). */
export function aixGlyph(parent: HTMLElement): SVGSVGElement {
  const svg = parent.createSvg('svg', { cls: ['ik-aix__glyph', 'svg-icon'], attr: { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'aria-hidden': 'true' } });
  svg.createSvg('path', { attr: { d: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6' } });
  return svg;
}

/** The label: the glyph and "AI expansion", sentence case. */
export function aixLabel(parent: HTMLElement, tag: 'span' | 'div' = 'span'): HTMLElement {
  const el = parent.createEl(tag, { cls: 'ik-aix__label' });
  aixGlyph(el);
  el.createSpan({ cls: 'ik-aix__k', text: 'AI expansion' });
  return el;
}

class LabelWidget extends WidgetType {
  override eq(): boolean { return true; }
  toDOM(): HTMLElement {
    const wrap = createSpan();
    aixLabel(wrap);
    return wrap.firstElementChild as HTMLElement;
  }
  override ignoreEvent(): boolean { return false; }
}
const LABEL = Decoration.replace({ widget: new LabelWidget() });
const HIDE_TEXT = Decoration.replace({});

/** The decorations of one journal entry in Live Preview. Pure over the editor's state. */
function decorate(view: EditorView): DecorationSet {
  const doc = view.state.doc;
  if (doc.lines > 20000) return Decoration.none;
  const lines: string[] = [];
  for (let n = 1; n <= doc.lines; n++) lines.push(doc.line(n).text);
  const { aix, original } = findSections(lines);
  if (!aix && original === null) return Decoration.none;
  const ranges = view.state.selection.ranges;
  // the raw heading and the blank lines show where the cursor is, only while this editor has the focus
  const focused = view.hasFocus;
  const touches = (from: number, to: number) => focused && ranges.some((r) => r.from <= to && r.to >= from);
  const blank = (n: number) => !(lines[n] as string).trim();
  const b = new RangeSetBuilder<Decoration>();
  // in document order: Original Text comes first in an entry, but not always
  const items: { line: number; add: (from: number, to: number) => void }[] = [];
  // the blank lines right under the hidden Original Text heading, and right above the card, fold away (ik-aix-gap), so
  // the person's words start where the properties end and the card sits 24 px under them
  const gaps: number[] = [];
  if (original !== null) for (let k = original + 1; k < lines.length && blank(k) && (!aix || k < aix.head); k++) gaps.push(k);
  if (aix) for (let k = aix.head - 1; k >= 0 && blank(k) && k !== original; k--) if (!gaps.includes(k)) gaps.push(k);
  // and the blank lines between the card's last line and the next heading (or the end): the room under the card is its own
  if (aix) for (let k = aix.last + 1; k <= aix.end; k++) if (blank(k) && !gaps.includes(k)) gaps.push(k);
  // the blank line right above the card is the 24 px room above it (ik-aix-gap--space); the others fold to nothing
  for (const k of gaps) items.push({ line: k, add: (from, to) => { if (!touches(from, to)) b.add(from, from, Decoration.line({ class: aix && k === aix.head - 1 ? 'ik-aix-gap ik-aix-gap--space' : 'ik-aix-gap' })); } });
  if (original !== null) {
    items.push({ line: original, add: (from, to) => {
      if (touches(from, to)) { b.add(from, from, Decoration.line({ class: 'ik-aix-orig' })); return; }
      b.add(from, from, Decoration.line({ class: 'ik-aix-hide' }));
      if (to > from) b.add(from, to, HIDE_TEXT);
    } });
  }
  if (aix) {
    const first = doc.line(aix.head + 1);
    const last = doc.line(aix.last + 1);
    const edit = view.hasFocus && touches(first.from, last.to);
    const blanks = new Set(aix.blanks);
    for (let n = aix.head; n <= aix.last; n++) {
      const k = n;
      items.push({ line: k, add: (from, to) => {
        const cls = ['ik-aix'];
        if (k === aix.head) cls.push('ik-aix--first');
        if (k === aix.last) cls.push('ik-aix--last');
        // the first blank line under the label is the 8 px room to the text (ik-aix--space); the others fold away
        if (blanks.has(k) && !touches(from, to)) cls.push(k === aix.head + 1 ? 'ik-aix--blank ik-aix--space' : 'ik-aix--blank');
        if (edit) cls.push('is-edit');
        b.add(from, from, Decoration.line({ class: cls.join(' ') }));
        if (k === aix.head && !touches(from, to)) b.add(from, to, LABEL);
      } });
    }
  }
  items.sort((x, y) => x.line - y.line);
  for (const it of items) {
    const l = doc.line(it.line + 1);
    it.add(l.from, l.to);
  }
  return b.finish();
}

/** The Live Preview part, for the editors of journal entries (`isEntry` asks the Journal's store). */
export function aixEditor(isEntry: (path: string) => boolean): Extension {
  return Prec.highest(ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(readonly view: EditorView) { this.decorations = this.build(); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.focusChanged || u.startState.field(editorLivePreviewField, false) !== u.state.field(editorLivePreviewField, false)) this.decorations = this.build();
    }
    build(): DecorationSet {
      const s = this.view.state;
      if (!s.field(editorLivePreviewField, false)) return Decoration.none;
      const path = s.field(editorInfoField, false)?.file?.path;
      if (!path || !isEntry(path)) return Decoration.none;
      return decorate(this.view);
    }
  }, { decorations: (v) => v.decorations }));
}

/* ─── reading view ─────────────────────────────────────────────────────────────────────────────────────────────── */
const headingOf = (block: Element): string => {
  const h = block.querySelector(':scope > h1, :scope > h2');
  return h ? `${h.tagName === 'H1' ? '#' : '##'} ${h.getAttribute('data-heading') ?? h.textContent ?? ''}` : '';
};
const AIX_CLASSES = ['ik-aix', 'ik-aix--first', 'ik-aix--last', 'ik-aix-hide'];

/** Puts the classes on the section's blocks in one rendered note (its sizer, or the container a renderer drew it into),
 *  from scratch, so it can run again. `on: false` only takes them away (the note shown there is not a journal entry). */
export interface BlockLines { start: number; end: number }

export function markBlocks(sizer: HTMLElement, on = true, src?: { text: string; lineOf: (el: HTMLElement) => BlockLines | undefined }): void {
  const blocks = Array.from(sizer.children).filter((c) => /(^| )el-/.test(c.className) && !c.classList.contains('mod-frontmatter')) as HTMLElement[];
  let inAix = false;
  let last: HTMLElement | null = null;
  if (!on) {
    for (const el of blocks) { for (const c of AIX_CLASSES) el.classList.remove(c); el.querySelector(':scope > .ik-aix__label')?.remove(); }
    return;
  }
  // 1.14.0: by the note's own lines when every block drawn says where it comes from. A long note is drawn only around
  // what is in view, so the section's heading may not be drawn at all (scrolled far above): the blocks still know
  // they are in the section, and only the block that holds its last line closes the card.
  // A block the renderer cannot place (rare: drawn before its context was kept) goes with the block before it.
  if (src && blocks.some((b) => src.lineOf(b))) {
    const { aix, original } = findSections(src.text.replace(/\r\n?/g, '\n').split('\n'));
    let prevIn = false;
    for (const el of blocks) {
      for (const c of AIX_CLASSES) el.classList.remove(c);
      const at = src.lineOf(el);
      if (!at) { if (prevIn) el.classList.add('ik-aix'); continue; }
      if (original !== null && at.start === original) el.classList.add('ik-aix-hide');
      prevIn = !!aix && at.start >= aix.head && at.start <= aix.end && at.end < aix.last;
      if (!aix || at.start < aix.head || at.start > aix.end) continue;
      el.classList.add('ik-aix');
      if (at.start === aix.head) { el.classList.add('ik-aix--first'); if (!el.querySelector(':scope > .ik-aix__label')) aixLabel(el, 'div'); }
      if (at.end >= aix.last) el.classList.add('ik-aix--last');
    }
    for (const el of blocks) if (!el.classList.contains('ik-aix--first')) el.querySelector(':scope > .ik-aix__label')?.remove();
    return;
  }
  for (const el of blocks) {
    for (const c of AIX_CLASSES) el.classList.remove(c);
    const isHead = el.classList.contains('el-h1') || el.classList.contains('el-h2');
    const head = isHead ? headingOf(el) : '';
    if (inAix && isHead) inAix = false;
    if (!inAix && head && AIX_HEAD.test(head) && !last) {
      inAix = true;
      el.classList.add('ik-aix', 'ik-aix--first');
      if (!el.querySelector(':scope > .ik-aix__label')) aixLabel(el, 'div');
      last = el;
      continue;
    }
    if (head && ORIGINAL_HEAD.test(head)) el.classList.add('ik-aix-hide');
    if (inAix) { el.classList.add('ik-aix'); last = el; }
  }
  last?.classList.add('ik-aix--last');
  // a label left on a block that is no longer the section's heading goes
  for (const el of blocks) if (!el.classList.contains('ik-aix--first')) el.querySelector(':scope > .ik-aix__label')?.remove();
}

/** The reading-view part: every rendered block asks for its note to be marked again, once per frame; Obsidian renders
 *  long notes in pieces, so a MutationObserver on the sizer marks the note again as they come. A reading view reuses its
 *  sizer for the next file in the tab, so the note's path is kept on the sizer and asked again each time: a note that
 *  is not a journal entry has every mark taken away. */
export function aixReading(isEntry: (path: string) => boolean, register: (cleanup: () => void) => void, redraw?: (sizer: HTMLElement) => void) {
  const paths = new WeakMap<HTMLElement, string>();
  // each drawn block's renderer context: asked again at marking time, so lines and text are the renderer's current ones
  const ctxs = new WeakMap<HTMLElement, MarkdownPostProcessorContext>();
  const redrawn = new WeakMap<HTMLElement, string>();
  const lineOf = (b: HTMLElement): BlockLines | undefined => { const i = ctxs.get(b)?.getSectionInfo(b); return i ? { start: i.lineStart, end: i.lineEnd } : undefined; };
  const observers = new Map<HTMLElement, MutationObserver>();
  const drop = (sizer: HTMLElement) => { observers.get(sizer)?.disconnect(); observers.delete(sizer); };
  register(() => { for (const o of observers.values()) o.disconnect(); observers.clear(); });
  const pending = new WeakSet<HTMLElement>();
  const markSoon = (sizer: HTMLElement) => {
    if (pending.has(sizer)) return;
    pending.add(sizer);
    window.requestAnimationFrame(() => {
      pending.delete(sizer);
      // observers of closed tabs go as soon as any note is drawn again
      for (const s of [...observers.keys()]) if (!s.isConnected) drop(s);
      if (!sizer.isConnected) return;
      const path = paths.get(sizer);
      // blocks drawn before the Journal loaded (a reload) never met the post-processor: the view is drawn again once
      const entryHere = !!path && isEntry(path);
      if (entryHere && redraw && redrawn.get(sizer) !== path && (Array.from(sizer.children) as HTMLElement[]).some((b) => /(^| )el-/.test(b.className) && !b.classList.contains('mod-frontmatter') && !ctxs.has(b))) {
        redrawn.set(sizer, path);
        redraw(sizer);
        return;
      }
      let text: string | undefined;
      for (const b of Array.from(sizer.children) as HTMLElement[]) { const i = ctxs.get(b)?.getSectionInfo(b); if (i) { text = i.text; break; } }
      markBlocks(sizer, !!path && isEntry(path), text === undefined ? undefined : { text, lineOf });
    });
  };
  return (el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
    const entry = isEntry(ctx.sourcePath);
    // kept at once: a long note's blocks are drawn ahead, out of the page, and put in only when scrolled to
    ctxs.set(el, ctx);
    const attach = (tries: number) => {
      // the element that holds the note's blocks: the sizer in a reading view, the container a renderer drew into (an
      // embed, another plugin's box); never a sizer further up, which belongs to the note around it
      const sizer = el.parentElement;
      if (!sizer) { if (tries > 0) window.setTimeout(() => attach(tries - 1), 50); return; }
      paths.set(sizer, ctx.sourcePath);
      if (!entry) {
        // another note in a sizer that showed an entry: its marks go, and so does the observer
        if (observers.has(sizer)) { drop(sizer); markSoon(sizer); }
        return;
      }
      markSoon(sizer);
      if (observers.has(sizer)) return;
      const o = new MutationObserver(() => markSoon(sizer));
      o.observe(sizer, { childList: true });
      observers.set(sizer, o);
    };
    attach(10);
  };
}
