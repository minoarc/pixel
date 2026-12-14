// SPDX-License-Identifier: GPL-3.0-only
// The console's pixel formats (console_sys.h, VFMT_*), and conversion
// between them through ARGB8888.
//
// In memory a picture is a Uint32Array of pixel values in its own format:
// an RGB565 value, an ARGB8888 value or a palette index. Colours to show
// or compare are always ARGB8888 (0xAARRGGBB), transparent as 0.

import { nearestIndex, quantize } from './quantize.js';

export const VFMT_RGB565 = 0, VFMT_ARGB8888 = 1, VFMT_INDEXED8 = 2;
export const FORMAT_NAMES = ['RGB565', 'ARGB8888', 'INDEXED8'];
export const BYTES_PER_PIXEL = [2, 4, 1];
export const RGB565_TRANSPARENT = 0xF81F;           // magenta
// The value of a transparent pixel in each format.
export const TRANSPARENT = [RGB565_TRANSPARENT, 0, 0];

export const validFormat = (f) => f === 0 || f === 1 || f === 2;

export function isTransparent(format, v) {
  if (format === VFMT_RGB565) return v === RGB565_TRANSPARENT;
  if (format === VFMT_ARGB8888) return (v >>> 24) === 0;
  return v === 0;
}

// RGB565 to ARGB, each channel widened by repeating its top bits; magenta is transparent (0).
export function rgb565ToArgb(v) {
  if (v === RGB565_TRANSPARENT) return 0;
  const r = (v >> 11) & 31, g = (v >> 5) & 63, b = v & 31;
  return (0xFF000000 | ((r << 3 | r >> 2) << 16) | ((g << 2 | g >> 4) << 8) | (b << 3 | b >> 2)) >>> 0;
}

// ARGB to RGB565, rounded; alpha below 128 is transparent, and an opaque
// magenta is moved one step of blue so it stays visible.
export function argbToRgb565(c) {
  if ((c >>> 24) < 128) return RGB565_TRANSPARENT;
  const r = Math.min(31, Math.round(((c >>> 16) & 255) * 31 / 255));
  const g = Math.min(63, Math.round(((c >>> 8) & 255) * 63 / 255));
  const b = Math.min(31, Math.round((c & 255) * 31 / 255));
  const v = r << 11 | g << 5 | b;
  return v === RGB565_TRANSPARENT ? v - 1 : v;
}

// One pixel value as ARGB; `bank` is the 256 colours for INDEXED8 (index 0 transparent).
export function valueToArgb(format, v, bank) {
  if (format === VFMT_RGB565) return rgb565ToArgb(v);
  if (format === VFMT_ARGB8888) return (v >>> 24) ? v >>> 0 : 0;
  return v === 0 || !bank ? 0 : bank[v] >>> 0;
}

// One ARGB colour as a value of the format (INDEXED8: the nearest colour of the bank).
export function argbToValue(format, c, bank) {
  if (format === VFMT_RGB565) return argbToRgb565(c);
  if (format === VFMT_ARGB8888) return (c >>> 24) ? c >>> 0 : 0;
  return (c >>> 24) < 128 ? 0 : nearestIndex(bank, c);
}

export function toArgb(format, values, bank) {
  const out = new Uint32Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = valueToArgb(format, values[i], bank);
  return out;
}

// ARGB pixels as values of the format; INDEXED8 is quantised to the bank,
// with Floyd-Steinberg dithering if `dither` (then `w` is the row length).
export function fromArgb(format, argb, bank, { dither = false, w = argb.length } = {}) {
  if (format === VFMT_INDEXED8) return Uint32Array.from(quantize(argb, w, Math.ceil(argb.length / w), bank, { dither }));
  const out = new Uint32Array(argb.length);
  for (let i = 0; i < argb.length; i++) out[i] = argbToValue(format, argb[i], bank);
  return out;
}

// Pixel values from one format (and bank) to another.
export function convertPixels(values, from, to, fromBank, toBank, opts = {}) {
  if (from === to && (from !== VFMT_INDEXED8 || fromBank === toBank)) return Uint32Array.from(values);
  return fromArgb(to, toArgb(from, values, fromBank), toBank, opts);
}

// Pixel values as the bytes the video driver reads: little-endian uint16, uint32 or one byte each.
export function packPixels(values, format) {
  const n = values.length, bpp = BYTES_PER_PIXEL[format], out = new Uint8Array(n * bpp);
  if (bpp === 1) for (let i = 0; i < n; i++) out[i] = values[i];
  else if (bpp === 2) for (let i = 0; i < n; i++) { out[2 * i] = values[i] & 255; out[2 * i + 1] = values[i] >>> 8 & 255; }
  else {
    const dv = new DataView(out.buffer);
    for (let i = 0; i < n; i++) dv.setUint32(4 * i, values[i], true);
  }
  return out;
}

export function unpackPixels(bytes, format, count, at = 0) {
  const out = new Uint32Array(count), bpp = BYTES_PER_PIXEL[format];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bpp === 1) for (let i = 0; i < count; i++) out[i] = bytes[at + i];
  else if (bpp === 2) for (let i = 0; i < count; i++) out[i] = dv.getUint16(at + 2 * i, true);
  else for (let i = 0; i < count; i++) out[i] = dv.getUint32(at + 4 * i, true);
  return out;
}

// '#rrggbb' and back; hex of ARGB as 'AARRGGBB'.
export const argbToHex = (c) => '#' + ((c >>> 0) & 0xFFFFFF).toString(16).padStart(6, '0');
export function hexToArgb(hex, alpha = 255) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  return ((alpha & 255) << 24 | parseInt(m[1], 16)) >>> 0;
}
