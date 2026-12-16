// SPDX-License-Identifier: GPL-3.0-only
// Minoarc graphics files (.rgfx, the minoarc repository's
// docs/graphics-format.md and docs/file-chunks.md): a graphics file read from
// and written to one, with every rule of the format checked, and the raw pixel
// data a game copies to video memory.
//
// One kind of picture, the image: frames of w x h pixels, 1 to 256 each way,
// stored back to back. A game decides how it uses an image: as a sprite
// (Sprite.image_offset, frame n at n x w x h pixels) or, when it is 8 x 8 or
// 16 x 16, as the tiles of a tile layer (TileLayer.tiles_offset, tile n is
// frame n; tile 0 is the empty tile a tile map never draws). The bytes are the
// same either way. An animation shows frames of an image in turn; with a tile
// (1 on) it is also a tile animation: wherever a tile map places that tile,
// the game copies each entry's frame over it, as water or a torch does.
//
// Version 2 (DVER 2) stores images as PIXL chunks and animations as ANIM
// chunks. Version 1 files (TILE tile sets, SPRT sprites, ANIM animations of
// sprites) are read too, and come in as images; they are always written as
// version 2.
//
// A graphics file:
//   { name, auth, desc, licn, tver, date: { time, tz } or null,
//     palFirst, banks: [Uint32Array(256) ARGB, ...] (banks palFirst on, none if no PALT),
//     images: [{ name, w, h, format, bank, ox, oy, frames: [Uint32Array(w * h)] }],
//     anims: [{ name, image, tile, flags, entries: [{ frame, ticks }] }],
//     image: an IMAG chunk's data or null, kept as it is,
//     editor: the editor's editing state (the private chunk xSTD, JSON),
//     extra: [{ tag, data }] other private chunks, kept as they are }
// Pixels are values in the image's format (src/pixels.js).

import { FormatError, bytesText, concatBytes, readChunks, textBytes, writeChunks } from '../lib/chunks.mjs';
import { BYTES_PER_PIXEL, TRANSPARENT, VFMT_INDEXED8, packPixels, unpackPixels, validFormat } from './pixels.js';
import { defaultPalette } from './quantize.js';

export const RGFX_MAGIC = 'RGFX', RGFX_DVER = 2, EDITOR_TAG = 'xSTD', IMAGE_TAG = 'PIXL';
export const NAME_BYTES = 16, MAX_FRAMES = 65535, MAX_SIZE = 256, MAX_ENTRIES = 1024, MAX_BANKS = 16;
export const ANIM_LOOP = 1, ANIM_PINGPONG = 2;
// Text chunks: [field, tag, max bytes]
export const TEXT_CHUNKS = [['name', 'NAME', 64], ['auth', 'AUTH', 128], ['desc', 'DESC', 1024], ['licn', 'LICN', 1024], ['tver', 'TVER', 32]];
const METADATA_TAGS = new Set(['NAME', 'AUTH', 'DESC', 'LICN', 'DATE', 'TVER', 'DVER', 'IMAG']);
const ONCE_TAGS = new Set(['NAME', 'AUTH', 'DESC', 'LICN', 'DATE', 'TVER', 'DVER', 'PALT']);
// The chunks of pictures and animations, by version.
const DATA_TAGS = { 1: ['TILE', 'SPRT', 'ANIM'], 2: [IMAGE_TAG, 'ANIM'] };
// Registry tags a graphics file must not hold: readers skip them.
const NOT_IN_RGFX = new Set(['GAME', 'PLAY', 'DURN', 'NEED', 'CODE', 'VSYS', 'ASYS', 'FILE', 'DATA', 'SONG', 'INST', 'SMPL',
  'HBIN', 'LANG', 'KEYB', 'SAVL', 'MARG', 'SEQN', 'VOLM', 'TZON']);

// ---------------------------------------------------------------- new things

export function newImage(name = 'image', { w = 16, h = 16, format = VFMT_INDEXED8, bank = 0, frames = 1, ox = 0, oy = 0 } = {}) {
  return { name, w, h, format, bank, ox, oy, frames: Array.from({ length: frames }, () => new Uint32Array(w * h).fill(TRANSPARENT[format])) };
}

// An animation of image `image`; tile 0 for none, or the tile (1 on) it animates when the image is used as tiles.
export function newAnim(name = 'anim', image = 0, entries = [{ frame: 0, ticks: 8 }], flags = ANIM_LOOP, tile = 0) {
  return { name, image, tile, flags, entries: entries.map((e) => ({ frame: e.frame, ticks: e.ticks })) };
}

// The tile size an image can be used as tiles with, 8 or 16; 0 if it cannot (tiles are square, 8 or 16 pixels).
export const tileSizeOf = (img) => (img && img.w === img.h && (img.w === 8 || img.w === 16) ? img.w : 0);

// What the editor starts with: the default palette in bank 0, a 16 x 16 image of one frame and
// an 8 x 8 image of 16 frames (to draw tiles on), both INDEXED8.
export function newGraphics() {
  return { name: 'Untitled', auth: '', desc: '', licn: '', tver: '', date: null,
    palFirst: 0, banks: [defaultPalette()],
    images: [newImage('sprite'), newImage('tiles', { w: 8, h: 8, frames: 16 })], anims: [],
    image: null, editor: {}, extra: [] };
}

// The colours of bank n, or null if the graphics file has no such bank.
export const bankColours = (p, n) => (n >= p.palFirst && n < p.palFirst + p.banks.length ? p.banks[n - p.palFirst] : null);

// ---------------------------------------------------------------- names and dates

// A 16-byte name: UTF-8, cut at a whole character, padded with zeros.
export function nameBytes(name) {
  const out = new Uint8Array(NAME_BYTES);
  out.set(textBytes(name, NAME_BYTES));
  return out;
}

export function readName(b) {
  let n = 0;
  while (n < NAME_BYTES && b[n]) n++;
  return bytesText(b.subarray(0, n));
}

// The name as it will be stored (what fits in 16 bytes).
export const fitName = (name) => readName(nameBytes(name));

// DATE: seconds since 1970 (int64) and, if known, the time zone in minutes (int16).
export function dateBytes(date) {
  if (!date) return null;
  const out = new Uint8Array(date.tz == null ? 8 : 10), dv = new DataView(out.buffer);
  dv.setBigInt64(0, BigInt(Math.trunc(date.time)), true);
  if (date.tz != null) dv.setInt16(8, date.tz, true);
  return out;
}

// 'YYYY-MM-DD' (or 'YYYY') for a date, and back; the day is taken as midnight UTC.
export function dateText(date) {
  if (!date || !date.time) return '';
  const d = new Date((date.time + (date.tz || 0) * 60) * 1000);
  return isNaN(d) ? '' : d.toISOString().slice(0, 10);
}
export function textDate(s) {
  const m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec((s || '').trim());
  if (!m) return null;
  return { time: Date.UTC(+m[1], m[2] ? m[2] - 1 : 0, m[3] ? +m[3] : 1) / 1000, tz: null };
}

// ---------------------------------------------------------------- checking

// The problems that keep a graphics file from being written, as sentences; none if it is fine.
export function checkGraphics(p) {
  const bad = [];
  if (p.banks.length) {
    if (p.banks.length > MAX_BANKS) bad.push('more than 16 palette banks');
    if (p.palFirst < 0 || p.palFirst + p.banks.length > MAX_BANKS) bad.push('the palette banks run past bank 15');
    p.banks.forEach((b, i) => { if (!b || !ArrayBuffer.isView(b) || b.length !== 256) bad.push(`palette bank ${p.palFirst + i} is not 256 colours`); });
  }
  if (!p.banks.length && !p.images.length) bad.push('a graphics file needs a palette or an image');
  p.images.forEach((s, i) => {
    const what = `image ${i} (${s.name})`;
    if (!validFormat(s.format)) bad.push(`${what}: unknown pixel format`);
    if (!(s.w >= 1 && s.w <= MAX_SIZE && s.h >= 1 && s.h <= MAX_SIZE)) bad.push(`${what}: size must be 1-256 pixels`);
    if (!(s.bank >= 0 && s.bank < 16)) bad.push(`${what}: palette bank must be 0-15`);
    if (s.frames.length < 1 || s.frames.length > MAX_FRAMES) bad.push(`${what}: 1-65535 frames`);
    if (s.frames.some((f) => f.length !== s.w * s.h)) bad.push(`${what}: a frame is the wrong size`);
    if (s.ox < -32768 || s.ox > 32767 || s.oy < -32768 || s.oy > 32767) bad.push(`${what}: origin out of range`);
  });
  p.anims.forEach((a, i) => {
    const what = `animation ${i} (${a.name})`, s = p.images[a.image], n = s ? s.frames.length : 0;
    if (!s) bad.push(`${what}: no image ${a.image}`);
    if (s && !(a.tile >= 0 && a.tile < n)) bad.push(`${what}: animates tile ${a.tile}, the image has frames 0-${n - 1}`);
    if (a.entries.length < 1 || a.entries.length > MAX_ENTRIES) bad.push(`${what}: 1-1024 entries`);
    a.entries.forEach((e, k) => {
      if (s && !(e.frame >= 0 && e.frame < n)) bad.push(`${what}: entry ${k} shows frame ${e.frame}, the image has ${n}`);
      if (!(e.ticks >= 1 && e.ticks <= 65535)) bad.push(`${what}: entry ${k} must last 1-65535 ticks`);
    });
  });
  return bad;
}

// ---------------------------------------------------------------- writing

// An image's frames as the video driver reads them: frame n at n x w x h pixels.
export function imageBytes(s) {
  const n = s.w * s.h, all = new Uint32Array(s.frames.length * n);
  s.frames.forEach((f, i) => all.set(f, i * n));
  return packPixels(all, s.format);
}

// The banks as the video driver's palette memory holds them: 256 little-endian 0xAARRGGBB a bank.
export function paletteBytes(p) {
  const out = new Uint8Array(p.banks.length * 1024), dv = new DataView(out.buffer);
  p.banks.forEach((b, i) => { for (let k = 0; k < 256; k++) dv.setUint32(i * 1024 + 4 * k, b[k], true); });
  return out;
}

export function paltChunk(p) {
  const head = new Uint8Array(4);
  head[0] = p.palFirst; head[1] = p.banks.length;
  return concatBytes([head, paletteBytes(p)]);
}

// PIXL: name (16 bytes), width and height (uint16 each), format (uint8), bank (uint8),
// frame count (uint16), origin x and y (int16 each), then the frames' pixels.
export function imageChunk(s) {
  const head = new Uint8Array(28), dv = new DataView(head.buffer);
  head.set(nameBytes(s.name));
  dv.setUint16(16, s.w, true); dv.setUint16(18, s.h, true);
  head[20] = s.format; head[21] = s.bank;
  dv.setUint16(22, s.frames.length, true);
  dv.setInt16(24, s.ox, true); dv.setInt16(26, s.oy, true);
  return concatBytes([head, imageBytes(s)]);
}

// ANIM: name (16 bytes), image (uint16), flags (uint8), a zero byte, entry count (uint16),
// the tile it animates (uint16, 0 for none), then entries of frame and ticks (uint16 each).
export function animChunk(a) {
  const out = new Uint8Array(24 + 4 * a.entries.length), dv = new DataView(out.buffer);
  out.set(nameBytes(a.name));
  dv.setUint16(16, a.image, true);
  out[18] = a.flags & 3;
  dv.setUint16(20, a.entries.length, true);
  dv.setUint16(22, a.tile, true);
  a.entries.forEach((e, i) => { dv.setUint16(24 + 4 * i, e.frame, true); dv.setUint16(26 + 4 * i, e.ticks, true); });
  return out;
}

export function writeRgfx(p) {
  const bad = checkGraphics(p);
  if (bad.length) throw new Error(bad.join('; '));
  const chunks = [];
  for (const [field, tag, max] of TEXT_CHUNKS) {
    const v = field === 'name' ? (p.name || '').trim() || 'Untitled' : p[field] || '';
    if (v) chunks.push({ tag, data: textBytes(v, max) });
    if (tag === 'LICN') { const d = dateBytes(p.date); if (d) chunks.push({ tag: 'DATE', data: d }); }
  }
  const dver = new Uint8Array(4);
  new DataView(dver.buffer).setUint32(0, RGFX_DVER, true);
  chunks.push({ tag: 'DVER', data: dver });
  if (p.image) chunks.push({ tag: 'IMAG', data: p.image });
  if (p.editor && Object.keys(p.editor).length) chunks.push({ tag: EDITOR_TAG, data: textBytes(JSON.stringify(p.editor)) });
  for (const x of p.extra || []) if (x.tag !== EDITOR_TAG) chunks.push(x);
  if (p.banks.length) chunks.push({ tag: 'PALT', data: paltChunk(p) });
  for (const s of p.images) chunks.push({ tag: IMAGE_TAG, data: imageChunk(s) });
  for (const a of p.anims) chunks.push({ tag: 'ANIM', data: animChunk(a) });
  return writeChunks(RGFX_MAGIC, chunks);
}

// ---------------------------------------------------------------- reading

// A graphics file from a .rgfx file, version 1 or 2. Throws FormatError: code 'damaged', 'type'
// (not a graphics file) or 'unsupported' (a DVER or container version this does not read).
export function readRgfx(buf) {
  const chunks = readChunks(buf, RGFX_MAGIC);
  const p = { name: '', auth: '', desc: '', licn: '', tver: '', date: null, palFirst: 0, banks: [],
    images: [], anims: [], image: null, editor: {}, extra: [] };
  const seen = new Set(), data = [];
  let phase = 0, dver = null;
  const damaged = (m) => { throw new FormatError(m); };
  const ALL_DATA = new Set([...DATA_TAGS[1], ...DATA_TAGS[2]]);
  for (const { tag, data: d } of chunks) {
    if (NOT_IN_RGFX.has(tag)) continue;
    if (ONCE_TAGS.has(tag)) { if (seen.has(tag)) damaged(`more than one ${tag} chunk`); seen.add(tag); }
    const kind = METADATA_TAGS.has(tag) || tag[0] === 'x' ? 0 : tag === 'PALT' ? 1 : ALL_DATA.has(tag) ? 2 : -1;
    if (kind >= 0) { if (kind < phase) damaged(`the ${tag} chunk is out of order`); phase = kind; }
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const text = TEXT_CHUNKS.find((t) => t[1] === tag);
    if (text) {
      if (d.length > text[2]) damaged(`the ${tag} chunk is longer than ${text[2]} bytes`);
      if (tag === 'TVER' && d.length < 1) damaged('the TVER chunk is empty');
      p[text[0]] = bytesText(d);
    } else if (tag === 'DATE') {
      if (d.length < 8) damaged('the DATE chunk is too short');
      const time = Number(dv.getBigInt64(0, true));
      p.date = { time, tz: d.length >= 10 ? dv.getInt16(8, true) : null };
    } else if (tag === 'DVER') {
      if (d.length < 4) damaged('the DVER chunk is too short');
      dver = dv.getUint32(0, true);
    } else if (tag === 'IMAG') {
      if (d.length < 6) damaged('the IMAG chunk is too short');
      const w = dv.getUint16(0, true), h = dv.getUint16(2, true);
      if (d[4] === 0 && d.length < 6 + w * h * 2) damaged('the IMAG chunk is too short for its picture');
      if (d[5] === 0 && !p.image) p.image = d;
    } else if (tag === EDITOR_TAG) {
      try { p.editor = JSON.parse(bytesText(d)) || {}; } catch { p.editor = {}; }
    } else if (tag[0] === 'x') {
      p.extra.push({ tag, data: d });
    } else if (tag === 'PALT') {
      if (d.length < 4 + 1024) damaged('the PALT chunk is too short');
      const first = d[0], count = d[1];
      if (count < 1 || count > 16 || first + count > 16) damaged('the PALT chunk has a bad bank range');
      if (d.length !== 4 + count * 1024) damaged('the PALT chunk length does not match its banks');
      p.palFirst = first;
      for (let i = 0; i < count; i++) p.banks.push(unpackPixels(d, 1, 256, 4 + i * 1024));
    } else if (kind === 2) data.push({ tag, data: d, dv });
    // any other tag: a newer registry chunk, skipped
  }
  if (!seen.has('NAME')) damaged('the NAME chunk is missing');
  if (dver === null) damaged('the DVER chunk is missing');
  if (!DATA_TAGS[dver]) throw new FormatError(`unsupported version (DVER ${dver})`, 'unsupported');
  // Version 1 numbers sprites and tile sets apart, and animations name sprites: where each went in the images.
  const spriteAt = [];
  for (const { tag, data: d, dv } of data) {
    if (!DATA_TAGS[dver].includes(tag)) damaged(`a version ${dver} graphics file has no ${tag} chunk`);
    if (tag === 'TILE') {
      const i = p.images.length;
      if (d.length < 24) damaged(`tile set ${i} is too short`);
      const format = d[16], size = d[17], bank = d[18], count = dv.getUint32(20, true);
      if (!validFormat(format)) damaged(`tile set ${i} has an unknown pixel format ${format}`);
      if (size !== 8 && size !== 16) damaged(`tile set ${i} has tiles of ${size} pixels (8 or 16)`);
      if (bank > 15) damaged(`tile set ${i} has palette bank ${bank}`);
      if (count < 1 || count > MAX_FRAMES + 1) damaged(`tile set ${i} has ${count} tiles (1-65536)`);
      const n = size * size;
      if (d.length !== 24 + count * n * BYTES_PER_PIXEL[format]) damaged(`tile set ${i}: the length does not match its tiles`);
      if (count > MAX_FRAMES) throw new FormatError(`tile set ${i} has 65536 tiles; an image holds 65535 frames at most`, 'unsupported');
      const all = unpackPixels(d, format, count * n, 24);
      p.images.push({ name: readName(d), w: size, h: size, format, bank, ox: 0, oy: 0, frames: Array.from({ length: count }, (_, k) => all.slice(k * n, (k + 1) * n)) });
    } else if (tag === 'SPRT' || tag === IMAGE_TAG) {
      const i = p.images.length, what = tag === 'SPRT' ? `sprite ${spriteAt.length}` : `image ${i}`;
      if (d.length < 28) damaged(`${what} is too short`);
      const w = dv.getUint16(16, true), h = dv.getUint16(18, true), format = d[20], bank = d[21], frames = dv.getUint16(22, true);
      if (w < 1 || w > MAX_SIZE || h < 1 || h > MAX_SIZE) damaged(`${what} is ${w} x ${h} (1-256)`);
      if (!validFormat(format)) damaged(`${what} has an unknown pixel format ${format}`);
      if (bank > 15) damaged(`${what} has palette bank ${bank}`);
      if (frames < 1) damaged(`${what} has no frames`);
      const n = w * h;
      if (d.length !== 28 + frames * n * BYTES_PER_PIXEL[format]) damaged(`${what}: the length does not match its frames`);
      const all = unpackPixels(d, format, frames * n, 28);
      if (tag === 'SPRT') spriteAt.push(i);
      p.images.push({ name: readName(d), w, h, format, bank, ox: dv.getInt16(24, true), oy: dv.getInt16(26, true),
        frames: Array.from({ length: frames }, (_, k) => all.slice(k * n, (k + 1) * n)) });
    } else if (tag === 'ANIM') {
      const i = p.anims.length;
      if (d.length < 24) damaged(`animation ${i} is too short`);
      const count = dv.getUint16(20, true);
      if (count < 1 || count > MAX_ENTRIES) damaged(`animation ${i} has ${count} entries (1-1024)`);
      if (d.length !== 24 + count * 4) damaged(`animation ${i}: the length does not match its entries`);
      const entries = [];
      for (let k = 0; k < count; k++) {
        const e = { frame: dv.getUint16(24 + 4 * k, true), ticks: dv.getUint16(26 + 4 * k, true) };
        if (e.ticks < 1) damaged(`animation ${i}, entry ${k} lasts 0 ticks`);
        entries.push(e);
      }
      p.anims.push({ name: readName(d), image: dv.getUint16(16, true), tile: dver === 1 ? 0 : dv.getUint16(22, true), flags: d[18] & 3, entries });
    }
  }
  if (!p.banks.length && !p.images.length) damaged(dver === 1 ? 'the file has no PALT, TILE or SPRT chunk' : `the file has no PALT or ${IMAGE_TAG} chunk`);
  p.anims.forEach((a, i) => {
    if (dver === 1) {
      if (a.image >= spriteAt.length) damaged(`animation ${i} shows sprite ${a.image}, the file has ${spriteAt.length}`);
      a.image = spriteAt[a.image];
    }
    const s = p.images[a.image];
    if (!s) damaged(`animation ${i} shows image ${a.image}, the file has ${p.images.length}`);
    if (a.tile >= s.frames.length) damaged(`animation ${i} animates tile ${a.tile} of ${s.frames.length}`);
    a.entries.forEach((e, k) => { if (e.frame >= s.frames.length) damaged(`animation ${i}, entry ${k} shows frame ${e.frame} of ${s.frames.length}`); });
  });
  return p;
}

// ---------------------------------------------------------------- keeping animations right

// After images are reordered or deleted: order[newIndex] = oldIndex. Animations of a deleted image are dropped.
export function remapImages(p, order) {
  const where = new Map(order.map((old, i) => [old, i]));
  p.anims = p.anims.filter((a) => where.has(a.image));
  for (const a of p.anims) a.image = where.get(a.image);
}

// The frame map for an order (order[newIndex] = oldIndex): the new number of an old frame, or -1 if it is gone.
export const orderMap = (order) => { const where = new Map(order.map((old, i) => [old, i])); return (f) => (where.has(f) ? where.get(f) : -1); };

// After an image's frames change number: map(oldFrame) gives the new number, or -1 for a frame
// that is gone (an order array is taken too, see orderMap). Entries of gone frames are dropped, and
// an animation left with none shows frame 0. A gone animated tile becomes the first entry's frame
// (or none, if that is frame 0).
export function remapFrames(p, image, map) {
  const m = Array.isArray(map) ? orderMap(map) : map;
  for (const a of p.anims) {
    if (a.image !== image) continue;
    a.entries = a.entries.map((e) => ({ frame: m(e.frame), ticks: e.ticks })).filter((e) => e.frame >= 0);
    if (!a.entries.length) a.entries = [{ frame: 0, ticks: 8 }];
    if (a.tile) { const t = m(a.tile); a.tile = t >= 1 ? t : a.entries[0].frame; }
  }
}

// After a frame is put in at `at` (the frames from there on move up one).
export const insertMap = (at) => (f) => (f >= at ? f + 1 : f);

// The frame numbers after an image of 8 x 8 or 16 x 16 tiles is made `to` pixels from `from` (retileImage):
// 8 to 16 joins tiles 1-4 into tile 1, 16 to 8 cuts tile 1 into 1-4 (a frame then shows its top left quarter).
export const retileMap = (from, to) => (t) => (t < 1 || from === to ? t : from === 8 ? 1 + Math.floor((t - 1) / 4) : 1 + 4 * (t - 1));

// Moving one element of a list, and the order map remapImages / remapFrames take.
export function moveOrder(length, from, to) {
  const order = Array.from({ length }, (_, i) => i);
  const [x] = order.splice(from, 1);
  order.splice(to, 0, x);
  return order;
}
export const applyOrder = (list, order) => order.map((i) => list[i]);

// ---------------------------------------------------------------- playing animations

// The order an animation shows its entries in: ping-pong goes back and
// forth (the end entries shown once a turn); without loop it ends where it
// started (ping-pong) or on the last entry.
export function animPath(a) {
  const n = a.entries.length, fwd = Array.from({ length: n }, (_, i) => i);
  if (!(a.flags & ANIM_PINGPONG) || n < 2) return fwd;
  const back = fwd.slice(1, -1).reverse();
  return a.flags & ANIM_LOOP ? [...fwd, ...back] : [...fwd, ...back, 0];
}

// What an animation shows `tick` ticks after it starts: { asset, w, h, buf, entry, done, frame }.
export function animPicture(p, a, tick) {
  const { entry, done } = animEntryAt(a, tick);
  const s = p.images[a.image], f = Math.min(a.entries[entry].frame, s.frames.length - 1);
  return { asset: s, w: s.w, h: s.h, buf: s.frames[f], entry, done, frame: f };
}

// The entry shown `tick` ticks (1/60 s) after an animation starts: { entry, done }.
export function animEntryAt(a, tick) {
  const path = animPath(a), total = path.reduce((n, k) => n + a.entries[k].ticks, 0);
  let t = tick;
  if (a.flags & ANIM_LOOP) t %= total;
  else if (t >= total) return { entry: path[path.length - 1], done: true };
  for (const k of path) { if (t < a.entries[k].ticks) return { entry: k, done: false }; t -= a.entries[k].ticks; }
  return { entry: path[path.length - 1], done: true };
}
