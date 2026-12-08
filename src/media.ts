import { setIcon } from 'obsidian';
import type { Media } from './store';
import { mediaRows } from './text';

const GAP = 0.006;

/** Every photo's shape once read (src → width / height), for as long as the plugin runs (1.8.2): a card drawn again (the
 *  next page, a pin, a filter, On this day) lays its rows out at the right shapes at once, so nothing jumps as it loads. */
const known = new Map<string, number>();

/** An entry's photos and videos, every one whole: rows that fill the box's width, each photo at its own shape, a row as
 *  tall as its photos make it (see mediaRows). A row that cannot fill the width (one tall photo) is centred on a soft
 *  copy of it. Shapes are read as the files load; the rows are laid out again once every shape is known. The Journal's
 *  cards and On this day both show photos through this, so they look the same at every width. */
export function renderMedia(parent: HTMLElement, media: Media[], cls = ''): HTMLElement {
  const shown = media.slice(0, 6), rest = media.length - shown.length;
  const box = parent.createDiv({ cls: `${cls} icj-media`.trim() });
  type Tile = { el: HTMLElement; r: number; known: boolean; src: string; kind: Media['kind'] };
  const tiles: Tile[] = [];
  let ready = false; // a photo already in the cache reports its shape at once: lay out only after every tile exists
  const layout = () => {
    box.empty();
    for (const row of mediaRows(tiles.map((t) => t.r), GAP)) {
      const items = row.items.map((i) => tiles[i] as Tile);
      const el = box.createDiv({ cls: 'icj-media__row' });
      el.setCssProps({ '--ar': String(1 / row.h) });
      const width = items.reduce((w, t) => w + t.r * row.h, 0) + GAP * (items.length - 1);
      const first = items[0];
      if (width < 0.98 && first?.kind === 'image') el.createEl('img', { cls: 'icj-media__backdrop', attr: { src: first.src, alt: '', 'aria-hidden': 'true', loading: 'lazy', decoding: 'async' } });
      for (const t of items) { t.el.setCssProps({ '--w': `${(t.r * row.h * 100).toFixed(3)}%` }); el.appendChild(t.el); }
    }
  };
  shown.forEach((m, i) => {
    const el = createDiv({ cls: `icj-media__tile is-${m.kind}` });
    const cached = known.get(m.src);
    const t: Tile = { el, r: cached ?? 1.5, known: cached !== undefined, src: m.src, kind: m.kind };
    tiles.push(t);
    const shape = (w: number, h: number) => {
      const was = t.r, had = t.known;
      if (w > 0 && h > 0) { t.r = w / h; known.set(m.src, t.r); }
      t.known = true;
      if (ready && !(had && Math.abs(was - t.r) < 1e-3) && tiles.every((x) => x.known)) layout();
    };
    if (m.kind === 'image') {
      const img = el.createEl('img', { cls: 'icj-media__img', attr: { src: m.src, alt: '', loading: 'lazy', decoding: 'async' } });
      if (img.complete && img.naturalWidth) shape(img.naturalWidth, img.naturalHeight);
      else { img.addEventListener('load', () => shape(img.naturalWidth, img.naturalHeight), { once: true }); img.addEventListener('error', () => shape(0, 0), { once: true }); }
    } else {
      const v = el.createEl('video', { cls: 'icj-media__img', attr: { src: `${m.src}#t=0.1`, preload: 'metadata', muted: '', playsinline: '' } });
      v.muted = true;
      v.addEventListener('loadedmetadata', () => shape(v.videoWidth, v.videoHeight), { once: true });
      v.addEventListener('error', () => shape(0, 0), { once: true });
      setIcon(el.createSpan({ cls: 'icj-media__play' }), 'play');
    }
    if (rest > 0 && i === shown.length - 1) el.createSpan({ cls: 'icj-media__more', text: `+${rest}` });
  });
  ready = true;
  layout();
  return box;
}
