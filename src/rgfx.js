// SPDX-License-Identifier: GPL-3.0-only
// Minoarc graphics files (.rgfx, the minoarc repository's
// docs/graphics-format.md, chunks PALT, TILE, SPRT and ANIM in
// docs/file-chunks.md 2.30-2.33, and TANM, tile animations): a graphics file read from and written to one,
// with every rule of the format checked, and the raw pixel data a game
// copies to video memory.
//
// A graphics file:
//   { name, auth, desc, licn, tver, date: { time, tz } or null,
//     palFirst, banks: [Uint32Array(256) ARGB, ...] (banks palFirst on, none if no PALT),
//     tilesets: [{ name, format, size, bank, tiles: [Uint32Array(size * size)] }],
//     sprites: [{ name, w, h, format, bank, ox, oy, frames: [Uint32Array(w * h)] }],
//     anims: [{ name, sprite, flags, entries: [{ frame, ticks }] }          (a sprite's animation, ANIM)
//             or { name, tileSet, tile, flags, entries: [{ tile, ticks }] }], (a tile animation, TANM)
//     image: an IMAG chunk's data or null, kept as it is,
//     editor: the editor's editing state (the private chunk xSTD, JSON),
//     extra: [{ tag, data }] other private chunks, kept as they are }
// Pixels are values in the asset's format (src/pixels.js).

import { FormatError, bytesText, concatBytes, readChunks, textBytes, writeChunks } from './container.js';
import { BYTES_PER_PIXEL, TRANSPARENT, VFMT_INDEXED8, packPixels, unpackPixels, validFormat } from './pixels.js';
import { defaultPalette } from './quantize.js';

export const RGFX_MAGIC = 'RGFX', RGFX_DVER = 1, EDITOR_TAG = 'xSTD';
export const NAME_BYTES = 16, MAX_TILES = 65536, MAX_FRAMES = 65535, MAX_SPRITE = 256, MAX_ENTRIES = 1024, MAX_BANKS = 16;
export const ANIM_LOOP = 1, ANIM_PINGPONG = 2;
// Text chunks: [field, tag, max bytes]
export const TEXT_CHUNKS = [['name', 'NAME', 64], ['auth', 'AUTH', 128], ['desc', 'DESC', 1024], ['licn', 'LICN', 1024], ['tver', 'TVER', 32]];
const METADATA_TAGS = new Set(['NAME', 'AUTH', 'DESC', 'LICN', 'DATE', 'TVER', 'DVER', 'IMAG']);
const ONCE_TAGS = new Set(['NAME', 'AUTH', 'DESC', 'LICN', 'DATE', 'TVER', 'DVER', 'PALT']);
// Registry tags a graphics file must not hold: readers skip them.
const NOT_IN_RGFX = new Set(['GAME', 'PLAY', 'DURN', 'NEED', 'CODE', 'VSYS', 'ASYS', 'FILE', 'DATA', 'SONG', 'INST', 'SMPL',
  'HBIN', 'LANG', 'KEYB', 'SAVL', 'MARG', 'SEQN', 'VOLM', 'TZON']);

// ---------------------------------------------------------------- new things

export function newTileSet(name = 'tiles', { format = VFMT_INDEXED8, size = 8, bank = 0, count = 16 } = {}) {
  return { name, format, size, bank, tiles: Array.from({ length: count }, () => new Uint32Array(size * size).fill(TRANSPARENT[format])) };
}

export function newSprite(name = 'sprite', { w = 16, h = 16, format = VFMT_INDEXED8, bank = 0, frames = 1, ox = 0, oy = 0 } = {}) {
  return { name, w, h, format, bank, ox, oy, frames: Array.from({ length: frames }, () => new Uint32Array(w * h).fill(TRANSPARENT[format])) };
}

export function newAnim(name = 'anim', sprite = 0, entries = [{ frame: 0, ticks: 8 }], flags = ANIM_LOOP) {
  return { name, sprite, flags, entries: entries.map((e) => ({ ...e })) };
}

// A tile animation: the tile `tile` of a tile set (the one a tile map places) shows
// the entries' tiles in turn, as water or a torch does. A game copies the pixels of
// the entry's tile over the animated tile's in video memory when the entry changes,
// so every place on a map that shows the tile animates together.
export function newTileAnim(name = 'tile anim', tileSet = 0, tile = 1, entries = [{ tile, ticks: 8 }], flags = ANIM_LOOP) {
  return { name, tileSet, tile, flags, entries: entries.map((e) => ({ tile: e.tile, ticks: e.ticks })) };
}
export const isTileAnim = (a) => a.tileSet !== undefined;

// What the editor starts with: the default palette in bank 0, one 8 x 8 tile set and one 16 x 16 sprite, both INDEXED8.
export function newGraphics() {
  return { name: 'Untitled', auth: '', desc: '', licn: '', tver: '', date: null,
    palFirst: 0, banks: [defaultPalette()],
    tilesets: [newTileSet('tiles')], sprites: [newSprite('sprite')], anims: [],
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
  if (!p.banks.length && !p.tilesets.length && !p.sprites.length) bad.push('a graphics file needs a palette, a tile set or a sprite');
  p.tilesets.forEach((t, i) => {
    const what = `tile set ${i} (${t.name})`;
    if (!validFormat(t.format)) bad.push(`${what}: unknown pixel format`);
    if (t.size !== 8 && t.size !== 16) bad.push(`${what}: tiles must be 8 or 16 pixels`);
    if (!(t.bank >= 0 && t.bank < 16)) bad.push(`${what}: palette bank must be 0-15`);
    if (t.tiles.length < 1 || t.tiles.length > MAX_TILES) bad.push(`${what}: 1-65536 tiles`);
    if (t.tiles.some((x) => x.length !== t.size * t.size)) bad.push(`${what}: a tile is the wrong size`);
  });
  p.sprites.forEach((s, i) => {
    const what = `sprite ${i} (${s.name})`;
    if (!validFormat(s.format)) bad.push(`${what}: unknown pixel format`);
    if (!(s.w >= 1 && s.w <= MAX_SPRITE && s.h >= 1 && s.h <= MAX_SPRITE)) bad.push(`${what}: size must be 1-256 pixels`);
    if (!(s.bank >= 0 && s.bank < 16)) bad.push(`${what}: palette bank must be 0-15`);
    if (s.frames.length < 1 || s.frames.length > MAX_FRAMES) bad.push(`${what}: 1-65535 frames`);
    if (s.frames.some((f) => f.length !== s.w * s.h)) bad.push(`${what}: a frame is the wrong size`);
    if (s.ox < -32768 || s.ox > 32767 || s.oy < -32768 || s.oy > 32767) bad.push(`${what}: origin out of range`);
  });
  p.anims.forEach((a, i) => {
    const what = `animation ${i} (${a.name})`;
    if (isTileAnim(a)) {
      const t = p.tilesets[a.tileSet], n = t ? t.tiles.length : 0;
      if (!t) bad.push(`${what}: no tile set ${a.tileSet}`);
      if (t && !(a.tile >= 1 && a.tile < n)) bad.push(`${what}: animates tile ${a.tile}, the tile set has tiles 1-${n - 1}`);
      if (a.entries.length < 1 || a.entries.length > MAX_ENTRIES) bad.push(`${what}: 1-1024 entries`);
      a.entries.forEach((e, k) => {
        if (t && !(e.tile >= 1 && e.tile < n)) bad.push(`${what}: entry ${k} shows tile ${e.tile}, the tile set has tiles 1-${n - 1}`);
        if (!(e.ticks >= 1 && e.ticks <= 65535)) bad.push(`${what}: entry ${k} must last 1-65535 ticks`);
      });
      return;
    }
    const s = p.sprites[a.sprite];
    if (!s) bad.push(`${what}: no sprite ${a.sprite}`);
    if (a.entries.length < 1 || a.entries.length > MAX_ENTRIES) bad.push(`${what}: 1-1024 entries`);
    a.entries.forEach((e, k) => {
      if (s && !(e.frame >= 0 && e.frame < s.frames.length)) bad.push(`${what}: entry ${k} shows frame ${e.frame}, the sprite has ${s.frames.length}`);
      if (!(e.ticks >= 1 && e.ticks <= 65535)) bad.push(`${what}: entry ${k} must last 1-65535 ticks`);
    });
  });
  return bad;
}

// ---------------------------------------------------------------- writing

export function tilesetBytes(t) {
  const n = t.size * t.size, all = new Uint32Array(t.tiles.length * n);
  t.tiles.forEach((x, i) => all.set(x, i * n));
  return packPixels(all, t.format);
}

export function spriteBytes(s) {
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

export function tileChunk(t) {
  const head = new Uint8Array(24), dv = new DataView(head.buffer);
  head.set(nameBytes(t.name));
  head[16] = t.format; head[17] = t.size; head[18] = t.bank;
  dv.setUint32(20, t.tiles.length, true);
  return concatBytes([head, tilesetBytes(t)]);
}

export function spriteChunk(s) {
  const head = new Uint8Array(28), dv = new DataView(head.buffer);
  head.set(nameBytes(s.name));
  dv.setUint16(16, s.w, true); dv.setUint16(18, s.h, true);
  head[20] = s.format; head[21] = s.bank;
  dv.setUint16(22, s.frames.length, true);
  dv.setInt16(24, s.ox, true); dv.setInt16(26, s.oy, true);
  return concatBytes([head, spriteBytes(s)]);
}

export function animChunk(a) {
  const out = new Uint8Array(24 + 4 * a.entries.length), dv = new DataView(out.buffer);
  out.set(nameBytes(a.name));
  dv.setUint16(16, a.sprite, true);
  out[18] = a.flags & 3;
  dv.setUint16(20, a.entries.length, true);
  a.entries.forEach((e, i) => { dv.setUint16(24 + 4 * i, e.frame, true); dv.setUint16(26 + 4 * i, e.ticks, true); });
  return out;
}

// TANM, laid out as ANIM: name (16 bytes), tile set (uint16), flags (uint8), a zero byte,
// entry count (uint16), the animated tile (uint16), then entries of tile and ticks (uint16 each).
export function tanmChunk(a) {
  const out = new Uint8Array(24 + 4 * a.entries.length), dv = new DataView(out.buffer);
  out.set(nameBytes(a.name));
  dv.setUint16(16, a.tileSet, true);
  out[18] = a.flags & 3;
  dv.setUint16(20, a.entries.length, true);
  dv.setUint16(22, a.tile, true);
  a.entries.forEach((e, i) => { dv.setUint16(24 + 4 * i, e.tile, true); dv.setUint16(26 + 4 * i, e.ticks, true); });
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
  for (const t of p.tilesets) chunks.push({ tag: 'TILE', data: tileChunk(t) });
  for (const s of p.sprites) chunks.push({ tag: 'SPRT', data: spriteChunk(s) });
  for (const a of p.anims) chunks.push(isTileAnim(a) ? { tag: 'TANM', data: tanmChunk(a) } : { tag: 'ANIM', data: animChunk(a) });
  return writeChunks(RGFX_MAGIC, chunks);
}

// ---------------------------------------------------------------- reading

// A graphics file from a .rgfx file. Throws FormatError: code 'damaged', 'type'
// (not a graphics file) or 'unsupported' (a DVER or container version this does not read).
export function readRgfx(buf) {
  const chunks = readChunks(buf, RGFX_MAGIC);
  const p = { name: '', auth: '', desc: '', licn: '', tver: '', date: null, palFirst: 0, banks: [],
    tilesets: [], sprites: [], anims: [], image: null, editor: {}, extra: [] };
  const seen = new Set();
  let phase = 0, dver = null;
  const damaged = (m) => { throw new FormatError(m); };
  for (const { tag, data } of chunks) {
    if (NOT_IN_RGFX.has(tag)) continue;
    if (ONCE_TAGS.has(tag)) { if (seen.has(tag)) damaged(`more than one ${tag} chunk`); seen.add(tag); }
    const kind = METADATA_TAGS.has(tag) || tag[0] === 'x' ? 0 : tag === 'PALT' ? 1 : ['TILE', 'SPRT', 'ANIM', 'TANM'].includes(tag) ? 2 : -1;
    if (kind >= 0) { if (kind < phase) damaged(`the ${tag} chunk is out of order`); phase = kind; }
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const text = TEXT_CHUNKS.find((t) => t[1] === tag);
    if (text) {
      if (data.length > text[2]) damaged(`the ${tag} chunk is longer than ${text[2]} bytes`);
      if (tag === 'TVER' && data.length < 1) damaged('the TVER chunk is empty');
      p[text[0]] = bytesText(data);
    } else if (tag === 'DATE') {
      if (data.length < 8) damaged('the DATE chunk is too short');
      const time = Number(dv.getBigInt64(0, true));
      p.date = { time, tz: data.length >= 10 ? dv.getInt16(8, true) : null };
    } else if (tag === 'DVER') {
      if (data.length < 4) damaged('the DVER chunk is too short');
      dver = dv.getUint32(0, true);
    } else if (tag === 'IMAG') {
      if (data.length < 6) damaged('the IMAG chunk is too short');
      const w = dv.getUint16(0, true), h = dv.getUint16(2, true);
      if (data[4] === 0 && data.length < 6 + w * h * 2) damaged('the IMAG chunk is too short for its picture');
      if (data[5] === 0 && !p.image) p.image = data;
    } else if (tag === EDITOR_TAG) {
      try { p.editor = JSON.parse(bytesText(data)) || {}; } catch { p.editor = {}; }
    } else if (tag[0] === 'x') {
      p.extra.push({ tag, data });
    } else if (tag === 'PALT') {
      if (data.length < 4 + 1024) damaged('the PALT chunk is too short');
      const first = data[0], count = data[1];
      if (count < 1 || count > 16 || first + count > 16) damaged('the PALT chunk has a bad bank range');
      if (data.length !== 4 + count * 1024) damaged('the PALT chunk length does not match its banks');
      p.palFirst = first;
      for (let i = 0; i < count; i++) p.banks.push(unpackPixels(data, 1, 256, 4 + i * 1024));
    } else if (tag === 'TILE') {
      const i = p.tilesets.length;
      if (data.length < 24) damaged(`tile set ${i} is too short`);
      const format = data[16], size = data[17], bank = data[18], count = dv.getUint32(20, true);
      if (!validFormat(format)) damaged(`tile set ${i} has an unknown pixel format ${format}`);
      if (size !== 8 && size !== 16) damaged(`tile set ${i} has tiles of ${size} pixels (8 or 16)`);
      if (bank > 15) damaged(`tile set ${i} has palette bank ${bank}`);
      if (count < 1 || count > MAX_TILES) damaged(`tile set ${i} has ${count} tiles (1-65536)`);
      const n = size * size;
      if (data.length !== 24 + count * n * BYTES_PER_PIXEL[format]) damaged(`tile set ${i}: the length does not match its tiles`);
      const all = unpackPixels(data, format, count * n, 24);
      p.tilesets.push({ name: readName(data), format, size, bank, tiles: Array.from({ length: count }, (_, k) => all.slice(k * n, (k + 1) * n)) });
    } else if (tag === 'SPRT') {
      const i = p.sprites.length;
      if (data.length < 28) damaged(`sprite ${i} is too short`);
      const w = dv.getUint16(16, true), h = dv.getUint16(18, true), format = data[20], bank = data[21], frames = dv.getUint16(22, true);
      if (w < 1 || w > MAX_SPRITE || h < 1 || h > MAX_SPRITE) damaged(`sprite ${i} is ${w} x ${h} (1-256)`);
      if (!validFormat(format)) damaged(`sprite ${i} has an unknown pixel format ${format}`);
      if (bank > 15) damaged(`sprite ${i} has palette bank ${bank}`);
      if (frames < 1) damaged(`sprite ${i} has no frames`);
      const n = w * h;
      if (data.length !== 28 + frames * n * BYTES_PER_PIXEL[format]) damaged(`sprite ${i}: the length does not match its frames`);
      const all = unpackPixels(data, format, frames * n, 28);
      p.sprites.push({ name: readName(data), w, h, format, bank, ox: dv.getInt16(24, true), oy: dv.getInt16(26, true),
        frames: Array.from({ length: frames }, (_, k) => all.slice(k * n, (k + 1) * n)) });
    } else if (tag === 'ANIM') {
      const i = p.anims.length;
      if (data.length < 24) damaged(`animation ${i} is too short`);
      const count = dv.getUint16(20, true);
      if (count < 1 || count > MAX_ENTRIES) damaged(`animation ${i} has ${count} entries (1-1024)`);
      if (data.length !== 24 + count * 4) damaged(`animation ${i}: the length does not match its entries`);
      const entries = [];
      for (let k = 0; k < count; k++) {
        const e = { frame: dv.getUint16(24 + 4 * k, true), ticks: dv.getUint16(26 + 4 * k, true) };
        if (e.ticks < 1) damaged(`animation ${i}, entry ${k} lasts 0 ticks`);
        entries.push(e);
      }
      p.anims.push({ name: readName(data), sprite: dv.getUint16(16, true), flags: data[18] & 3, entries });
    } else if (tag === 'TANM') {
      const i = p.anims.length;
      if (data.length < 24) damaged(`animation ${i} is too short`);
      const count = dv.getUint16(20, true);
      if (count < 1 || count > MAX_ENTRIES) damaged(`animation ${i} has ${count} entries (1-1024)`);
      if (data.length !== 24 + count * 4) damaged(`animation ${i}: the length does not match its entries`);
      const entries = [];
      for (let k = 0; k < count; k++) {
        const e = { tile: dv.getUint16(24 + 4 * k, true), ticks: dv.getUint16(26 + 4 * k, true) };
        if (e.ticks < 1) damaged(`animation ${i}, entry ${k} lasts 0 ticks`);
        entries.push(e);
      }
      p.anims.push({ name: readName(data), tileSet: dv.getUint16(16, true), tile: dv.getUint16(22, true), flags: data[18] & 3, entries });
    }
    // any other tag: a newer registry chunk, skipped
  }
  if (!seen.has('NAME')) damaged('the NAME chunk is missing');
  if (dver === null) damaged('the DVER chunk is missing');
  if (dver !== RGFX_DVER) throw new FormatError(`unsupported version (DVER ${dver})`, 'unsupported');
  if (!p.banks.length && !p.tilesets.length && !p.sprites.length) damaged('the file has no PALT, TILE or SPRT chunk');
  p.anims.forEach((a, i) => {
    if (isTileAnim(a)) {
      const t = p.tilesets[a.tileSet];
      if (!t) damaged(`animation ${i} animates tile set ${a.tileSet}, the file has ${p.tilesets.length}`);
      if (a.tile < 1 || a.tile >= t.tiles.length) damaged(`animation ${i} animates tile ${a.tile} of ${t.tiles.length}`);
      a.entries.forEach((e, k) => { if (e.tile < 1 || e.tile >= t.tiles.length) damaged(`animation ${i}, entry ${k} shows tile ${e.tile} of ${t.tiles.length}`); });
      return;
    }
    const s = p.sprites[a.sprite];
    if (!s) damaged(`animation ${i} shows sprite ${a.sprite}, the file has ${p.sprites.length}`);
    a.entries.forEach((e, k) => { if (e.frame >= s.frames.length) damaged(`animation ${i}, entry ${k} shows frame ${e.frame} of ${s.frames.length}`); });
  });
  return p;
}

// ---------------------------------------------------------------- keeping animations right

// After sprites are reordered or deleted: order[newIndex] = oldIndex. Animations of a deleted sprite are dropped.
export function remapSprites(p, order) {
  const where = new Map(order.map((old, i) => [old, i]));
  p.anims = p.anims.filter((a) => isTileAnim(a) || where.has(a.sprite));
  for (const a of p.anims) if (!isTileAnim(a)) a.sprite = where.get(a.sprite);
}

// After tile sets are reordered or deleted: order[newIndex] = oldIndex. Tile animations of a deleted tile set are dropped.
export function remapTileSets(p, order) {
  const where = new Map(order.map((old, i) => [old, i]));
  p.anims = p.anims.filter((a) => !isTileAnim(a) || where.has(a.tileSet));
  for (const a of p.anims) if (isTileAnim(a)) a.tileSet = where.get(a.tileSet);
}

// After a tile set's tiles change number: map(oldTile) gives the new number, or -1
// (or anything below 1) for a tile that is gone. Entries of gone tiles are dropped;
// a gone animated tile becomes the first entry's tile; an animation with no entry
// left is dropped. Returns how many animations were dropped.
export function remapTiles(p, tileSet, map) {
  const before = p.anims.length;
  p.anims = p.anims.filter((a) => {
    if (!isTileAnim(a) || a.tileSet !== tileSet) return true;
    a.entries = a.entries.map((e) => ({ tile: map(e.tile), ticks: e.ticks })).filter((e) => e.tile >= 1);
    if (!a.entries.length) return false;
    const t = map(a.tile);
    a.tile = t >= 1 ? t : a.entries[0].tile;
    return true;
  });
  return before - p.anims.length;
}

// The tile numbers after a tile set's tiles are made `to` pixels from `from` (src/api.js retileSet):
// 8 to 16 joins tiles 1-4 into tile 1, 16 to 8 cuts tile 1 into 1-4 (a tile then shows its top left quarter).
export const retileMap = (from, to) => (t) => (t < 1 || from === to ? t : from === 8 ? 1 + Math.floor((t - 1) / 4) : 1 + 4 * (t - 1));

// After a sprite's frames are reordered or deleted: order[newIndex] = oldIndex.
// Entries of a deleted frame are dropped; an animation left empty shows frame 0.
export function remapFrames(p, sprite, order) {
  const where = new Map(order.map((old, i) => [old, i]));
  for (const a of p.anims) {
    if (a.sprite !== sprite) continue;
    a.entries = a.entries.filter((e) => where.has(e.frame)).map((e) => ({ frame: where.get(e.frame), ticks: e.ticks }));
    if (!a.entries.length) a.entries = [{ frame: 0, ticks: 8 }];
  }
}

// Moving one element of a list, and the order map remapSprites / remapFrames take.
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

// What an animation shows `tick` ticks after it starts: the sprite frame or tile
// as { asset, w, h, buf, entry, done, frame } or { ..., tile }.
export function animPicture(p, a, tick) {
  const { entry, done } = animEntryAt(a, tick);
  if (isTileAnim(a)) {
    const t = p.tilesets[a.tileSet], k = Math.min(a.entries[entry].tile, t.tiles.length - 1);
    return { asset: t, w: t.size, h: t.size, buf: t.tiles[k], entry, done, tile: k };
  }
  const s = p.sprites[a.sprite], f = Math.min(a.entries[entry].frame, s.frames.length - 1);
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
