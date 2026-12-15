// SPDX-License-Identifier: GPL-3.0-only
// Between pictures (PNG) and a graphics file's assets: a picture cut into a tile
// set or a sprite's frames, in any pixel format (INDEXED8 quantised to a
// bank), an asset's format changed, and tile and sprite sheets as PNG.

import { cutSheet, sheetOf } from './draw.js';
import { TRANSPARENT, VFMT_INDEXED8, convertPixels, fromArgb, toArgb } from './pixels.js';
import { bankColours } from './rgfx.js';
import { encodePng } from './png.js';

export const TILE_SHEET_COLS = 16;

// A picture's pixels in a format: INDEXED8 by its own colour numbers when it
// is a palette PNG whose palette is the bank's, else quantised to the bank.
export function pictureValues(pic, format, bank, { dither = false } = {}) {
  if (format === VFMT_INDEXED8 && pic.indices && bank && samePalette(pic, bank))
    return Uint32Array.from(pic.indices);
  return fromArgb(format, pic.argb, bank, { dither, w: pic.width });
}

// Whether every colour number the palette PNG uses means the same colour in the bank (index 0 transparent).
function samePalette(pic, bank) {
  const used = new Set(pic.indices);
  for (const i of used) {
    const c = pic.palette[i] >>> 0;
    if (i === 0 ? (c >>> 24) !== 0 : (c >>> 24) < 128 || ((bank[i] ^ c) & 0xFFFFFF) !== 0) return false;
  }
  return true;
}

// Tiles cut from a picture, left to right and top to bottom; with `skipEmpty`, wholly transparent ones are left out.
export function pictureTiles(pic, size, format, bank, { dither = false, skipEmpty = false } = {}) {
  const values = pictureValues(pic, format, bank, { dither });
  const tiles = cutSheet(values, pic.width, pic.height, size, size, TRANSPARENT[format]);
  return skipEmpty ? tiles.filter((t) => t.some((v) => v !== TRANSPARENT[format])) : tiles;
}

// Frames w x h cut from a picture (a sprite sheet), at most `max`.
export function pictureFrames(pic, w, h, format, bank, { dither = false, max = 65535 } = {}) {
  const values = pictureValues(pic, format, bank, { dither });
  return cutSheet(values, pic.width, pic.height, w, h, TRANSPARENT[format]).slice(0, max);
}

// Pixels of an asset converted to another format (and bank), with dithering if asked.
export function convertAsset(p, asset, format, bank, { dither = false } = {}) {
  const from = bankColours(p, asset.bank), to = bankColours(p, bank);
  const pieces = asset.tiles || asset.frames, w = asset.size || asset.w;
  const out = pieces.map((px) => convertPixels(px, asset.format, format, from, to, { dither, w }));
  if (asset.tiles) asset.tiles = out; else asset.frames = out;
  asset.format = format;
  asset.bank = bank;
}

// A tile set laid out as a sheet, TILE_SHEET_COLS tiles a row: { w, h, buf } of pixel values.
export const tileSheet = (t, cols = TILE_SHEET_COLS) => sheetOf(t.tiles, t.size, t.size, cols, TRANSPARENT[t.format]);
// A sprite's frames side by side, `cols` a row (all in one row by default).
export const frameSheet = (s, cols = s.frames.length) => sheetOf(s.frames, s.w, s.h, cols, TRANSPARENT[s.format]);

// A sheet as a PNG: INDEXED8 as a palette PNG of its bank (index 0 transparent), other formats as RGBA.
export function sheetPng(p, asset, sheet) {
  if (asset.format === VFMT_INDEXED8) {
    const bank = bankColours(p, asset.bank) || new Uint32Array(256);
    const palette = Uint32Array.from(bank);
    palette[0] = 0;
    return encodePng({ width: sheet.w, height: sheet.h, indices: Uint8Array.from(sheet.buf), palette });
  }
  return encodePng({ width: sheet.w, height: sheet.h, argb: toArgb(asset.format, sheet.buf, null) });
}
