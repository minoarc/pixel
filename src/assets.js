// SPDX-License-Identifier: GPL-3.0-only
// Between pictures (PNG) and a graphics file's images: a picture cut into an
// image's frames (or tiles), in any pixel format (INDEXED8 quantised to a
// bank), an image's format changed, and its frames as a sheet, as PNG.

import { cutSheet, sheetOf } from './draw.js';
import { TRANSPARENT, VFMT_INDEXED8, convertPixels, fromArgb, toArgb } from './pixels.js';
import { bankColours } from './rgfx.js';
import { encodePng } from '../lib/png.mjs';

// Frames a row in a sheet (Export, the editor's sheet view): a tile set exported as a sheet is 16 tiles wide.
export const SHEET_COLS = 16;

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

// Frames w x h cut from a picture (a sprite sheet or a sheet of tiles), left to right and top to
// bottom, at most `max`; a part frame at the edge is filled with transparent pixels. With
// `skipEmpty`, wholly transparent ones are left out.
export function pictureFrames(pic, w, h, format, bank, { dither = false, max = 65535, skipEmpty = false } = {}) {
  const values = pictureValues(pic, format, bank, { dither });
  let frames = cutSheet(values, pic.width, pic.height, w, h, TRANSPARENT[format]);
  if (skipEmpty) frames = frames.filter((f) => f.some((v) => v !== TRANSPARENT[format]));
  return frames.slice(0, max);
}

// Pixels of an image converted to another format (and bank), with dithering if asked.
export function convertImage(p, img, format, bank, { dither = false } = {}) {
  const from = bankColours(p, img.bank), to = bankColours(p, bank);
  img.frames = img.frames.map((px) => convertPixels(px, img.format, format, from, to, { dither, w: img.w }));
  img.format = format;
  img.bank = bank;
}

// An image's frames laid out as a sheet, `cols` a row (SHEET_COLS by default): { w, h, buf } of pixel values.
export const frameSheet = (s, cols = SHEET_COLS) => sheetOf(s.frames, s.w, s.h, cols, TRANSPARENT[s.format]);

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
