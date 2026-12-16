// SPDX-License-Identifier: GPL-3.0-only
// The editor's functions as tools, for scripts and AI agents: one table
// (API_TOOLS), each tool with a name, a title, a description, a JSON Schema
// of its input, whether it only reads, and what it does.
//
// The page offers them as document.minoarc.<name>(input) and, where the
// browser has WebMCP, as WebMCP tools (src/webmcp.js); the tests run them
// in Node on a graphics file in memory (memoryHost). docs/api.md is made from
// this table by scripts/api-doc.mjs.
//
// A tool works on a host: the graphics file, what is selected, and the undo
// steps. makeApi() checks the input against the schema, and wraps every
// tool that changes the graphics file in an undo step that is taken back whole
// if the tool fails. Tools never change a pixel array in place: they put
// a new one in its place, so an undo step that shares the old one keeps it.
// Tools marked `page` work on the editor itself (tool, view, colours); the
// page supplies what they do.

import { defaultPalette, makePalette } from './quantize.js';
import { FORMAT_NAMES, RGB565_TRANSPARENT, TRANSPARENT, VFMT_INDEXED8, VFMT_RGB565, argbToValue, rgb565ToArgb, toArgb } from './pixels.js';
import { decodePng, encodePng } from './png.js';
import { ANIM_LOOP, ANIM_PINGPONG, MAX_ENTRIES, MAX_FRAMES, MAX_TILES, animEntryAt, animPath, animPicture, applyOrder, bankColours, dateText, fitName, isTileAnim, moveOrder, newAnim, newGraphics, newSprite, newTileAnim, newTileSet, paletteBytes, readRgfx, remapFrames, remapSprites, remapTileSets, remapTiles, retileMap, spriteBytes, textDate, tilesetBytes, writeRgfx } from './rgfx.js';
import { cutSheet, dedupeTiles, ellipsePoints, flipH, flipV, floodPoints, linePoints, rectPoints, resizeBuffer, rotate90, sheetOf, shiftWrap } from './draw.js';
import { convertAsset, frameSheet, pictureFrames, pictureTiles, sheetPng, tileSheet } from './assets.js';

export const API_VERSION = 1;

// ---------------------------------------------------------------- base64

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = bytes[i] << 16 | (bytes[i + 1] || 0) << 8 | (bytes[i + 2] || 0);
    out += BASE64[n >> 18 & 63] + BASE64[n >> 12 & 63] + (i + 1 < bytes.length ? BASE64[n >> 6 & 63] : '=') + (i + 2 < bytes.length ? BASE64[n & 63] : '=');
  }
  return out;
}

// Base64 to bytes; a data URL ("data:image/png;base64,...") is taken too. Throws on anything else.
export function base64ToBytes(text, what = 'the data') {
  if (typeof text !== 'string') throw new Error(`${what} must be a base64 string or a data URL.`);
  let s = text.trim();
  const m = /^data:[^,]*;base64,/i.exec(s);
  if (m) s = s.slice(m[0].length);
  else if (/^data:/i.test(s)) throw new Error(`${what} is a data URL without ";base64,": only base64 data URLs are read.`);
  s = s.replace(/\s+/g, '').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]*$/.test(s) || s.length % 4 === 1) throw new Error(`${what} is not valid base64.`);
  const out = new Uint8Array(Math.floor(s.length * 3 / 4));
  let bits = 0, n = 0, k = 0;
  for (const c of s) {
    bits = bits << 6 | BASE64.indexOf(c); n += 6;
    if (n >= 8) { n -= 8; out[k++] = bits >> n & 255; }
  }
  return out;
}

// ---------------------------------------------------------------- input schemas and their check

const sInt = (description, minimum, maximum, def) => ({ type: 'integer', description, minimum, maximum, ...(def !== undefined && { default: def }) });
const sBool = (description, def) => ({ type: 'boolean', description, ...(def !== undefined && { default: def }) });
const sStr = (description, extra) => ({ type: 'string', description, ...extra });
const sObj = (properties, required = [], description) => ({ type: 'object', ...(description && { description }), properties, required, additionalProperties: false });

const S_SPRITE = sInt('The sprite\'s number, from 0.', 0, 65535);
const S_FRAME = sInt('The frame\'s number in the sprite, from 0.', 0, 65534);
const S_TILESET = sInt('The tile set\'s number, from 0.', 0, 65535);
const S_TILE = sInt('The tile\'s number in the tile set, from 0 (tile 0 is never drawn by the console).', 0, 65535);
const S_ANIM = sInt('The animation\'s number, from 0.', 0, 65535);
const S_BANK = sInt('A palette bank number, 0 to 15.', 0, 15);
const S_NAME = sStr('A name of at most 16 bytes of UTF-8.', { maxLength: 16 });
const S_FORMAT = sStr('The pixel format: INDEXED8 (a colour number 0-255 a pixel, 0 transparent, drawn with a palette bank), RGB565 (16-bit colour, magenta #ff00ff is transparent) or ARGB8888 (32-bit colour with alpha).',
  { enum: ['INDEXED8', 'RGB565', 'ARGB8888'] });
const S_COLOUR = { type: ['integer', 'string'], description: 'A colour. INDEXED8: a colour number 0-255 of the bank (0 is transparent), or "#rrggbb" for the nearest colour of the bank. RGB565 and ARGB8888: "#rrggbb" or "#rrggbbaa" (alpha 00-ff; in RGB565 alpha below 80 is transparent). "transparent" in every format.' };
const S_DITHER = sBool('Dither (Floyd-Steinberg) when colours are matched to a bank.', false);
const S_TARGET = sObj({ sprite: S_SPRITE, frame: S_FRAME, tileSet: S_TILESET, tile: S_TILE }, [],
  'A picture: {"sprite": n, "frame": n} (frame 0 if left out) or {"tileSet": n, "tile": n} (tile 1 if left out).');
const S_ENTRIES = { type: 'array', minItems: 1, maxItems: MAX_ENTRIES, description: 'The entries in the order they play, 1 to 1024: each shows a frame of the sprite (frame), or for a tile animation a tile of the tile set (tile, 1 on), for a number of ticks (1/60 s).',
  items: sObj({ frame: { ...S_FRAME, description: 'A sprite\'s animation: the frame shown, from 0.' }, tile: sInt('A tile animation: the tile shown, 1 to 65535.', 1, 65535),
    ticks: sInt('How long it shows, in ticks of 1/60 s, 1 to 65535.', 1, 65535, 8) }) };
const S_SCALE = (def, max) => sInt(`Each pixel drawn as scale x scale pixels, 1 to ${max}.`, 1, max, def);

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const TYPE_WORDS = { integer: 'a whole number', number: 'a number', string: 'a string', boolean: 'true or false', array: 'an array', object: 'an object', null: 'null' };

// The input checked against a schema, with defaults filled in; throws an Error that names the field.
export function checkInput(schema, v, where = 'input') {
  const types = [].concat(schema.type || []), t = typeOf(v);
  if (types.length && !types.includes(t) && !(t === 'integer' && types.includes('number')))
    throw new Error(`${where} must be ${types.map((x) => TYPE_WORDS[x]).join(' or ')}${t === 'undefined' ? '' : `, not ${JSON.stringify(v)}`}.`);
  if (t === 'integer' || t === 'number') {
    if (t === 'number' && !Number.isFinite(v)) throw new Error(`${where} must be a finite number.`);
    if ((schema.minimum !== undefined && v < schema.minimum) || (schema.maximum !== undefined && v > schema.maximum))
      throw new Error(`${where} must be from ${schema.minimum} to ${schema.maximum}, not ${v}.`);
  }
  if (t === 'string') {
    if (schema.enum && !schema.enum.includes(v)) throw new Error(`${where} must be one of ${schema.enum.map((x) => JSON.stringify(x)).join(', ')}, not ${JSON.stringify(v)}.`);
    if (schema.maxLength !== undefined && v.length > schema.maxLength) throw new Error(`${where} is ${v.length} characters long; ${schema.maxLength} at most.`);
  }
  if (t === 'array') {
    if (schema.minItems !== undefined && v.length < schema.minItems) throw new Error(`${where} needs at least ${schema.minItems} item${schema.minItems > 1 ? 's' : ''}.`);
    if (schema.maxItems !== undefined && v.length > schema.maxItems) throw new Error(`${where} has ${v.length} items; ${schema.maxItems} at most.`);
    return schema.items ? v.map((x, i) => checkInput(schema.items, x, `${where}[${i}]`)) : v.slice();
  }
  if (t === 'object' && schema.properties) {
    const out = {};
    for (const k of Object.keys(v)) {
      if (!(k in schema.properties)) throw new Error(`${where} has no field "${k}"; its fields are ${Object.keys(schema.properties).join(', ') || 'none'}.`);
      if (v[k] !== undefined) out[k] = checkInput(schema.properties[k], v[k], `${where}.${k}`);
    }
    for (const k of schema.required || []) if (out[k] === undefined) throw new Error(`${where}.${k} is required: ${schema.properties[k].description}`);
    for (const [k, s] of Object.entries(schema.properties)) if (out[k] === undefined && s.default !== undefined) out[k] = s.default;
    return out;
  }
  return v;
}

// ---------------------------------------------------------------- finding things

const IDX = VFMT_INDEXED8;
const KIND_LISTS = { tileSet: 'tilesets', sprite: 'sprites', animation: 'anims' };
const KIND_WORDS = { tileSet: 'tile set', sprite: 'sprite', animation: 'animation' };
const apiClamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const formatNumber = (name) => FORMAT_NAMES.indexOf(name);

function apiItem(p, kind, i) {
  const list = p[KIND_LISTS[kind]];
  if (list[i]) return list[i];
  throw new Error(list.length ? `There is no ${KIND_WORDS[kind]} ${i}: the ${KIND_WORDS[kind]}s are 0 to ${list.length - 1}.` : `There is no ${KIND_WORDS[kind]} ${i}: the graphics file has none.`);
}
function apiBank(p, n) {
  const b = bankColours(p, n);
  if (b) return b;
  throw new Error(p.banks.length ? `There is no bank ${n}: the banks are ${p.palFirst} to ${p.palFirst + p.banks.length - 1}.` : `There is no bank ${n}: the graphics file has no palette.`);
}
function apiName(name, list, base) {
  if (name === undefined) {
    const names = new Set(list.map((x) => x.name));
    if (!names.has(base)) return base;
    for (let i = 2; ; i++) { const n = fitName(`${base.slice(0, 12)} ${i}`); if (!names.has(n)) return n; }
  }
  if (fitName(name) !== name) throw new Error(`The name "${name}" is longer than 16 bytes of UTF-8.`);
  return name;
}
// The bank an INDEXED8 asset made now gets: the one asked for, the selected one, or the first; a default bank is added to a graphics file without one.
function apiNewBank(p, ctx, bank) {
  if (!p.banks.length) {
    if (bank !== undefined && bank !== 0) throw new Error(`There is no bank ${bank}: the graphics file has no palette (leave bank out to add a default bank 0).`);
    p.palFirst = 0; p.banks = [defaultPalette()];
    return 0;
  }
  if (bank !== undefined) { apiBank(p, bank); return bank; }
  const s = ctx.host.selection().bank;
  return bankColours(p, s) ? s : p.palFirst;
}

// A picture of a tile set or sprite: { asset, list, k, w, h, format, bank, label }.
function apiTarget(p, t, { write = false } = {}) {
  const hasS = t.sprite !== undefined, hasT = t.tileSet !== undefined;
  if (hasS === hasT) throw new Error('target needs either "sprite" (and "frame") or "tileSet" (and "tile").');
  if (hasS) {
    if (t.tile !== undefined) throw new Error('target: "tile" goes with "tileSet"; a sprite has "frame".');
    const s = apiItem(p, 'sprite', t.sprite), f = t.frame ?? 0;
    if (f >= s.frames.length) throw new Error(`Sprite ${t.sprite} has frames 0 to ${s.frames.length - 1}; there is no frame ${f}.`);
    return { asset: s, list: s.frames, k: f, w: s.w, h: s.h, format: s.format, bank: bankColours(p, s.bank), label: `sprite ${t.sprite} frame ${f}` };
  }
  if (t.frame !== undefined) throw new Error('target: "frame" goes with "sprite"; a tile set has "tile".');
  const ts = apiItem(p, 'tileSet', t.tileSet), k = t.tile ?? 1;
  if (k >= ts.tiles.length) throw new Error(`Tile set ${t.tileSet} has tiles 0 to ${ts.tiles.length - 1}; there is no tile ${k}.`);
  if (write && k === 0) throw new Error('Tile 0 is never drawn by the console and stays empty: draw on tiles 1 on.');
  return { asset: ts, list: ts.tiles, k, w: ts.size, h: ts.size, format: ts.format, bank: bankColours(p, ts.bank), label: `tile set ${t.tileSet} tile ${k}` };
}

// ---------------------------------------------------------------- colours

const hex2 = (n) => n.toString(16).padStart(2, '0');
export const colourHex = (c) => '#' + hex2(c >>> 16 & 255) + hex2(c >>> 8 & 255) + hex2(c & 255) + hex2(c >>> 24);
export function parseColour(s, where = 'colour') {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(String(s).trim());
  if (!m) throw new Error(`${where}: ${JSON.stringify(s)} is not a colour; write "#rrggbb", "#rrggbbaa" or "transparent".`);
  return ((m[2] ? parseInt(m[2], 16) : 255) << 24 | parseInt(m[1], 16)) >>> 0;
}
// A pixel value as JSON: a colour number for INDEXED8, else "#rrggbb" (RGB565), "#rrggbbaa" (ARGB8888) or "transparent".
export function pixelJson(format, v) {
  if (format === IDX) return v;
  if (format === VFMT_RGB565) return v === RGB565_TRANSPARENT ? 'transparent' : colourHex(rgb565ToArgb(v)).slice(0, 7);
  return v >>> 24 ? colourHex(v) : 'transparent';
}
// A colour given in JSON as a pixel value of the picture's format.
export function pixelValue(format, bank, c, where = 'colour') {
  if (c === 'transparent') return TRANSPARENT[format];
  if (typeof c === 'number') {
    if (format !== IDX) throw new Error(`${where}: a ${FORMAT_NAMES[format]} picture takes colours as "#rrggbb" or "#rrggbbaa", not numbers.`);
    if (!Number.isInteger(c) || c < 0 || c > 255) throw new Error(`${where}: a colour number is 0 to 255, not ${c}.`);
    return c;
  }
  const argb = parseColour(c, where);
  if (format === IDX && !bank) throw new Error(`${where}: the picture's bank does not exist, so "#rrggbb" cannot be matched to it.`);
  return argbToValue(format, argb, bank);
}

// ---------------------------------------------------------------- what the graphics file holds

const animTicks = (a) => animPath(a).reduce((n, k) => n + a.entries[k].ticks, 0);
export function graphicsSummary(p, selection) {
  const users = (n) => [...p.tilesets, ...p.sprites].filter((a) => a.format === IDX && a.bank === n).length;
  return {
    name: p.name, author: p.auth, description: p.desc, licence: p.licn, version: p.tver, date: dateText(p.date),
    firstBank: p.palFirst,
    banks: p.banks.map((_, i) => ({ bank: p.palFirst + i, usedBy: users(p.palFirst + i) })),
    tileSets: p.tilesets.map((t, i) => ({ index: i, name: t.name, format: FORMAT_NAMES[t.format], tileSize: t.size, bank: t.format === IDX ? t.bank : null, tiles: t.tiles.length })),
    sprites: p.sprites.map((s, i) => ({ index: i, name: s.name, format: FORMAT_NAMES[s.format], width: s.w, height: s.h, bank: s.format === IDX ? s.bank : null,
      frames: s.frames.length, originX: s.ox, originY: s.oy })),
    animations: p.anims.map((a, i) => ({ index: i, name: a.name, ...(isTileAnim(a) ? { tileSet: a.tileSet, tile: a.tile } : { sprite: a.sprite }),
      loop: !!(a.flags & ANIM_LOOP), pingPong: !!(a.flags & ANIM_PINGPONG),
      entries: a.entries.map((e) => (isTileAnim(a) ? { tile: e.tile, ticks: e.ticks } : { frame: e.frame, ticks: e.ticks })), ticks: animTicks(a) })),
    ...(selection && { selection }),
  };
}

// The selection kept pointing at things that exist: { kind, index, frame, tile, entry, bank }.
export function fixSelection(p, sel) {
  const list = (k) => p[KIND_LISTS[k]];
  if (!KIND_LISTS[sel.kind] || !list(sel.kind).length) sel.kind = p.sprites.length ? 'sprite' : p.tilesets.length ? 'tileSet' : p.anims.length ? 'animation' : 'sprite';
  sel.index = apiClamp(sel.index | 0, 0, Math.max(0, list(sel.kind).length - 1));
  const an = sel.kind === 'animation' ? p.anims[sel.index] : null;
  const s = sel.kind === 'sprite' ? p.sprites[sel.index] : an && !isTileAnim(an) ? p.sprites[an.sprite] : null;
  sel.frame = s ? apiClamp(sel.frame | 0, 0, s.frames.length - 1) : 0;
  const t = sel.kind === 'tileSet' ? p.tilesets[sel.index] : null;
  sel.tile = t ? apiClamp(sel.tile | 0, 0, t.tiles.length - 1) : 1;
  const a = sel.kind === 'animation' ? p.anims[sel.index] : null;
  sel.entry = a ? apiClamp(sel.entry | 0, 0, a.entries.length - 1) : 0;
  sel.bank = p.banks.length ? apiClamp(sel.bank | 0, p.palFirst, p.palFirst + p.banks.length - 1) : 0;
  return sel;
}

// ---------------------------------------------------------------- assets

// A tile set's tiles made `size` x `size`: the tiles after tile 0 joined four by four
// (8 to 16: 1-4 become 1, in the order top left, top right, bottom left, bottom right) or each cut into four (16 to 8).
export function retileSet(t, size) {
  if (size === t.size) return;
  const fill = TRANSPARENT[t.format];
  const sheet = sheetOf(t.tiles.slice(1), t.size, t.size, t.size === 8 ? 2 : 1, fill);
  const pieces = t.tiles.length > 1 ? cutSheet(sheet.buf, sheet.w, sheet.h, size, size, fill) : [];
  if (pieces.length + 1 > MAX_TILES) throw new Error(`Cut into ${size} x ${size}, the tile set would have ${pieces.length + 1} tiles; 65536 at most.`);
  t.tiles = [new Uint32Array(size * size).fill(fill), ...pieces];
  t.size = size;
}

// The frame size a sheet most likely has: square frames along a strip, else the whole picture.
export function guessFrame(pw, ph) {
  if (pw % ph === 0 && ph <= 256) return [ph, ph];
  if (ph % pw === 0 && pw <= 256) return [pw, pw];
  if (pw <= 256 && ph <= 256) return [pw, ph];
  const fit = (n) => { for (let d = 256; d >= 8; d--) if (n % d === 0) return d; return Math.min(n, 256); };
  return [fit(pw), fit(ph)];
}

// A picture (decodePng) cut into tiles or frames, put into an asset or a new one; what Import PNG does.
// o: { into: 'sprite' | 'tileSet', index: an asset's number or null for a new one, replace, frameWidth, frameHeight
// (new sprites), tileSize (new tile sets), format (new assets), colours: 'bank' | 'new', bank, dither, skipEmpty,
// dedupe (tile sets), name (new assets) }. Returns { kind, index, added, bank, newBank, kept }.
export function importPicture(p, pic, o) {
  const tiles = o.into === 'tileSet', isNew = o.index == null, list = tiles ? p.tilesets : p.sprites;
  let a = isNew ? null : apiItem(p, o.into, o.index);
  const fmt = isNew ? o.format : a.format;
  let bankNo = isNew ? o.bank : a.bank, newBank = false;
  if (fmt === IDX && (!p.banks.length || o.colours === 'new')) {
    if (!isNew && p.banks.length) throw new Error('A new bank of the picture\'s colours is made only for a new sprite or tile set; an existing one keeps its bank.');
    if (p.banks.length && p.palFirst + p.banks.length >= 16) throw new Error('There is no room for a new bank: there are 16 banks (0-15) at most.');
    const b = makePalette(pic.argb, { order: pic.palette ? Array.from(pic.palette) : [] });
    if (!p.banks.length) { p.palFirst = 0; p.banks = [b]; } else p.banks.push(b);
    bankNo = p.palFirst + p.banks.length - 1; newBank = true;
  }
  const bank = fmt === IDX ? apiBank(p, bankNo) : bankColours(p, bankNo);
  const base = fitName(String(o.name || 'picture').replace(/\.[^.]*$/, '')) || 'picture';
  let added, kept;
  if (tiles) {
    const size = isNew ? o.tileSize : a.size;
    const pieces = pictureTiles(pic, size, fmt, bank, { dither: !!o.dither, skipEmpty: !!o.skipEmpty });
    if (isNew) { a = newTileSet(apiName(undefined, list, base), { format: fmt, size, bank: fmt === IDX ? bankNo : 0, count: 1 }); list.push(a); }
    a.tiles = o.replace ? [a.tiles[0], ...pieces] : a.tiles.concat(pieces);
    let map = (t) => t;
    if (o.dedupe) { const d = dedupeTiles(a.tiles); a.tiles = d.tiles; map = (t) => (t < d.map.length ? d.map[t] : -1); }
    if (a.tiles.length > MAX_TILES) { a.tiles = a.tiles.slice(0, MAX_TILES); kept = MAX_TILES; }
    if (!isNew) remapTiles(p, list.indexOf(a), (t) => { const n = map(t); return n < a.tiles.length ? n : -1; });
    added = pieces.length;
  } else {
    const w = isNew ? o.frameWidth : a.w, h = isNew ? o.frameHeight : a.h;
    const frames = pictureFrames(pic, w, h, fmt, bank, { dither: !!o.dither, max: MAX_FRAMES });
    if (isNew) { a = newSprite(apiName(undefined, list, base), { w, h, format: fmt, bank: fmt === IDX ? bankNo : 0 }); a.frames = frames; list.push(a); }
    else if (o.replace) {
      const keep = Array.from({ length: Math.min(a.frames.length, frames.length) }, (_, k) => k);
      a.frames = frames; remapFrames(p, list.indexOf(a), keep);
    } else {
      a.frames = a.frames.concat(frames);
      if (a.frames.length > MAX_FRAMES) { a.frames = a.frames.slice(0, MAX_FRAMES); kept = MAX_FRAMES; }
    }
    added = frames.length;
  }
  return { kind: o.into, index: list.indexOf(a), name: a.name, added, bank: fmt === IDX ? bankNo : null, newBank, ...(kept && { kept }) };
}

// Pixel values scaled up s times, nearest neighbour.
function scaleValues(buf, w, h, s) {
  if (s === 1) return buf;
  const out = new Uint32Array(w * s * h * s), W = w * s;
  for (let y = 0; y < h * s; y++) for (let x = 0; x < W; x++) out[y * W + x] = buf[Math.floor(y / s) * w + Math.floor(x / s)];
  return out;
}
const pngUrl = (bytes) => 'data:image/png;base64,' + bytesToBase64(bytes);
function checkArea(w, h, s) {
  if (w * s * h * s > 16777216) throw new Error(`The picture would be ${w * s} x ${h * s} pixels; make scale smaller (16 million pixels at most).`);
}

// The picture of a sprite frame, a tile, a whole sheet or an animation at a tick, from the input of exportPng / renderPng.
function apiPicture(p, input) {
  const given = ['sprite', 'tileSet', 'animation'].filter((k) => input[k] !== undefined);
  if (given.length !== 1) throw new Error('Give one of "sprite", "tileSet" or "animation".');
  if (input.animation !== undefined) {
    const an = apiItem(p, 'animation', input.animation);
    if (isTileAnim(an)) apiItem(p, 'tileSet', an.tileSet); else apiItem(p, 'sprite', an.sprite);
    const { done, ...pic } = animPicture(p, an, input.tick ?? 0);
    return pic;
  }
  if (input.sprite !== undefined) {
    if (input.tile !== undefined) throw new Error('"tile" goes with "tileSet".');
    const s = apiItem(p, 'sprite', input.sprite);
    if (input.frame === undefined) return { asset: s, ...frameSheet(s) };
    const t = apiTarget(p, { sprite: input.sprite, frame: input.frame });
    return { asset: s, w: t.w, h: t.h, buf: t.list[t.k] };
  }
  if (input.frame !== undefined) throw new Error('"frame" goes with "sprite".');
  const ts = apiItem(p, 'tileSet', input.tileSet);
  if (input.tile === undefined) return { asset: ts, ...tileSheet(ts) };
  const t = apiTarget(p, { tileSet: input.tileSet, tile: input.tile });
  return { asset: ts, w: t.w, h: t.h, buf: t.list[t.k] };
}

// ---------------------------------------------------------------- the tools

const changeList = (p, kind, i, to) => {
  const list = p[KIND_LISTS[kind]];
  apiItem(p, kind, i);
  if (to >= list.length) throw new Error(`"to" must be 0 to ${list.length - 1}.`);
  const order = moveOrder(list.length, i, to);
  p[KIND_LISTS[kind]] = applyOrder(list, order);
  if (kind === 'sprite') remapSprites(p, order);
  if (kind === 'tileSet') remapTileSets(p, order);
};
const copyOf = (a) => (a.tiles ? { ...a, tiles: a.tiles.slice() } : a.frames ? { ...a, frames: a.frames.slice() } : { ...a, entries: a.entries.map((e) => ({ ...e })) });

function checkEntries(p, sprite, entries) {
  const s = apiItem(p, 'sprite', sprite);
  entries.forEach((e, i) => {
    if (e.tile !== undefined) throw new Error(`entries[${i}] has "tile", which is for tile animations; an animation of a sprite shows frames.`);
    if (e.frame === undefined) throw new Error(`entries[${i}].frame is required: the frame of sprite ${sprite} it shows.`);
    if (e.frame >= s.frames.length) throw new Error(`entries[${i}].frame is ${e.frame}, but sprite ${sprite} has frames 0 to ${s.frames.length - 1}.`);
  });
  return entries.map((e) => ({ frame: e.frame, ticks: e.ticks }));
}
function checkTile(p, tileSet, tile, where) {
  const t = apiItem(p, 'tileSet', tileSet);
  if (tile < 1 || tile >= t.tiles.length) throw new Error(`${where} is ${tile}, but tile set ${tileSet} has tiles 1 to ${t.tiles.length - 1} to animate (tile 0 is never drawn).`);
  return tile;
}
function checkTileEntries(p, tileSet, entries) {
  entries.forEach((e, i) => {
    if (e.frame !== undefined) throw new Error(`entries[${i}] has "frame", which is for animations of sprites; a tile animation shows tiles.`);
    if (e.tile === undefined) throw new Error(`entries[${i}].tile is required: the tile of tile set ${tileSet} it shows.`);
    checkTile(p, tileSet, e.tile, `entries[${i}].tile`);
  });
  return entries.map((e) => ({ tile: e.tile, ticks: e.ticks }));
}

// Standard tools for list items: duplicate, delete, rename, move.
function listTools(kind, Kind, numberSchema) {
  const w = KIND_WORDS[kind];
  return [
    { name: `duplicate${Kind}`, title: `Duplicate a ${w}`, readOnly: false,
      description: `Adds a copy of a ${w} at the end of the list and selects it. Returns its number.`,
      inputSchema: sObj({ [kind]: numberSchema, name: { ...S_NAME, description: 'The copy\'s name; "<name> copy" if left out.' } }, [kind]),
      run(input, { p, host }) {
        const list = p[KIND_LISTS[kind]], a = apiItem(p, kind, input[kind]), c = copyOf(a);
        c.name = input.name !== undefined ? apiName(input.name, list) : apiName(undefined, list, fitName(a.name + ' copy'));
        list.push(c);
        host.select({ kind, index: list.length - 1 });
        return { index: list.length - 1, name: c.name };
      } },
    { name: `delete${Kind}`, title: `Delete a ${w}`, readOnly: false, destructive: true,
      description: `Deletes a ${w}; the ones after it move down one number.${kind === 'sprite' ? ' The animations that show it are deleted too; the others keep showing their sprites.' : kind === 'tileSet' ? ' Its tile animations are deleted too; the others keep animating their tile sets.' : ''}`,
      inputSchema: sObj({ [kind]: numberSchema }, [kind]),
      run(input, { p }) {
        const i = input[kind];
        apiItem(p, kind, i);
        if (kind === 'sprite') {
          const before = p.anims.length, order = p.sprites.map((_, k) => k).filter((k) => k !== i);
          p.sprites = applyOrder(p.sprites, order); remapSprites(p, order);
          return { deleted: i, deletedAnimations: before - p.anims.length };
        }
        if (kind === 'tileSet') {
          const before = p.anims.length, order = p.tilesets.map((_, k) => k).filter((k) => k !== i);
          p.tilesets = applyOrder(p.tilesets, order); remapTileSets(p, order);
          return { deleted: i, deletedAnimations: before - p.anims.length };
        }
        p[KIND_LISTS[kind]].splice(i, 1);
        return { deleted: i };
      } },
    { name: `rename${Kind}`, title: `Rename a ${w}`, readOnly: false, idempotent: true,
      description: `Gives a ${w} a new name (at most 16 bytes of UTF-8).`,
      inputSchema: sObj({ [kind]: numberSchema, name: S_NAME }, [kind, 'name']),
      run(input, { p }) { const a = apiItem(p, kind, input[kind]); a.name = apiName(input.name, []); return { index: input[kind], name: a.name }; } },
    { name: `move${Kind}`, title: `Move a ${w} in the list`, readOnly: false,
      description: `Moves a ${w} to another place in the list; the ones between shift by one.${kind === 'sprite' ? ' Animations keep showing the same sprites.' : kind === 'tileSet' ? ' Tile animations keep animating the same tile sets.' : ''} Returns the new order of numbers.`,
      inputSchema: sObj({ [kind]: numberSchema, to: sInt('The number it gets, from 0.', 0, 65535) }, [kind, 'to']),
      run(input, { p, host }) { changeList(p, kind, input[kind], input.to); host.select({ kind, index: input.to }); return { index: input.to }; } },
  ];
}

// The fields of a picture import (importPng, openFile of a PNG).
const IMPORT_FIELDS = { name: sStr('The picture\'s name, used for a new asset\'s name.', { default: 'picture' }),
      into: sStr('Where the pieces go.', { enum: ['newSprite', 'newTileSet', 'sprite', 'tileSet'], default: 'newSprite' }),
      index: sInt('The sprite or tile set for into "sprite" or "tileSet"; the selected one if left out.', 0, 65535),
      replace: sBool('Replace the frames (or tiles 1 on) instead of adding.', false),
      frameWidth: sInt('New sprite: frame width in pixels, 1 to 256.', 1, 256), frameHeight: sInt('New sprite: frame height in pixels, 1 to 256.', 1, 256),
      across: sInt('New sprite: frames across the picture (sets frameWidth).', 1, 65535), down: sInt('New sprite: frames down the picture (sets frameHeight).', 1, 65535),
      tileSize: sInt('New tile set: 8 or 16 pixels a side.', 8, 16, 8), format: { ...S_FORMAT, description: `New asset: ${S_FORMAT.description} INDEXED8 if left out.` },
      colours: sStr('INDEXED8: "bank" matches the colours to a bank, "new" makes a bank of the picture\'s colours.', { enum: ['bank', 'new'] }),
      bank: { ...S_BANK, description: 'With colours "bank" for a new asset: the bank; the selected one if left out.' },
      dither: S_DITHER, skipEmpty: sBool('Tile sets: leave out wholly transparent tiles.', false), dedupe: sBool('Tile sets: leave out repeated tiles afterwards.', false) };
// A file path, inside the MCP server's root folder; only where the host has files (the MCP server).
const S_PATH = (description) => ({ type: 'string', description: `${description} A path inside the MCP server's root folder (MCP server only).`, fileOnly: true });

const T_PIXELS = 'Pixels are colour numbers (INDEXED8) or "#rrggbb" / "#rrggbbaa" / "transparent" (RGB565, ARGB8888).';

export const API_TOOLS = [
  // ---- the graphics file
  { name: 'getGraphics', title: 'Describe the graphics file', readOnly: true,
    description: 'Returns the graphics file: its name, author, description, licence, version and date; the palette banks; every tile set (format, tile size in pixels, bank, number of tiles), sprite (format, width and height in pixels, bank, number of frames, origin) and animation (sprite, loop, ping-pong, entries of frame and ticks of 1/60 s; a tile animation has tileSet and the animated tile instead of sprite, and entries of tile and ticks); and what the editor has selected. Everything is numbered from 0.',
    inputSchema: sObj({}),
    run: (input, { p, host }) => graphicsSummary(p, host.selection()) },
  { name: 'setGraphicsInfo', title: 'Set the graphics file\'s name and details', readOnly: false, idempotent: true,
    description: 'Sets any of the graphics file\'s metadata: name (64 bytes of UTF-8 at most), author (128), description (1024), licence (1024, an SPDX identifier such as "CC-BY-4.0" or free text), version (32) and date ("YYYY-MM-DD", "YYYY-MM" or "YYYY"; "" for none). Fields left out stay as they are.',
    inputSchema: sObj({ name: sStr('The graphics file\'s name.'), author: sStr('Who made it.'), description: sStr('What it is.'), licence: sStr('Its licence.'),
      version: sStr('Its version, such as "1.0".'), date: sStr('Its date, "YYYY-MM-DD", "YYYY-MM" or "YYYY"; "" for none.') }),
    run(input, { p }) {
      for (const [k, f, max] of [['name', 'name', 64], ['author', 'auth', 128], ['description', 'desc', 1024], ['licence', 'licn', 1024], ['version', 'tver', 32]]) {
        if (input[k] === undefined) continue;
        const n = new TextEncoder().encode(input[k]).length;
        if (n > max) throw new Error(`${k} is ${n} bytes of UTF-8; ${max} at most.`);
        if (k === 'name' && !input[k]) throw new Error('name must not be empty.');
        p[f] = input[k];
      }
      if (input.date !== undefined) {
        const d = textDate(input.date.trim());
        if (input.date.trim() && !d) throw new Error(`date ${JSON.stringify(input.date)} is not "YYYY-MM-DD", "YYYY-MM" or "YYYY".`);
        p.date = d;
      }
      return graphicsSummary(p);
    } },
  { name: 'newGraphics', title: 'Start a new graphics file', readOnly: false, destructive: true,
    description: 'Starts a new graphics file: the default palette in bank 0, one tile set of 16 tiles of 8 x 8 pixels and one sprite of 16 x 16 pixels, both INDEXED8. In the page with a project open it is added to the project, the one open before is kept, and the undo history starts afresh; elsewhere it replaces the graphics file and undo brings the old one back.',
    inputSchema: sObj({}),
    run(input, { host }) { const p = newGraphics(); host.replace(p); if (host.files) host.files.opened = null; host.select({ kind: 'sprite', index: 0, frame: 0 }); return graphicsSummary(p); } },
  { name: 'select', title: 'Select what the editor shows', readOnly: false, idempotent: true,
    description: 'Selects a tile set, sprite or animation in the editor, and the frame, tile, animation entry or palette bank shown. Fields left out stay as they are; changing kind or index starts at frame 0, tile 1 and entry 0. Does not change the graphics file. Returns the selection.',
    inputSchema: sObj({ kind: sStr('What to select.', { enum: ['tileSet', 'sprite', 'animation'] }), index: sInt('Its number, from 0.', 0, 65535),
      frame: S_FRAME, tile: S_TILE, entry: sInt('The animation entry, from 0.', 0, 1023), bank: S_BANK }),
    bare: true,
    run(input, { p, host }) {
      const cur = host.selection(), kind = input.kind ?? cur.kind, index = input.index ?? (input.kind && input.kind !== cur.kind ? 0 : cur.index);
      apiItem(p, kind, index);
      const next = { kind, index };
      const s = kind === 'sprite' ? p.sprites[index] : null;
      if (input.frame !== undefined) {
        if (kind !== 'sprite') throw new Error('frame goes with kind "sprite".');
        if (input.frame >= s.frames.length) throw new Error(`Sprite ${index} has frames 0 to ${s.frames.length - 1}.`);
        next.frame = input.frame;
      }
      if (input.tile !== undefined) {
        if (kind !== 'tileSet') throw new Error('tile goes with kind "tileSet".');
        if (input.tile >= p.tilesets[index].tiles.length) throw new Error(`Tile set ${index} has tiles 0 to ${p.tilesets[index].tiles.length - 1}.`);
        next.tile = input.tile;
      }
      if (input.entry !== undefined) {
        if (kind !== 'animation') throw new Error('entry goes with kind "animation".');
        if (input.entry >= p.anims[index].entries.length) throw new Error(`Animation ${index} has entries 0 to ${p.anims[index].entries.length - 1}.`);
        next.entry = input.entry;
      }
      if (input.bank !== undefined) { apiBank(p, input.bank); next.bank = input.bank; }
      host.select(next);
      return { selection: host.selection() };
    } },

  // ---- palettes
  { name: 'getPalette', title: 'Read a palette bank', readOnly: true,
    description: 'Returns the 256 colours of a palette bank as "#rrggbbaa" (alpha ff is opaque), numbered 0 to 255. Colour 0 is never drawn: INDEXED8 pixels of 0 are transparent.',
    inputSchema: sObj({ bank: { ...S_BANK, description: 'The bank, 0 to 15; the selected one if left out.' } }),
    run(input, { p, host }) {
      const n = input.bank ?? host.selection().bank, b = apiBank(p, n);
      return { bank: n, colours: Array.from(b, colourHex) };
    } },
  { name: 'setColours', title: 'Set colours of a palette bank', readOnly: false, idempotent: true,
    description: 'Sets colours of a bank from colour number start on, as "#rrggbb" (opaque) or "#rrggbbaa". INDEXED8 pictures that use the bank change colour; their pixels keep their numbers.',
    inputSchema: sObj({ bank: S_BANK, start: sInt('The first colour number to set, 0 to 255.', 0, 255, 0),
      colours: { type: 'array', minItems: 1, maxItems: 256, items: sStr('"#rrggbb" or "#rrggbbaa".'), description: 'The colours, 1 to 256 of them.' } }, ['bank', 'colours']),
    run(input, { p }) {
      const b = apiBank(p, input.bank);
      if (input.start + input.colours.length > 256) throw new Error(`start ${input.start} with ${input.colours.length} colours runs past colour 255.`);
      const c = b.slice();
      input.colours.forEach((s, i) => { c[input.start + i] = parseColour(s, `colours[${i}]`); });
      p.banks[input.bank - p.palFirst] = c;
      return { bank: input.bank, set: input.colours.length };
    } },
  { name: 'addBank', title: 'Add a palette bank', readOnly: false,
    description: 'Adds a palette bank after the last one: the default palette (0 transparent, 1-16 greys, 17-232 a 6 x 6 x 6 colour cube, 233-255 extra colours), or a copy of a bank. There are 16 banks (0-15) at most. Returns its number.',
    inputSchema: sObj({ copyOf: { ...S_BANK, description: 'A bank to copy; the default palette if left out.' } }),
    run(input, { p, host }) {
      if (p.banks.length && p.palFirst + p.banks.length >= 16) throw new Error('There are 16 banks (0-15) at most.');
      const b = input.copyOf !== undefined ? apiBank(p, input.copyOf).slice() : defaultPalette();
      if (!p.banks.length) p.palFirst = 0;
      p.banks.push(b);
      const n = p.palFirst + p.banks.length - 1;
      host.select({ bank: n });
      return { bank: n };
    } },
  { name: 'deleteBank', title: 'Delete a palette bank', readOnly: false, destructive: true,
    description: 'Deletes a palette bank. INDEXED8 tile sets and sprites that used it use the first bank instead; the banks after it move down one number, together with the assets that use them.',
    inputSchema: sObj({ bank: S_BANK }, ['bank']),
    run(input, { p }) {
      const n = input.bank;
      apiBank(p, n);
      const users = [...p.tilesets, ...p.sprites].filter((a) => a.format === IDX && a.bank === n).length;
      p.banks.splice(n - p.palFirst, 1);
      for (const a of [...p.tilesets, ...p.sprites]) { if (a.bank === n) a.bank = p.palFirst; else if (a.bank > n && a.bank < p.palFirst + p.banks.length + 1) a.bank--; }
      return { deleted: n, movedAssets: users, banks: p.banks.length };
    } },
  { name: 'setFirstBank', title: 'Number the banks from another first bank', readOnly: false, idempotent: true,
    description: 'Sets the number of the file\'s first bank (usually 0); the other banks follow it, and the assets that use them move with them. The last bank must stay at 15 or below.',
    inputSchema: sObj({ first: sInt('The first bank\'s number, 0 to 15.', 0, 15) }, ['first']),
    run(input, { p, host }) {
      if (!p.banks.length) throw new Error('The graphics file has no palette.');
      if (input.first + p.banks.length > 16) throw new Error(`With ${p.banks.length} banks the first can be 0 to ${16 - p.banks.length}.`);
      const delta = input.first - p.palFirst;
      for (const a of [...p.tilesets, ...p.sprites]) if (a.bank >= p.palFirst && a.bank < p.palFirst + p.banks.length) a.bank += delta;
      p.palFirst = input.first;
      host.select({ bank: host.selection().bank + delta });
      return { firstBank: p.palFirst, lastBank: p.palFirst + p.banks.length - 1 };
    } },

  // ---- sprites
  { name: 'addSprite', title: 'Add a sprite', readOnly: false,
    description: 'Adds a sprite at the end of the list, with transparent frames, and selects it. Width and height are 1 to 256 pixels. An INDEXED8 sprite draws with a palette bank (the selected one if left out; a graphics file without a palette gets the default bank 0). Returns its number.',
    inputSchema: sObj({ name: { ...S_NAME, description: 'Its name, 16 bytes of UTF-8 at most; "sprite" (numbered if taken) if left out.' },
      width: sInt('Width in pixels, 1 to 256.', 1, 256, 16), height: sInt('Height in pixels, 1 to 256.', 1, 256, 16),
      format: { ...S_FORMAT, default: 'INDEXED8' }, bank: S_BANK, frames: sInt('How many frames, 1 to 65535.', 1, MAX_FRAMES, 1),
      originX: sInt('The origin (hot spot) from the left edge, in pixels; may lie outside the picture.', -32768, 32767, 0),
      originY: sInt('The origin from the top edge, in pixels.', -32768, 32767, 0) }),
    run(input, { p, host }) {
      const format = formatNumber(input.format);
      const bank = format === IDX ? apiNewBank(p, { host }, input.bank) : 0;
      if (format !== IDX && input.bank !== undefined) throw new Error('bank is for INDEXED8 sprites only.');
      const s = newSprite(apiName(input.name, p.sprites, 'sprite'), { w: input.width, h: input.height, format, bank, frames: input.frames, ox: input.originX, oy: input.originY });
      p.sprites.push(s);
      host.select({ kind: 'sprite', index: p.sprites.length - 1, frame: 0, ...(format === IDX && { bank }) });
      return { index: p.sprites.length - 1, name: s.name };
    } },
  ...listTools('sprite', 'Sprite', S_SPRITE),
  { name: 'setSprite', title: 'Change a sprite\'s size, origin, format or bank', readOnly: false, destructive: true,
    description: 'Changes any of a sprite\'s properties. width and height (1-256 pixels) crop or pad every frame at the right and bottom with transparent pixels. originX and originY place the origin (hot spot). format converts every frame (to INDEXED8 by the nearest colours of the bank, optionally dithered). bank gives an INDEXED8 sprite another bank: its pixels keep their colour numbers (so its colours change), or with remap true are matched to the new bank\'s nearest colours.',
    inputSchema: sObj({ sprite: S_SPRITE, width: sInt('Width in pixels, 1 to 256.', 1, 256), height: sInt('Height in pixels, 1 to 256.', 1, 256),
      originX: sInt('The origin from the left edge, in pixels.', -32768, 32767), originY: sInt('The origin from the top edge, in pixels.', -32768, 32767),
      format: S_FORMAT, bank: S_BANK, remap: sBool('With bank: match the pixels to the new bank\'s colours instead of keeping their numbers.', false), dither: S_DITHER }, ['sprite']),
    run(input, { p, host }) {
      const s = apiItem(p, 'sprite', input.sprite);
      setFormatAndBank(p, s, input, host);
      if (input.width !== undefined || input.height !== undefined) {
        const nw = input.width ?? s.w, nh = input.height ?? s.h;
        s.frames = s.frames.map((f) => resizeBuffer(f, s.w, s.h, nw, nh, TRANSPARENT[s.format]));
        s.w = nw; s.h = nh;
      }
      if (input.originX !== undefined) s.ox = input.originX;
      if (input.originY !== undefined) s.oy = input.originY;
      return graphicsSummary(p).sprites[input.sprite];
    } },
  { name: 'addFrame', title: 'Add a frame to a sprite', readOnly: false,
    description: 'Inserts a frame into a sprite: transparent, or a copy of one of its frames. Animations keep showing the same pictures (their frame numbers after the new one go up by one). Returns the new frame\'s number.',
    inputSchema: sObj({ sprite: S_SPRITE, at: sInt('Where it goes, from 0; at the end if left out.', 0, 65534), copyOf: { ...S_FRAME, description: 'A frame to copy; transparent if left out.' } }, ['sprite']),
    run(input, { p, host }) {
      const s = apiItem(p, 'sprite', input.sprite), n = s.frames.length;
      if (n >= MAX_FRAMES) throw new Error('A sprite has 65535 frames at most.');
      const at = input.at ?? n;
      if (at > n) throw new Error(`at must be 0 to ${n}.`);
      if (input.copyOf !== undefined && input.copyOf >= n) throw new Error(`Sprite ${input.sprite} has frames 0 to ${n - 1}; there is no frame ${input.copyOf}.`);
      const f = input.copyOf !== undefined ? s.frames[input.copyOf].slice() : new Uint32Array(s.w * s.h).fill(TRANSPARENT[s.format]);
      s.frames = [...s.frames.slice(0, at), f, ...s.frames.slice(at)];
      for (const a of p.anims) if (a.sprite === input.sprite) for (const e of a.entries) if (e.frame >= at && at < n) e.frame++;
      host.select({ kind: 'sprite', index: input.sprite, frame: at });
      return { frame: at, frames: s.frames.length };
    } },
  { name: 'deleteFrame', title: 'Delete a frame of a sprite', readOnly: false, destructive: true,
    description: 'Deletes a frame; a sprite keeps at least one. Animation entries that showed it are dropped, and the others keep showing the same pictures.',
    inputSchema: sObj({ sprite: S_SPRITE, frame: S_FRAME }, ['sprite', 'frame']),
    run(input, { p }) {
      const s = apiItem(p, 'sprite', input.sprite);
      apiTarget(p, input);
      if (s.frames.length < 2) throw new Error('A sprite keeps at least one frame.');
      const order = s.frames.map((_, k) => k).filter((k) => k !== input.frame);
      s.frames = applyOrder(s.frames, order); remapFrames(p, input.sprite, order);
      return { frames: s.frames.length };
    } },
  { name: 'moveFrame', title: 'Move a frame of a sprite', readOnly: false,
    description: 'Moves a frame to another place in the sprite; animations keep showing the same pictures.',
    inputSchema: sObj({ sprite: S_SPRITE, frame: S_FRAME, to: sInt('The number it gets, from 0.', 0, 65534) }, ['sprite', 'frame', 'to']),
    run(input, { p, host }) {
      const s = apiItem(p, 'sprite', input.sprite);
      apiTarget(p, { sprite: input.sprite, frame: input.frame });
      if (input.to >= s.frames.length) throw new Error(`to must be 0 to ${s.frames.length - 1}.`);
      const order = moveOrder(s.frames.length, input.frame, input.to);
      s.frames = applyOrder(s.frames, order); remapFrames(p, input.sprite, order);
      host.select({ kind: 'sprite', index: input.sprite, frame: input.to });
      return { frame: input.to };
    } },

  // ---- tile sets
  { name: 'addTileSet', title: 'Add a tile set', readOnly: false,
    description: 'Adds a tile set of transparent tiles at the end of the list and selects it. Tiles are 8 x 8 or 16 x 16 pixels; tile 0 is included in the count and never drawn by the console. An INDEXED8 tile set draws with a palette bank (the selected one if left out). Returns its number.',
    inputSchema: sObj({ name: { ...S_NAME, description: 'Its name; "tiles" (numbered if taken) if left out.' }, tileSize: sInt('8 or 16 pixels a side.', 8, 16, 8),
      tiles: sInt('How many tiles, tile 0 included, 1 to 65536.', 1, MAX_TILES, 16), format: { ...S_FORMAT, default: 'INDEXED8' }, bank: S_BANK }),
    run(input, { p, host }) {
      if (input.tileSize !== 8 && input.tileSize !== 16) throw new Error('tileSize must be 8 or 16.');
      const format = formatNumber(input.format);
      if (format !== IDX && input.bank !== undefined) throw new Error('bank is for INDEXED8 tile sets only.');
      const bank = format === IDX ? apiNewBank(p, { host }, input.bank) : 0;
      const t = newTileSet(apiName(input.name, p.tilesets, 'tiles'), { format, size: input.tileSize, bank, count: input.tiles });
      p.tilesets.push(t);
      host.select({ kind: 'tileSet', index: p.tilesets.length - 1, tile: Math.min(1, input.tiles - 1), ...(format === IDX && { bank }) });
      return { index: p.tilesets.length - 1, name: t.name };
    } },
  ...listTools('tileSet', 'TileSet', S_TILESET),
  { name: 'setTileSet', title: 'Change a tile set\'s tile size, count, format or bank', readOnly: false, destructive: true,
    description: 'Changes any of a tile set\'s properties. tiles (1-65536, tile 0 included) adds transparent tiles at the end or removes tiles from the end. tileSize 16 joins the tiles after tile 0 four by four (1-4 become tile 1: top left, top right, bottom left, bottom right); tileSize 8 cuts each into four. Tile animations follow the tiles; their entries of tiles that are gone are dropped. format converts every tile (to INDEXED8 by the nearest colours of the bank, optionally dithered). bank gives an INDEXED8 tile set another bank: pixels keep their colour numbers, or with remap true are matched to its nearest colours.',
    inputSchema: sObj({ tileSet: S_TILESET, tileSize: sInt('8 or 16 pixels a side.', 8, 16), tiles: sInt('How many tiles, tile 0 included, 1 to 65536.', 1, MAX_TILES),
      format: S_FORMAT, bank: S_BANK, remap: sBool('With bank: match the pixels to the new bank\'s colours instead of keeping their numbers.', false), dither: S_DITHER }, ['tileSet']),
    run(input, { p, host }) {
      const t = apiItem(p, 'tileSet', input.tileSet);
      if (input.tileSize !== undefined && input.tileSize !== 8 && input.tileSize !== 16) throw new Error('tileSize must be 8 or 16.');
      setFormatAndBank(p, t, input, host);
      if (input.tileSize !== undefined && input.tileSize !== t.size) {
        const map = retileMap(t.size, input.tileSize);
        retileSet(t, input.tileSize);
        remapTiles(p, input.tileSet, (k) => { const n = map(k); return n < t.tiles.length ? n : -1; });
      }
      if (input.tiles !== undefined && input.tiles !== t.tiles.length) {
        const n = input.tiles;
        t.tiles = n < t.tiles.length ? t.tiles.slice(0, n) : t.tiles.concat(Array.from({ length: n - t.tiles.length }, () => new Uint32Array(t.size * t.size).fill(TRANSPARENT[t.format])));
        remapTiles(p, input.tileSet, (k) => (k < n ? k : -1));
      }
      return graphicsSummary(p).tileSets[input.tileSet];
    } },
  { name: 'dedupeTiles', title: 'Leave out repeated tiles', readOnly: false, idempotent: true,
    description: 'Leaves out every tile that equals an earlier one; the tiles after them move down, so tile numbers change (tile animations follow). Returns how many were left out and map, the new number of each old tile.',
    inputSchema: sObj({ tileSet: S_TILESET }, ['tileSet']),
    run(input, { p }) {
      const t = apiItem(p, 'tileSet', input.tileSet), d = dedupeTiles(t.tiles), removed = t.tiles.length - d.tiles.length;
      t.tiles = d.tiles;
      remapTiles(p, input.tileSet, (k) => d.map[k]);
      return { removed, tiles: t.tiles.length, map: Array.from(d.map) };
    } },

  // ---- pixels
  { name: 'getPixels', title: 'Read pixels', readOnly: true,
    description: `Returns the pixels of a sprite frame or a tile, or a rectangle of it, as rows top to bottom, each row left to right. ${T_PIXELS} x and y count from the top left, in pixels.`,
    inputSchema: sObj({ target: S_TARGET, x: sInt('Left edge of the rectangle, in pixels.', 0, 255, 0), y: sInt('Top edge, in pixels.', 0, 255, 0),
      width: sInt('Width in pixels; to the right edge if left out.', 1, 256), height: sInt('Height in pixels; to the bottom if left out.', 1, 256) }, ['target']),
    run(input, { p }) {
      const t = apiTarget(p, input.target), w = input.width ?? t.w - input.x, h = input.height ?? t.h - input.y;
      if (input.x + w > t.w || input.y + h > t.h || w < 1 || h < 1) throw new Error(`The rectangle ${input.x},${input.y} ${w} x ${h} is not inside the ${t.w} x ${t.h} picture of ${t.label}.`);
      const buf = t.list[t.k], rows = [];
      for (let y = 0; y < h; y++) { const row = []; for (let x = 0; x < w; x++) row.push(pixelJson(t.format, buf[(input.y + y) * t.w + input.x + x])); rows.push(row); }
      return { width: w, height: h, format: FORMAT_NAMES[t.format], bank: t.format === IDX ? t.asset.bank : null, rows };
    } },
  { name: 'setPixels', title: 'Write pixels', readOnly: false, idempotent: true,
    description: `Writes rows of pixels into a sprite frame or a tile, from x, y (top left, in pixels) on: rows top to bottom, each row left to right; null leaves a pixel as it is. ${T_PIXELS} An INDEXED8 picture also takes "#rrggbb", matched to the nearest colour of its bank. Rows must fit inside the picture.`,
    inputSchema: sObj({ target: S_TARGET, x: sInt('Left edge, in pixels.', 0, 255, 0), y: sInt('Top edge, in pixels.', 0, 255, 0),
      rows: { type: 'array', minItems: 1, maxItems: 256, description: 'The rows of pixels.', items: { type: 'array', maxItems: 256, items: { ...S_COLOUR, type: ['integer', 'string', 'null'] } } } }, ['target', 'rows']),
    run(input, { p }) {
      const t = apiTarget(p, input.target, { write: true }), buf = t.list[t.k].slice();
      let n = 0;
      input.rows.forEach((row, j) => {
        if (input.y + j >= t.h || input.x + row.length > t.w) throw new Error(`rows[${j}] runs outside the ${t.w} x ${t.h} picture of ${t.label}.`);
        row.forEach((c, i) => { if (c !== null) { buf[(input.y + j) * t.w + input.x + i] = pixelValue(t.format, t.bank, c, `rows[${j}][${i}]`); n++; } });
      });
      t.list[t.k] = buf;
      return { pixels: n };
    } },
  { name: 'draw', title: 'Draw shapes', readOnly: false,
    description: 'Draws on a sprite frame or a tile with the editor\'s drawing tools, in order: pixel (x, y), line (x, y to x2, y2), rect and fillRect (corners x, y and x2, y2, both included), ellipse and fillEllipse (inside the box x, y to x2, y2), floodFill (from x, y, the touching pixels of the same colour). Coordinates are pixels from the top left of the picture (the tile for a tile set); what falls outside is left out. Each op has its own colour. Returns how many pixels were set.',
    inputSchema: sObj({ target: S_TARGET, ops: { type: 'array', minItems: 1, maxItems: 10000, description: 'The shapes, drawn in order.',
      items: sObj({ op: sStr('The shape.', { enum: ['pixel', 'line', 'rect', 'fillRect', 'ellipse', 'fillEllipse', 'floodFill'] }),
        x: sInt('x in pixels.', -32768, 32767), y: sInt('y in pixels.', -32768, 32767),
        x2: sInt('The other x, in pixels (line, rect, ellipse).', -32768, 32767), y2: sInt('The other y, in pixels (line, rect, ellipse).', -32768, 32767),
        colour: S_COLOUR }, ['op', 'x', 'y', 'colour']) } }, ['target', 'ops']),
    run(input, { p }) {
      const t = apiTarget(p, input.target, { write: true }), buf = t.list[t.k].slice();
      let n = 0;
      input.ops.forEach((o, i) => {
        const v = pixelValue(t.format, t.bank, o.colour, `ops[${i}].colour`), two = !['pixel', 'floodFill'].includes(o.op);
        if (two && (o.x2 === undefined || o.y2 === undefined)) throw new Error(`ops[${i}]: ${o.op} needs x2 and y2.`);
        const pts = o.op === 'pixel' ? [[o.x, o.y]] : o.op === 'line' ? linePoints(o.x, o.y, o.x2, o.y2)
          : o.op === 'rect' || o.op === 'fillRect' ? rectPoints(o.x, o.y, o.x2, o.y2, o.op === 'fillRect')
            : o.op === 'ellipse' || o.op === 'fillEllipse' ? ellipsePoints(o.x, o.y, o.x2, o.y2, o.op === 'fillEllipse')
              : floodPoints(buf, t.w, t.h, o.x, o.y);
        for (const [x, y] of pts) if (x >= 0 && y >= 0 && x < t.w && y < t.h) { buf[y * t.w + x] = v; n++; }
      });
      t.list[t.k] = buf;
      return { pixels: n };
    } },
  { name: 'flip', title: 'Flip a frame or tile', readOnly: false,
    description: 'Mirrors a sprite frame or a tile: horizontal swaps left and right, vertical swaps top and bottom.',
    inputSchema: sObj({ target: S_TARGET, direction: sStr('Which way.', { enum: ['horizontal', 'vertical'] }) }, ['target', 'direction']),
    run(input, { p }) {
      const t = apiTarget(p, input.target, { write: true });
      t.list[t.k] = (input.direction === 'horizontal' ? flipH : flipV)(t.list[t.k], t.w, t.h);
      return { done: true };
    } },
  { name: 'rotate', title: 'Turn a frame or tile', readOnly: false,
    description: 'Turns a square sprite frame or a tile clockwise by quarter turns (1 = 90 degrees, 2 = 180, 3 = 270).',
    inputSchema: sObj({ target: S_TARGET, turns: sInt('Quarter turns clockwise, 1 to 3.', 1, 3, 1) }, ['target']),
    run(input, { p }) {
      const t = apiTarget(p, input.target, { write: true });
      if (t.w !== t.h) throw new Error(`${t.label} is ${t.w} x ${t.h}; only a square picture turns in place.`);
      let b = t.list[t.k];
      for (let i = 0; i < input.turns; i++) b = rotate90(b, t.w, t.h);
      t.list[t.k] = b;
      return { done: true };
    } },
  { name: 'shift', title: 'Shift a frame or tile', readOnly: false,
    description: 'Shifts a sprite frame or a tile by dx pixels right (negative: left) and dy pixels down (negative: up); what leaves one edge comes back at the other.',
    inputSchema: sObj({ target: S_TARGET, dx: sInt('Pixels to the right; negative to the left.', -256, 256, 0), dy: sInt('Pixels down; negative up.', -256, 256, 0) }, ['target']),
    run(input, { p }) {
      const t = apiTarget(p, input.target, { write: true });
      t.list[t.k] = shiftWrap(t.list[t.k], t.w, t.h, input.dx, input.dy);
      return { done: true };
    } },

  // ---- animations
  { name: 'addAnimation', title: 'Add an animation', readOnly: false,
    description: 'Adds an animation and selects it: of a sprite (sprite), with entries each a frame shown for a number of ticks (1/60 s), played in order, every frame for 8 ticks if entries are left out; or a tile animation (tileSet and tile), where the tile a tile map places shows the entries\' tiles in turn, as water or a torch does, by default that tile and the next ones, up to 4, for 8 ticks each. loop plays it again from the start; pingPong plays it back and forth; with neither it stops on its last entry. Returns its number.',
    inputSchema: sObj({ name: { ...S_NAME, description: 'Its name; "anim" (numbered if taken) if left out.' }, sprite: S_SPRITE,
      tileSet: { ...S_TILESET, description: 'A tile animation: the tile set\'s number, from 0 (instead of sprite).' },
      tile: sInt('A tile animation: the tile that animates, the one a tile map places, 1 to 65535.', 1, 65535), entries: S_ENTRIES,
      loop: sBool('Play again from the start.', true), pingPong: sBool('Play back and forth.', false) }),
    run(input, { p, host }) {
      if ((input.sprite === undefined) === (input.tileSet === undefined)) throw new Error('Give either sprite (an animation of a sprite) or tileSet and tile (a tile animation).');
      const flags = (input.loop ? ANIM_LOOP : 0) | (input.pingPong ? ANIM_PINGPONG : 0);
      let a;
      if (input.tileSet !== undefined) {
        if (input.tile === undefined) throw new Error('tile is required with tileSet: the tile that animates, 1 on.');
        const t = apiItem(p, 'tileSet', input.tileSet), tile = checkTile(p, input.tileSet, input.tile, 'tile');
        const entries = input.entries ? checkTileEntries(p, input.tileSet, input.entries)
          : Array.from({ length: Math.min(4, t.tiles.length - tile) }, (_, k) => ({ tile: tile + k, ticks: 8 }));
        a = newTileAnim(apiName(input.name, p.anims, 'anim'), input.tileSet, tile, entries, flags);
      } else {
        if (input.tile !== undefined) throw new Error('tile goes with tileSet; an animation of a sprite has entries of frames.');
        const s = apiItem(p, 'sprite', input.sprite);
        const entries = input.entries ? checkEntries(p, input.sprite, input.entries) : s.frames.slice(0, MAX_ENTRIES).map((_, f) => ({ frame: f, ticks: 8 }));
        a = newAnim(apiName(input.name, p.anims, 'anim'), input.sprite, entries, flags);
      }
      p.anims.push(a);
      host.select({ kind: 'animation', index: p.anims.length - 1, entry: 0 });
      return { index: p.anims.length - 1, name: a.name, ticks: animTicks(a) };
    } },
  { name: 'setAnimation', title: 'Change an animation', readOnly: false, idempotent: true,
    description: 'Changes an animation\'s sprite, entries (frame and ticks of 1/60 s each), loop or pingPong; a tile animation\'s tileSet, tile (the one that animates) and entries (tile and ticks each). Given another sprite without entries, entries beyond its last frame show its last frame; given another tile set, the tiles must exist in it. An animation of a sprite stays one, and a tile animation stays one.',
    inputSchema: sObj({ animation: S_ANIM, sprite: S_SPRITE, tileSet: { ...S_TILESET, description: 'A tile animation: the tile set it animates.' },
      tile: sInt('A tile animation: the tile that animates, 1 to 65535.', 1, 65535), entries: S_ENTRIES, loop: sBool('Play again from the start.'), pingPong: sBool('Play back and forth.') }, ['animation']),
    run(input, { p }) {
      const a = apiItem(p, 'animation', input.animation);
      if (isTileAnim(a)) {
        if (input.sprite !== undefined) throw new Error(`Animation ${input.animation} is a tile animation: it has tileSet and tile, not sprite.`);
        const ts = input.tileSet ?? a.tileSet;
        apiItem(p, 'tileSet', ts);
        const entries = input.entries ? checkTileEntries(p, ts, input.entries) : checkTileEntries(p, ts, a.entries);
        a.tile = checkTile(p, ts, input.tile ?? a.tile, 'tile');
        a.tileSet = ts; a.entries = entries;
      } else if (input.tileSet !== undefined || input.tile !== undefined) throw new Error(`Animation ${input.animation} shows a sprite: it has sprite, not tileSet or tile.`);
      if (!isTileAnim(a) && input.sprite !== undefined) {
        const s = apiItem(p, 'sprite', input.sprite);
        a.sprite = input.sprite;
        if (!input.entries) for (const e of a.entries) e.frame = Math.min(e.frame, s.frames.length - 1);
      }
      if (!isTileAnim(a) && input.entries) a.entries = checkEntries(p, a.sprite, input.entries);
      if (input.loop !== undefined) a.flags = input.loop ? a.flags | ANIM_LOOP : a.flags & ~ANIM_LOOP;
      if (input.pingPong !== undefined) a.flags = input.pingPong ? a.flags | ANIM_PINGPONG : a.flags & ~ANIM_PINGPONG;
      return graphicsSummary(p).animations[input.animation];
    } },
  ...listTools('animation', 'Animation', S_ANIM),
  { name: 'animationAt', title: 'Which frame an animation shows at a time', readOnly: true,
    description: 'Returns the entry and frame (for a tile animation: tile) an animation shows a number of ticks (1/60 s) after it starts, as the console plays it, and whether it has stopped (without loop).',
    inputSchema: sObj({ animation: S_ANIM, tick: sInt('Ticks of 1/60 s since it started.', 0, 2147483647) }, ['animation', 'tick']),
    run(input, { p }) {
      const a = apiItem(p, 'animation', input.animation), r = animEntryAt(a, input.tick), e = a.entries[r.entry];
      return { entry: r.entry, ...(isTileAnim(a) ? { tile: e.tile } : { frame: e.frame }), stopped: r.done };
    } },

  // ---- files
  { name: 'saveRgfx', title: 'The graphics file as .rgfx bytes', readOnly: true,
    description: 'Returns the graphics file as a .rgfx file, base64-encoded, with its size in bytes. It does not save to disk.',
    inputSchema: sObj({}),
    run(input, { p, host }) {
      const bytes = writeRgfx({ ...p, editor: host.editorState ? host.editorState() : p.editor });
      return { base64: bytesToBase64(bytes), bytes: bytes.length, name: (p.name || 'graphics').replace(/[^\w\- ]+/g, '').trim().replace(/ +/g, '_') + '.rgfx' };
    } },
  { name: 'openRgfx', title: 'Open a .rgfx file', readOnly: false, destructive: true,
    description: 'Opens a .rgfx file given as base64 or a data URL. In the page with a project open it is added to the project as a new graphics file, the one open before is kept, and the undo history starts afresh; elsewhere it replaces the graphics file and undo brings the old one back. Returns the opened graphics file.',
    inputSchema: sObj({ rgfx: sStr('The file, base64 or a data URL.') }, ['rgfx']),
    run(input, { host }) {
      const p = readRgfx(base64ToBytes(input.rgfx, 'rgfx'));
      host.replace(p);
      if (host.files) host.files.opened = null;
      host.select({ kind: p.sprites.length ? 'sprite' : 'tileSet', index: 0, frame: 0, tile: 1, bank: p.palFirst });
      return graphicsSummary(p);
    } },
  { name: 'importPng', title: 'Import a PNG picture', readOnly: false,
    description: 'Cuts a PNG picture into frames or tiles, left to right then top to bottom, as Import PNG does. into: "newSprite" (frames of frameWidth x frameHeight pixels, or the picture split across x down; a strip of square frames if left out), "newTileSet" (tiles of tileSize), "sprite" (frames at the sprite\'s own size, added or with replace instead of its frames) or "tileSet" (tiles added, or with replace instead of tiles 1 on). INDEXED8 colours are matched to a bank (colours "bank") or a new bank of the picture\'s own colours is made (colours "new", new assets only); a palette PNG whose palette is the bank\'s keeps its colour numbers. skipEmpty leaves out wholly transparent tiles, dedupe repeated ones. Returns what was made.',
    inputSchema: sObj({ png: sStr('The PNG file, base64 or a data URL; or give path.'), path: S_PATH('The .png file to read, instead of png.'), ...IMPORT_FIELDS }),
    run(input, { p, host }) {
      if ((input.png === undefined) === (input.path === undefined)) throw new Error(host.files ? 'Give either png (base64 or a data URL) or path (a .png file).' : 'input.png is required: the PNG file, base64 or a data URL.');
      const pic = decodePng(input.path !== undefined ? host.files.read(input.path, ['.png']).bytes : base64ToBytes(input.png, 'png'));
      if (input.path !== undefined && input.name === 'picture') input = { ...input, name: input.path.split(/[\\/]/).pop() };
      const tiles = input.into === 'newTileSet' || input.into === 'tileSet', isNew = input.into.startsWith('new'), kind = tiles ? 'tileSet' : 'sprite';
      const cur = host.selection();
      let index = null;
      if (!isNew) {
        index = input.index ?? (cur.kind === kind ? cur.index : cur.kind === 'animation' && p.anims[cur.index] ? (isTileAnim(p.anims[cur.index]) ? (kind === 'tileSet' ? p.anims[cur.index].tileSet : undefined) : (kind === 'sprite' ? p.anims[cur.index].sprite : undefined)) : undefined);
        if (index === undefined) throw new Error(`index is required: which ${KIND_WORDS[kind]} the picture goes into.`);
      }
      const a = isNew ? null : apiItem(p, kind, index);
      for (const k of ['frameWidth', 'frameHeight', 'across', 'down']) if (input[k] !== undefined && input.into !== 'newSprite') throw new Error(`${k} is for into "newSprite"; ${isNew ? 'a tile set has tileSize' : 'an existing sprite is cut at its own size'}.`);
      if (input.format !== undefined && !isNew && formatNumber(input.format) !== a.format) throw new Error(`${KIND_WORDS[kind]} ${index} is ${FORMAT_NAMES[a.format]}; the picture is converted to its format, so format must be left out.`);
      if (tiles && input.tileSize !== 8 && input.tileSize !== 16) throw new Error('tileSize must be 8 or 16.');
      const [gw, gh] = guessFrame(pic.width, pic.height);
      const fw = input.frameWidth ?? (input.across ? Math.ceil(pic.width / input.across) : gw), fh = input.frameHeight ?? (input.down ? Math.ceil(pic.height / input.down) : gh);
      if (fw > 256 || fh > 256) throw new Error(`Frames of ${fw} x ${fh} pixels are too big: 256 at most each way; give across and down, or frameWidth and frameHeight.`);
      const format = isNew ? formatNumber(input.format ?? 'INDEXED8') : a.format;
      const room = !p.banks.length || p.palFirst + p.banks.length < 16;
      const colours = input.colours ?? (format === IDX && isNew && room && (pic.palette || !p.banks.length) ? 'new' : 'bank');
      if (input.bank !== undefined && (format !== IDX || colours !== 'bank' || !isNew)) throw new Error('bank is for a new INDEXED8 asset with colours "bank".');
      const bank = isNew && format === IDX && colours === 'bank' && p.banks.length ? apiNewBank(p, { host }, input.bank) : isNew ? cur.bank : a.bank;
      const r = importPicture(p, pic, { into: kind, index, replace: input.replace, frameWidth: fw, frameHeight: fh, tileSize: input.tileSize, format,
        colours, bank, dither: input.dither, skipEmpty: input.skipEmpty, dedupe: input.dedupe, name: input.name });
      host.select({ kind, index: r.index, frame: 0, tile: 1, ...(r.bank !== null && { bank: r.bank }) });
      return { ...r, width: pic.width, height: pic.height };
    } },
  { name: 'exportPng', title: 'Export a PNG picture', readOnly: true, writesFiles: true,
    description: 'Returns a PNG, as Export does: a sprite\'s frames side by side, or one frame; a tile set as a sheet of 16 tiles a row (tile 0 included), or one tile. An INDEXED8 asset gives a palette PNG of its bank (importing it again keeps the colour numbers); the others RGBA. Returns a data URL with the size in pixels.',
    inputSchema: sObj({ sprite: S_SPRITE, frame: { ...S_FRAME, description: 'One frame; all of them if left out.' }, tileSet: S_TILESET, tile: { ...S_TILE, description: 'One tile; the whole sheet if left out.' },
      scale: S_SCALE(1, 16), path: S_PATH('A .png file to write it to; it is then not returned.') }),
    run(input, { p, host }) {
      const pic = apiPicture(p, input), s = input.scale;
      checkArea(pic.w, pic.h, s);
      const png = sheetPng(p, pic.asset, { w: pic.w * s, h: pic.h * s, buf: scaleValues(pic.buf, pic.w, pic.h, s) });
      if (input.path !== undefined) return { ...host.files.write(input.path, png, '.png'), width: pic.w * s, height: pic.h * s };
      return { dataUrl: pngUrl(png), width: pic.w * s, height: pic.h * s, bytes: png.length };
    } },
  { name: 'exportBin', title: 'Export raw bytes', readOnly: true, writesFiles: true,
    description: 'Returns the bytes a game copies to video memory, base64-encoded: a tile set\'s tiles as a TILE chunk holds them (for TileLayer.tiles_offset), a sprite\'s frames as a SPRT chunk holds them (frame n at n x width x height x bytes per pixel), or palettes: every bank, 256 colours of 4 bytes (ARGB, little endian) each.',
    inputSchema: sObj({ kind: sStr('What to export.', { enum: ['tileSet', 'sprite', 'palettes'] }), index: sInt('The tile set or sprite.', 0, 65535), path: S_PATH('A .bin file to write them to; they are then not returned.') }, ['kind']),
    run(input, { p, host }) {
      let bytes;
      if (input.kind === 'palettes') { if (input.index !== undefined) throw new Error('palettes takes no index.'); bytes = paletteBytes(p); }
      else {
        if (input.index === undefined) throw new Error(`index is required: which ${KIND_WORDS[input.kind]}.`);
        const a = apiItem(p, input.kind, input.index);
        bytes = input.kind === 'tileSet' ? tilesetBytes(a) : spriteBytes(a);
      }
      if (input.path !== undefined) return host.files.write(input.path, bytes, '.bin');
      return { base64: bytesToBase64(bytes), bytes: bytes.length };
    } },
  { name: 'renderPng', title: 'Draw a picture to look at', readOnly: true,
    description: 'Returns an RGBA PNG to look at, as the console draws it: a sprite frame (or all its frames side by side), a tile (or the whole tile set as a sheet of 16 tiles a row), or the frame (or tile) an animation shows tick ticks (1/60 s) after it starts. Scaled up scale times; transparent pixels stay transparent, or show background ("#rrggbb"). Returns a data URL with the size in pixels. In the page, showPreview shows the same pictures in a window, to see them in a screenshot.',
    inputSchema: sObj({ sprite: S_SPRITE, frame: S_FRAME, tileSet: S_TILESET, tile: S_TILE, animation: S_ANIM, tick: sInt('Animation: ticks of 1/60 s since it started.', 0, 2147483647, 0),
      scale: S_SCALE(4, 32), background: sStr('A colour "#rrggbb" behind transparent pixels; none if left out.') }),
    run(input, { p }) {
      const pic = apiPicture(p, input), s = input.scale;
      checkArea(pic.w, pic.h, s);
      let argb = toArgb(pic.asset.format, scaleValues(pic.buf, pic.w, pic.h, s), bankColours(p, pic.asset.bank));
      if (input.background !== undefined) {
        const bg = parseColour(input.background, 'background');
        argb = argb.map((c) => {
          const a = c >>> 24;
          if (a === 255) return c;
          const mix = (sh) => Math.round(((c >>> sh & 255) * a + (bg >>> sh & 255) * (255 - a)) / 255) << sh;
          return (0xFF000000 | mix(16) | mix(8) | mix(0)) >>> 0;
        });
      }
      const png = encodePng({ width: pic.w * s, height: pic.h * s, argb });
      return { dataUrl: pngUrl(png), width: pic.w * s, height: pic.h * s, ...(pic.entry !== undefined && { entry: pic.entry, ...(pic.tile !== undefined ? { tile: pic.tile } : { frame: pic.frame }) }) };
    } },

  // ---- files on disk (the MCP server)
  { name: 'openFile', title: 'Open a file', readOnly: false, files: true, destructive: true,
    description: 'Opens a file inside the MCP server\'s root folder: a .rgfx file replaces the graphics file (undo brings the old one back) and becomes the file saveFile writes to; a .png is imported into the graphics file with the same options as importPng. Returns the graphics file, or what was imported.',
    inputSchema: sObj({ path: { ...S_PATH('The .rgfx or .png file.'), fileOnly: undefined }, ...IMPORT_FIELDS }, ['path']),
    run(input, ctx) {
      const { host } = ctx;
      if (/\.png$/i.test(input.path)) {
        const { path, ...rest } = input;
        return API_TOOLS.find((t) => t.name === 'importPng').run({ ...rest, path }, ctx);
      }
      const f = host.files.read(input.path, ['.rgfx']), p = readRgfx(f.bytes);
      host.replace(p);
      host.select({ kind: p.sprites.length ? 'sprite' : 'tileSet', index: 0, frame: 0, tile: 1, bank: p.palFirst });
      host.files.opened = f.path;
      return { path: f.path, ...graphicsSummary(p) };
    } },
  { name: 'saveFile', title: 'Save the graphics file to disk', readOnly: true, files: true, writesFiles: true, idempotent: true,
    description: 'Writes the graphics file as a .rgfx file inside the MCP server\'s root folder: to path, or to the file last opened or saved if path is left out. Only .rgfx files are written, so no other kind of file is overwritten. Returns the path and the size in bytes.',
    inputSchema: sObj({ path: { ...S_PATH('The .rgfx file; the one last opened or saved if left out.'), fileOnly: undefined } }),
    run(input, { p, host }) {
      const to = input.path ?? host.files.opened;
      if (!to) throw new Error('path is required: the graphics file was not opened from a file or saved yet.');
      const r = host.files.write(to, writeRgfx(p), '.rgfx');
      host.files.opened = r.path;
      return r;
    } },

  // ---- undo
  { name: 'undo', title: 'Undo', readOnly: false, bare: true,
    description: 'Undoes the last change, whether made in the editor or by a tool. Returns whether there was one to undo.',
    inputSchema: sObj({}), run: (input, { host }) => ({ done: host.undo() }) },
  { name: 'redo', title: 'Redo', readOnly: false, bare: true,
    description: 'Redoes the last change undone. Returns whether there was one to redo.',
    inputSchema: sObj({}), run: (input, { host }) => ({ done: host.redo() }) },

  // ---- the editor itself (the page supplies what these do)
  { name: 'setTool', title: 'Pick a drawing tool', readOnly: false, page: true, bare: true,
    description: 'Picks the editor\'s tool for mouse drawing: pencil, eraser, line, rect, ellipse, fill (flood fill), picker (eyedropper), select, origin (hot spot); filled makes rectangles and ellipses filled.',
    inputSchema: sObj({ tool: sStr('The tool.', { enum: ['pencil', 'eraser', 'line', 'rect', 'ellipse', 'fill', 'picker', 'select', 'origin'] }), filled: sBool('Rectangles and ellipses filled.') }, ['tool']) },
  { name: 'setDrawColours', title: 'Set the drawing colours', readOnly: false, page: true, bare: true,
    description: 'Sets the editor\'s primary (left button) and secondary (right button) colours for the selected asset\'s format: colour numbers 0-255 for INDEXED8, "#rrggbb" or "#rrggbbaa" for RGB565 and ARGB8888, or "transparent".',
    inputSchema: sObj({ primary: S_COLOUR, secondary: S_COLOUR }) },
  { name: 'setView', title: 'Zoom and grids', readOnly: false, page: true, bare: true,
    description: 'Sets the editor\'s zoom (screen pixels a picture pixel, 1 to 64; 0 fits the picture to the window), the pixel grid, the tile grid and onion skin (the previous frame shown faintly). Returns the zoom in use and the settings.',
    inputSchema: sObj({ zoom: sInt('Screen pixels a picture pixel, 1 to 64; 0 to fit.', 0, 64), grid: sBool('The pixel grid.'), tileGrid: sBool('The tile grid.'), onion: sBool('Onion skin.') }) },
  { name: 'showPreview', title: 'Show a picture in a window', readOnly: false, page: true, bare: true,
    description: 'Shows a picture in a preview window over the editor, for an agent that sees the page only in screenshots (renderPng returns the picture as data, which such an agent cannot look at): a sprite frame, or all its frames side by side; a tile, or the whole tile set as a sheet; or an animation, playing at the console\'s speed. The window follows changes to the graphics file, can be dragged by its title and is closed with its x or close: true. Returns what it shows and its size in screen pixels.',
    inputSchema: sObj({ sprite: S_SPRITE, frame: S_FRAME, tileSet: S_TILESET, tile: S_TILE, animation: S_ANIM,
      scale: sInt('Each pixel drawn as scale x scale screen pixels, 1 to 32; 0 or left out fits the picture to about 480 x 360.', 0, 32, 0),
      close: sBool('Close the window instead.') }) },
  { name: 'captureView', title: 'A picture of the editor\'s canvas', readOnly: true, page: true,
    description: 'Returns what the editor\'s canvas shows now (the picture at its zoom, with grids and selection) as a PNG data URL, with its size in screen pixels.',
    inputSchema: sObj({}) },

  // ---- the project's graphics files (the page keeps them in the browser's shared project store)
  { name: 'listFiles', title: 'List the graphics files in the project', readOnly: true, page: true, bare: true,
    description: 'The graphics files kept in this browser in the open project, oldest first: id, name, file name, whether changed since last saved to disk, when last changed, and which one is open. newGraphics and openRgfx add a graphics file to the project; switchFile opens another.',
    inputSchema: sObj({}) },
  { name: 'switchFile', title: 'Work on another graphics file', readOnly: true, page: true, bare: true,
    description: 'Opens another graphics file of the project (an id from listFiles), where it was left; the one open now is kept first. The undo history starts afresh.',
    inputSchema: sObj({ id: sStr('The graphics file\'s id, from listFiles.', { maxLength: 32 }) }, ['id']) },
];

// A format or bank change of a tile set or sprite (setSprite, setTileSet).
function setFormatAndBank(p, a, input, host) {
  const what = a.tiles ? 'tile set' : 'sprite';
  if (input.format !== undefined && formatNumber(input.format) !== a.format) {
    const f = formatNumber(input.format);
    const bank = f === IDX ? apiNewBank(p, { host }, input.bank) : a.bank;
    convertAsset(p, a, f, f === IDX ? bank : 0, { dither: input.dither });
    return;
  }
  if (input.bank === undefined || input.bank === a.bank) return;
  if (a.format !== IDX) throw new Error(`bank is for INDEXED8 only; this ${what} is ${FORMAT_NAMES[a.format]}.`);
  apiBank(p, input.bank);
  if (input.remap) convertAsset(p, a, IDX, input.bank, { dither: input.dither });
  else a.bank = input.bank;
}

// ---------------------------------------------------------------- the API object

// A tool's input schema for a host: path fields only where the host has files; the fileOnly marks taken off.
function forHost(schema, files) {
  const properties = {};
  for (const [k, v] of Object.entries(schema.properties)) {
    if (v.fileOnly && !files) continue;
    const { fileOnly, ...rest } = v;
    properties[k] = rest;
  }
  return { ...schema, properties };
}
const plainJson = (v) => JSON.parse(JSON.stringify(v));
export const toolInfo = (t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, readOnly: t.readOnly });

// The API over a host: { version, app, tools, call(name, input), change(fn), and one method a tool }.
// host: graphics(), replace(p), selection(), select({ kind, index, frame, tile, entry, bank }), snapshot(),
// rollback(), changed(name), undo(), redo(), and optionally editorState() and files (the MCP server:
// read(path, exts) -> { bytes, path }, write(path, bytes, ext) -> { path, bytes }, opened). pageRuns: what the page tools do, by name.
export function makeApi(host, pageRuns = {}) {
  const tools = API_TOOLS.filter((t) => (!t.page || pageRuns[t.name]) && (!t.files || host.files))
    .map((t) => ({ ...t, inputSchema: forHost(t.inputSchema, !!host.files), ...(t.page && { run: pageRuns[t.name] }) }));
  const byName = new Map(tools.map((t) => [t.name, t]));
  const api = { version: API_VERSION, app: 'sprites', tools: tools.map(toolInfo) };
  const wrap = (fn, name) => {
    host.snapshot();
    try { const r = fn(); host.changed(name); return r; } catch (e) { host.rollback(); throw e; }
  };
  api.call = async (name, input = {}) => {
    const t = byName.get(name);
    if (!t) throw new Error(`There is no tool "${name}". The tools are: ${[...byName.keys()].join(', ')}.`);
    const args = checkInput(t.inputSchema, input ?? {}, 'input');
    const ctx = { p: host.graphics(), host };
    const r = t.readOnly || t.bare ? await t.run(args, ctx) : wrap(() => t.run(args, ctx), name);
    return plainJson(r && typeof r === 'object' && !Array.isArray(r) ? r : { result: r ?? null });
  };
  // A change made by the page itself through the same undo step and redraw (the Import dialog).
  api.change = (fn) => wrap(fn, 'change');
  for (const t of tools) api[t.name] = (input) => api.call(t.name, input);
  return api;
}

// A copy of the graphics file for an undo step (the memory host): new lists and objects, the pixel arrays shared.
const cloneGraphics = (p) => ({ ...p, banks: p.banks.slice(), tilesets: p.tilesets.map((t) => ({ ...t, tiles: t.tiles.slice() })),
  sprites: p.sprites.map((s) => ({ ...s, frames: s.frames.slice() })), anims: p.anims.map((a) => ({ ...a, entries: a.entries.map((e) => ({ ...e })) })),
  editor: { ...p.editor }, extra: p.extra.slice() });

// A host with the graphics file in memory and its own undo steps: for Node scripts and the tests.
export function memoryHost(graphics = newGraphics()) {
  let p = graphics, sel = fixSelection(p, { kind: 'sprite', index: 0, frame: 0, tile: 1, entry: 0, bank: p.palFirst });
  const undos = [], redos = [];
  let kept = [];
  const step = () => ({ p: cloneGraphics(p), sel: { ...sel } });
  const back = (from, to) => { const u = from.pop(); if (!u) return false; to.push(step()); p = u.p; sel = u.sel; return true; };
  return {
    graphics: () => p, replace: (q) => { p = q; }, selection: () => ({ ...sel }),
    select: (s) => {
      const fresh = (s.kind !== undefined && s.kind !== sel.kind) || (s.index !== undefined && s.index !== sel.index);
      if (fresh) Object.assign(sel, { frame: 0, tile: 1, entry: 0 });
      Object.assign(sel, s); fixSelection(p, sel);
    },
    snapshot: () => { undos.push(step()); kept = redos.splice(0); }, rollback: () => { const u = undos.pop(); p = u.p; sel = u.sel; redos.push(...kept); },
    changed: () => { fixSelection(p, sel); }, undo: () => back(undos, redos), redo: () => back(redos, undos),
    get undoSteps() { return undos.length; },
  };
}
