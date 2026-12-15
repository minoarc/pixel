// SPDX-License-Identifier: GPL-3.0-only
// Palettes: the default bank of a new graphics file, the nearest colour of a bank,
// true-colour pictures quantised to a bank (optionally with Floyd-Steinberg
// dithering), and a bank made from a picture's colours (median cut when
// there are more than fit).
//
// A bank is a Uint32Array of 256 ARGB8888 colours; index 0 is transparent
// for INDEXED8 pixels whatever its value, so it is never picked as a colour.

// Distance between colours, red, green and blue weighted for the eye.
function colourDistance(r1, g1, b1, c) {
  const dr = r1 - ((c >>> 16) & 255), dg = g1 - ((c >>> 8) & 255), db = b1 - (c & 255);
  return 2 * dr * dr + 4 * dg * dg + 3 * db * db;
}

function nearestRgb(bank, r, g, b) {
  let best = 1, bestD = Infinity;
  for (let i = 1; i < 256; i++) {
    const d = colourDistance(r, g, b, bank[i]);
    if (d < bestD) { bestD = d; best = i; if (d === 0) break; }
  }
  return best;
}

// The index (1-255) of the bank's colour nearest to an ARGB colour.
export const nearestIndex = (bank, c) => nearestRgb(bank, (c >>> 16) & 255, (c >>> 8) & 255, c & 255);

// ARGB pixels (w x h) as indices of the bank; alpha below 128 is index 0.
export function quantize(argb, w, h, bank, { dither = false } = {}) {
  const out = new Uint8Array(argb.length), cache = new Map();
  const pick = (r, g, b) => {
    const key = r << 16 | g << 8 | b;
    let i = cache.get(key);
    if (i === undefined) { i = nearestRgb(bank, r, g, b); cache.set(key, i); }
    return i;
  };
  if (!dither) {
    for (let i = 0; i < argb.length; i++) {
      const c = argb[i];
      out[i] = (c >>> 24) < 128 ? 0 : pick((c >>> 16) & 255, (c >>> 8) & 255, c & 255);
    }
    return out;
  }
  // error carried to this row and the next, three channels a pixel
  let cur = new Float32Array((w + 2) * 3), next = new Float32Array((w + 2) * 3);
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  for (let y = 0; y < h; y++) {
    next.fill(0);
    for (let x = 0; x < w; x++) {
      const i = y * w + x, c = argb[i];
      if (i >= argb.length) break;
      if ((c >>> 24) < 128) { out[i] = 0; continue; }
      const e = (x + 1) * 3;
      const r = clamp(((c >>> 16) & 255) + cur[e]), g = clamp(((c >>> 8) & 255) + cur[e + 1]), b = clamp((c & 255) + cur[e + 2]);
      const k = pick(r, g, b), p = bank[k];
      out[i] = k;
      const er = r - ((p >>> 16) & 255), eg = g - ((p >>> 8) & 255), eb = b - (p & 255);
      const spread = (arr, at, f) => { arr[at] += er * f; arr[at + 1] += eg * f; arr[at + 2] += eb * f; };
      spread(cur, e + 3, 7 / 16);
      spread(next, e - 3, 3 / 16);
      spread(next, e, 5 / 16);
      spread(next, e + 3, 1 / 16);
    }
    [cur, next] = [next, cur];
  }
  return out;
}

// A bank for a picture: its opaque colours (alpha 128 and up) from index 1,
// in the order they first appear (or `order`, colours to put first, such as
// a PNG's palette), reduced by median cut if more than `max` (at most 255).
export function makePalette(argb, { max = 255, order = [] } = {}) {
  const bank = new Uint32Array(256), seen = new Map();
  for (const c of [...order, ...argb]) if ((c >>> 24) >= 128 && !seen.has(c >>> 0)) seen.set(c >>> 0, seen.size);
  const colours = [...seen.keys()];
  const used = argb.length ? new Set(Array.from(argb, (c) => c >>> 0)) : null;
  const keep = colours.length <= max ? colours : medianCut(colours.filter((c) => !used || used.has(c)), max);
  keep.slice(0, 255).forEach((c, i) => { bank[i + 1] = c; });
  return bank;
}

// Up to n colours standing for the given ones: the box with the widest
// channel is split at its median until there are n boxes; each gives its mean.
export function medianCut(colours, n) {
  if (colours.length <= n) return colours.slice();
  const ch = (c, k) => (c >>> (16 - 8 * k)) & 255;
  let boxes = [colours.slice()];
  const range = (box) => {
    let best = -1, bestK = 0;
    for (let k = 0; k < 3; k++) {
      let lo = 255, hi = 0;
      for (const c of box) { const v = ch(c, k); if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi - lo > best) { best = hi - lo; bestK = k; }
    }
    return [best, bestK];
  };
  while (boxes.length < n) {
    let pick = -1, pickR = 0, pickK = 0;
    boxes.forEach((b, i) => { if (b.length > 1) { const [r, k] = range(b); if (r > pickR || pick < 0) { pick = i; pickR = r; pickK = k; } } });
    if (pick < 0) break;
    const box = boxes[pick].sort((a, b) => ch(a, pickK) - ch(b, pickK)), mid = box.length >> 1;
    boxes.splice(pick, 1, box.slice(0, mid), box.slice(mid));
  }
  return boxes.map((box) => {
    let r = 0, g = 0, b = 0, a = 0;
    for (const c of box) { r += ch(c, 0); g += ch(c, 1); b += ch(c, 2); a += c >>> 24; }
    const m = (v) => Math.round(v / box.length);
    return (m(a) << 24 | m(r) << 16 | m(g) << 8 | m(b)) >>> 0;
  });
}

// The bank a new graphics file starts with: 0 transparent, 1-16 greys from black
// to white, 17-232 a 6 x 6 x 6 colour cube, 233-255 skin, earth, sky and
// foliage shades the cube lacks.
export const EXTRA_COLOURS = [
  0xFFFFE0BD, 0xFFFFCD94, 0xFFEAC086, 0xFFD1A3A4, 0xFFC68642, 0xFF8D5524, 0xFF5C3A21, 0xFF3B2314,   // skin and hair
  0xFF7F6A4F, 0xFFA89F7E, 0xFF6E6259, 0xFF4A3B30, 0xFFB5651D, 0xFFD2B48C,                             // earth, wood, sand
  0xFF203A60, 0xFF3C6E9F, 0xFF87BCE0, 0xFFCFE8F5,                                                     // night to day sky
  0xFF1E5631, 0xFF4E8C2F, 0xFF8DB84A, 0xFFC6DE84, 0xFF5B3A6E];                                        // foliage, dusk
export function defaultPalette() {
  const bank = new Uint32Array(256);
  for (let i = 0; i < 16; i++) { const v = Math.round(i * 255 / 15); bank[1 + i] = (0xFF000000 | v << 16 | v << 8 | v) >>> 0; }
  const step = [0, 51, 102, 153, 204, 255];
  let k = 17;
  for (let r = 0; r < 6; r++) for (let g = 0; g < 6; g++) for (let b = 0; b < 6; b++)
    bank[k++] = (0xFF000000 | step[r] << 16 | step[g] << 8 | step[b]) >>> 0;
  EXTRA_COLOURS.forEach((c, i) => { bank[233 + i] = c; });
  return bank;
}
