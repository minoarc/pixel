// SPDX-License-Identifier: GPL-3.0-only
// Pictures as the editor and the converters handle them: a Uint32Array of
// pixel values, w x h, row by row. Shapes as lists of points, flood fill,
// flips, quarter turns, shifting with wrap-around, resizing, and cutting a
// sheet into tiles or frames and laying them out again.

// ---------------------------------------------------------------- shapes

// The pixels of a line, both ends included (Bresenham).
export function linePoints(x0, y0, x1, y1) {
  const pts = [], dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy, x = x0, y = y0;
  for (;;) {
    pts.push([x, y]);
    if (x === x1 && y === y1) return pts;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
}

// The pixels of a rectangle between two corners, its outline or filled.
export function rectPoints(x0, y0, x1, y1, filled = false) {
  const [l, r] = x0 < x1 ? [x0, x1] : [x1, x0], [t, b] = y0 < y1 ? [y0, y1] : [y1, y0], pts = [];
  for (let y = t; y <= b; y++)
    for (let x = l; x <= r; x++) if (filled || y === t || y === b || x === l || x === r) pts.push([x, y]);
  return pts;
}

// The pixels of the ellipse that fits the box between two corners, its outline or filled.
export function ellipsePoints(x0, y0, x1, y1, filled = false) {
  const [l, r] = x0 < x1 ? [x0, x1] : [x1, x0], [t, b] = y0 < y1 ? [y0, y1] : [y1, y0];
  const cx = (l + r) / 2, cy = (t + b) / 2, rx = (r - l + 1) / 2, ry = (b - t + 1) / 2;
  const inside = (x, y) => x >= l && x <= r && y >= t && y <= b && ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1.0001;
  const pts = [];
  for (let y = t; y <= b; y++)
    for (let x = l; x <= r; x++) {
      if (!inside(x, y)) continue;
      if (filled || !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) pts.push([x, y]);
    }
  return pts;
}

// The pixels a flood fill from (x, y) reaches: 4-connected, the same value
// as the start, inside the box [bx, by, bw, bh] (the whole picture if none).
export function floodPoints(buf, w, h, x, y, box = [0, 0, w, h]) {
  const [bx, by, bw, bh] = box;
  if (x < bx || y < by || x >= bx + bw || y >= by + bh) return [];
  const want = buf[y * w + x], seen = new Uint8Array(w * h), pts = [], stack = [x, y];
  while (stack.length) {
    const py = stack.pop(), px = stack.pop();
    if (px < bx || py < by || px >= bx + bw || py >= by + bh) continue;
    const i = py * w + px;
    if (seen[i] || buf[i] !== want) continue;
    seen[i] = 1;
    pts.push([px, py]);
    stack.push(px + 1, py, px - 1, py, px, py + 1, px, py - 1);
  }
  return pts;
}

// ---------------------------------------------------------------- whole pictures

export function flipH(buf, w, h) {
  const out = new Uint32Array(buf.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = buf[y * w + w - 1 - x];
  return out;
}

export function flipV(buf, w, h) {
  const out = new Uint32Array(buf.length);
  for (let y = 0; y < h; y++) out.set(buf.subarray((h - 1 - y) * w, (h - y) * w), y * w);
  return out;
}

// A quarter turn clockwise: the result is h wide and w high.
export function rotate90(buf, w, h) {
  const out = new Uint32Array(buf.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[x * h + (h - 1 - y)] = buf[y * w + x];
  return out;
}

// Moved dx right and dy down; what leaves one side comes back on the other.
export function shiftWrap(buf, w, h, dx, dy) {
  const out = new Uint32Array(buf.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) out[(((y + dy) % h + h) % h) * w + ((x + dx) % w + w) % w] = buf[y * w + x];
  return out;
}

// A copy w x h, cut or filled with `fill` at the right and bottom.
export function resizeBuffer(buf, w, h, nw, nh, fill = 0) {
  const out = new Uint32Array(nw * nh).fill(fill);
  for (let y = 0; y < Math.min(h, nh); y++)
    for (let x = 0; x < Math.min(w, nw); x++) out[y * nw + x] = buf[y * w + x];
  return out;
}

// The rectangle [x, y, w, h] of a picture.
export function cropBuffer(buf, bw, x0, y0, w, h, fill = 0) {
  const out = new Uint32Array(w * h).fill(fill), bh = buf.length / bw;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = x0 + x, sy = y0 + y;
      if (sx >= 0 && sy >= 0 && sx < bw && sy < bh) out[y * w + x] = buf[sy * bw + sx];
    }
  return out;
}

// ---------------------------------------------------------------- sheets

// Pieces of the same size (tiles, frames) laid out in rows of `cols`: { w, h, buf }.
export function sheetOf(pieces, pw, ph, cols, fill = 0) {
  const n = Math.max(1, pieces.length), c = Math.max(1, Math.min(cols, n)), rows = Math.ceil(n / c);
  const w = c * pw, h = rows * ph, buf = new Uint32Array(w * h).fill(fill);
  pieces.forEach((p, i) => {
    const ox = (i % c) * pw, oy = Math.floor(i / c) * ph;
    for (let y = 0; y < ph; y++) buf.set(p.subarray(y * pw, (y + 1) * pw), (oy + y) * w + ox);
  });
  return { w, h, buf };
}

// A picture cut into pieces pw x ph, left to right, top to bottom; a part
// piece at the right or bottom edge is filled with `fill`.
export function cutSheet(buf, w, h, pw, ph, fill = 0) {
  const pieces = [];
  for (let y = 0; y < h; y += ph)
    for (let x = 0; x < w; x += pw) pieces.push(cropBuffer(buf, w, x, y, pw, ph, fill));
  return pieces;
}

export const sameBuffer = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// Frames with the duplicates left out (frame 0 always kept as it is, since as tiles it is the
// empty tile a tile map never draws): { frames, map }, map[old] being the new number of frame
// old, for animations and tile maps that use them.
export function dedupeFrames(frames) {
  const out = [], map = new Array(frames.length), seen = new Map();
  frames.forEach((t, i) => {
    const key = Array.prototype.join.call(t, ',');
    if (seen.has(key)) { map[i] = seen.get(key); return; }
    seen.set(key, out.length); map[i] = out.length; out.push(t);
  });
  return { frames: out, map };
}

// Whether every pixel is the value v.
export const allOf = (buf, v) => buf.every((x) => x === v);
