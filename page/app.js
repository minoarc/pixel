// SPDX-License-Identifier: GPL-3.0-only
// The editor's page: the editor around the graphics library (globalThis.SPRITES,
// src/). scripts/build.mjs inlines this file into page/index.html.
//
// The graphics file P is replaced, never changed in place, where an undo step
// could still see it: snapshot() keeps a copy of its structure that shares
// the pixel arrays, and own() copies an array before its first change after
// a snapshot. So an undo step costs little more than the pixels that changed.
//
// Graphics files are kept in the browser, in a project of the shared Minoarc
// store (lib/minoarc-store.js, docs/projects.md of minoarc/library) that the
// tracker and the studio use too; the address holds both, ?project=…&graphics=….

const S = SPRITES;
const $ = (id) => document.getElementById(id);
const COLS = S.SHEET_COLS, PAD = 24, MAX_ZOOM = 64;
const M = MinoarcStore;
const IDX = S.VFMT_INDEXED8, T = S.TRANSPARENT;
const TOOLS = [['pencil', 'B', '✎', 'Pencil'], ['eraser', 'E', '⌫', 'Eraser'], ['line', 'L', '╱', 'Line'],
  ['rect', 'R', '▭', 'Rectangle'], ['ellipse', 'O', '◯', 'Ellipse'], ['fill', 'G', '▧', 'Flood fill'],
  ['picker', 'I', '⊙', 'Eyedropper'], ['select', 'M', '⬚', 'Select, move, copy and paste'], ['origin', 'H', '✛', 'Hot spot (the image\'s origin)']];
const FORMAT_OPTIONS = [[IDX, 'INDEXED8 (palette)'], [S.VFMT_RGB565, 'RGB565'], [S.VFMT_ARGB8888, 'ARGB8888']];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const hex = (v, n) => v.toString(16).toUpperCase().padStart(n, '0');
const abgr = (c) => ((c & 0xFF00FF00) | (c >>> 16 & 0xFF) | (c & 0xFF) << 16) >>> 0;   // ARGB as ImageData's bytes, little endian
const cssColour = (c) => `rgba(${c >>> 16 & 255},${c >>> 8 & 255},${c & 255},${((c >>> 24) / 255).toFixed(3)})`;

let P = S.newGraphics();
const ui = { kind: 'image', index: 0, frame: 0, entry: 0, sheet: false, bankView: 0, palPick: 16, zoom: 0,
  grid: true, tileGrid: true, onion: false, tool: 'pencil', filled: false, slot: 0,
  colors: [[0xFFFF, S.RGB565_TRANSPARENT], [0xFFFFFFFF, 0], [16, 0]] };
let sel = null;              // { x, y, w, h, float: pixel values lifted or pasted, or null }
let clip = null, drag = null, hover = null;
let undoStack = [], redoStack = [], fresh = new WeakSet(), lastKey = null, lastTime = 0;
let dirty = false, fileHandle = null, fileName = 'graphics.rgfx', version = 0;
// The open project { id, name } and graphics file { id, created } of the shared store, or null.
let project = null, file = null, loadingFile = false, elsewhere = false;

// ---------------------------------------------------------------- the graphics file and where we are

const listOf = (kind) => (kind === 'image' ? P.images : P.anims);
const curAnim = () => (ui.kind === 'anim' ? P.anims[ui.index] || null : null);
// The image shown: the selected one, or the one the selected animation shows; -1 for none.
const imageNo = () => (ui.kind === 'image' ? ui.index : curAnim() ? curAnim().image : -1);
const asset = () => P.images[imageNo()] || null;
// With an animation selected, the current frame is the selected entry's.
function entryFrame() { const an = curAnim(); if (an && an.entries[ui.entry]) ui.frame = an.entries[ui.entry].frame; }
const frameNo = () => ui.frame;
const formatOf = () => { const a = asset(); return a ? a.format : IDX; };
// An image of more than one 8 x 8 or 16 x 16 frame is most likely tiles: shown as a sheet at first.
const sheetFirst = (a) => !!a && S.tileSizeOf(a) > 0 && a.frames.length > 1;

// Keep every number of `ui` pointing at something that exists.
function fix() {
  if (!listOf(ui.kind).length) ui.kind = P.images.length || !P.anims.length ? 'image' : 'anim';
  ui.index = clamp(ui.index, 0, Math.max(0, listOf(ui.kind).length - 1));
  const an = curAnim();
  if (an) ui.entry = clamp(ui.entry, 0, an.entries.length - 1);
  const a = asset();
  if (a) ui.frame = clamp(ui.frame, 0, a.frames.length - 1);
  if (P.banks.length) ui.bankView = clamp(ui.bankView, P.palFirst, P.palFirst + P.banks.length - 1);
  ui.palPick = clamp(ui.palPick, 0, 255);
}

function select(kind, index) {
  commitFloat();
  sel = null;
  const same = kind === ui.kind && index === ui.index;
  ui.kind = kind; ui.index = index;
  if (!same) { ui.frame = 0; ui.entry = 0; ui.zoom = 0; ui.sheet = kind === 'anim' ? !!(P.anims[index] && P.anims[index].tile) : sheetFirst(P.images[index]); }
  fix(); if (!same) entryFrame();
  const a = asset();
  if (a && a.format === IDX) ui.bankView = a.bank;
  if (kind === 'anim') { pv.start = performance.now(); pv.run = true; }
  renderAll();
}

// ---------------------------------------------------------------- undo

function freeze(p) {
  return { ...p, banks: p.banks.slice(), images: p.images.map((s) => ({ ...s, frames: s.frames.slice() })),
    anims: p.anims.map((a) => ({ ...a, entries: a.entries.map((e) => ({ ...e })) })),
    editor: { ...p.editor }, extra: p.extra.slice() };
}
const where = () => ({ kind: ui.kind, index: ui.index, frame: ui.frame, entry: ui.entry, sheet: ui.sheet, bankView: ui.bankView });

// Before every change. Changes with the same key in quick succession (typing a name) make one step.
function snapshot(key) {
  const now = performance.now();
  if (key && key === lastKey && now - lastTime < 1500) { lastTime = now; return; }
  lastKey = key || null; lastTime = now;
  undoStack.push({ p: freeze(P), at: where() });
  if (undoStack.length > 300) undoStack.shift();
  redoStack = [];
  fresh = new WeakSet();
}
// holder[k], a pixel array, made safe to change.
function own(holder, k) {
  const a = holder[k];
  if (fresh.has(a)) return a;
  const c = a.slice();
  holder[k] = c; fresh.add(c);
  return c;
}
function undoRedo(from, to, what) {
  commitFloat();
  const u = from.pop();
  if (!u) return status(`Nothing to ${what}.`);
  to.push({ p: freeze(P), at: where() });
  P = u.p; Object.assign(ui, u.at);
  fresh = new WeakSet(); lastKey = null; sel = null;
  fix(); changed(); renderAll();
  status(what === 'undo' ? 'Undone.' : 'Redone.');
}
const undo = () => undoRedo(undoStack, redoStack, 'undo');
const redo = () => undoRedo(redoStack, undoStack, 'redo');

function changed() {
  dirty = true; version++; store();
  $('undo').disabled = !undoStack.length; $('redo').disabled = !redoStack.length;
}
function status(text, error) { $('status').textContent = text; $('foot').classList.toggle('error', !!error); }

// ---------------------------------------------------------------- the drawing surface

// What the canvas shows and the tools draw on: a frame of the image, or all its
// frames as a sheet of COLS a row (a tile sheet, for an image used as tiles).
function surface() {
  const a = asset();
  if (!a) return null;
  const fmt = a.format, bank = S.bankColours(P, a.bank), t0 = T[fmt];
  if (ui.sheet) {
    const fw = a.w, fh = a.h, count = a.frames.length, rows = Math.ceil(count / COLS), w = COLS * fw, h = rows * fh;
    const frameAt = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : Math.floor(y / fh) * COLS + Math.floor(x / fw));
    const valid = (t) => t >= 0 && t < count;
    const can = (x, y) => valid(frameAt(x, y));
    return { a, fmt, bank, w, h, fw, fh, count, frameAt, sheet: true, can, exists: can,
      get: (x, y) => { const t = frameAt(x, y); return valid(t) ? a.frames[t][(y % fh) * fw + (x % fw)] : t0; },
      set: (x, y, v) => { const t = frameAt(x, y); if (valid(t)) own(a.frames, t)[(y % fh) * fw + (x % fw)] = v; },
      box: (x, y) => [x - x % fw, y - y % fh, fw, fh],
      frameBox: (t) => [(t % COLS) * fw, Math.floor(t / COLS) * fh, fw, fh] };
  }
  const f = clamp(frameNo(), 0, a.frames.length - 1), w = a.w, h = a.h;
  const can = (x, y) => x >= 0 && y >= 0 && x < w && y < h;
  return { a, fmt, bank, w, h, f, can, exists: can,
    get: (x, y) => (can(x, y) ? a.frames[f][y * w + x] : t0),
    set: (x, y, v) => { if (can(x, y)) own(a.frames, f)[y * w + x] = v; },
    box: () => [0, 0, w, h] };
}

function readRect(sf, x0, y0, w, h) {
  const out = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = sf.get(x0 + x, y0 + y);
  return out;
}
function writeRect(sf, x0, y0, w, h, buf, opaqueOnly) {
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = buf[y * w + x];
      if (opaqueOnly && S.isTransparent(sf.fmt, v)) continue;
      sf.set(x0 + x, y0 + y, v);
    }
}
const paint = (sf, pts, v) => { for (const [x, y] of pts) sf.set(x, y, v); };

// The part transforms work on without a selection: the whole frame (in a sheet, the current one).
function wholeArea(sf) {
  return sf.sheet ? sf.frameBox(clamp(ui.frame, 0, sf.count - 1)) : [0, 0, sf.w, sf.h];
}

// ---------------------------------------------------------------- selection, clipboard, transforms

function lift() {
  const sf = surface();
  if (!sf || !sel || sel.float) return;
  snapshot();
  sel.float = readRect(sf, sel.x, sel.y, sel.w, sel.h);
  for (let y = 0; y < sel.h; y++) for (let x = 0; x < sel.w; x++) sf.set(sel.x + x, sel.y + y, T[sf.fmt]);
}
function commitFloat() {
  if (!sel || !sel.float) return;
  const sf = surface();
  if (sf) writeRect(sf, sel.x, sel.y, sel.w, sel.h, sel.float, true);
  sel.float = null;
  changed(); renderStrip();
}
function copy(cut) {
  const sf = surface();
  if (!sf) return;
  const r = sel ? [sel.x, sel.y, sel.w, sel.h] : wholeArea(sf);
  const buf = sel && sel.float ? sel.float.slice() : readRect(sf, ...r);
  clip = { w: r[2], h: r[3], buf, fmt: sf.fmt, bank: sf.bank ? sf.bank.slice() : null };
  if (cut) {
    if (sel && sel.float) { sel.float = null; changed(); }
    else { snapshot(); for (let y = 0; y < r[3]; y++) for (let x = 0; x < r[2]; x++) sf.set(r[0] + x, r[1] + y, T[sf.fmt]); changed(); }
    renderStrip();
  }
  status(`${cut ? 'Cut' : 'Copied'} ${clip.w} × ${clip.h} pixels.`);
  requestRender();
}
function paste() {
  const sf = surface();
  if (!sf || !clip) return status(clip ? 'Nothing to paste into.' : 'Nothing copied yet.');
  commitFloat();
  const same = clip.fmt === sf.fmt && (sf.fmt !== IDX || (clip.bank && sf.bank && S.sameBuffer(clip.bank, sf.bank)));
  const buf = same ? clip.buf.slice() : S.convertPixels(clip.buf, clip.fmt, sf.fmt, clip.bank, sf.bank || new Uint32Array(256), { w: clip.w });
  let x = 0, y = 0;
  if (hover && sf.exists(hover[0], hover[1])) [x, y] = hover;
  else if (sel) ({ x, y } = sel);
  else if (sf.sheet) [x, y] = wholeArea(sf);
  snapshot();
  sel = { x, y, w: clip.w, h: clip.h, float: buf };
  setTool('select');
  status(`Pasted ${clip.w} × ${clip.h} pixels${same ? '' : `, converted to ${S.FORMAT_NAMES[sf.fmt]}`}: drag it into place, Enter to put it down.`);
  requestRender();
}
function clearSelection() {
  const sf = surface();
  if (!sf || !sel) return;
  if (sel.float) sel.float = null;
  else { snapshot(); for (let y = 0; y < sel.h; y++) for (let x = 0; x < sel.w; x++) sf.set(sel.x + x, sel.y + y, T[sf.fmt]); }
  changed(); renderStrip(); requestRender();
}
function deselect() { commitFloat(); sel = null; requestRender(); }

const OPS = {
  flipH: (b, w, h) => [S.flipH(b, w, h), w, h], flipV: (b, w, h) => [S.flipV(b, w, h), w, h],
  rotate: (b, w, h) => [S.rotate90(b, w, h), h, w],
  left: (b, w, h) => [S.shiftWrap(b, w, h, -1, 0), w, h], right: (b, w, h) => [S.shiftWrap(b, w, h, 1, 0), w, h],
  up: (b, w, h) => [S.shiftWrap(b, w, h, 0, -1), w, h], down: (b, w, h) => [S.shiftWrap(b, w, h, 0, 1), w, h] };
function transform(op) {
  const sf = surface();
  if (!sf) return;
  if (sel) {
    if (!sel.float) lift();
    const [buf, w, h] = OPS[op](sel.float, sel.w, sel.h);
    sel.float = buf; sel.w = w; sel.h = h;
    changed(); requestRender();
    return;
  }
  const r = wholeArea(sf);
  if (op === 'rotate' && r[2] !== r[3]) return status('Select a square part to turn a frame that is not square.', true);
  snapshot();
  const [buf] = OPS[op](readRect(sf, ...r), r[2], r[3]);
  writeRect(sf, ...r, buf, false);
  changed(); renderStrip(); requestRender();
}

// ---------------------------------------------------------------- the canvas

const scroller = $('scroller'), view = $('view'), spacer = $('spacer'), tmp = document.createElement('canvas');
let geo = { ox: 0, oy: 0, z: 1 }, queued = false, checker = null, theme = null;
const requestRender = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; renderCanvas(); }); } };
// The scroller's inner size in whole pixels, rounded down. clientWidth and clientHeight round
// a fractional size to the nearest pixel, which can be up to half a pixel more than there is.
function clientSize() {
  const r = scroller.getBoundingClientRect();
  return { cw: Math.floor(r.width - (scroller.offsetWidth - scroller.clientWidth)),
    ch: Math.floor(r.height - (scroller.offsetHeight - scroller.clientHeight)) };
}
function readTheme() {
  const cs = getComputedStyle(document.documentElement), v = (n) => cs.getPropertyValue(n).trim();
  theme = { panel: v('--panel'), panel2: v('--panel2'), line: v('--line'), faint: v('--faint'), dim: v('--dim'), cur: v('--cur'),
    accent: v('--accent'), bg: v('--bg'), fx: v('--fx'), mono: v('--mono') };
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const x = c.getContext('2d');
  x.fillStyle = theme.panel; x.fillRect(0, 0, 16, 16);
  x.fillStyle = theme.panel2; x.fillRect(0, 0, 8, 8); x.fillRect(8, 8, 8, 8);
  checker = c;
}
function fitZoom(sf) {
  const { cw, ch } = clientSize();
  return clamp(Math.floor(Math.min((cw - 2 * PAD) / sf.w, (ch - 2 * PAD) / sf.h)), 1, MAX_ZOOM);
}

function renderCanvas() {
  if (!theme) readTheme();
  const sf = surface(), dpr = window.devicePixelRatio || 1;
  const { cw, ch } = clientSize();
  if (view.width !== Math.round(cw * dpr) || view.height !== Math.round(ch * dpr)) {
    view.width = Math.round(cw * dpr); view.height = Math.round(ch * dpr);
    view.style.width = cw + 'px'; view.style.height = ch + 'px';
  }
  const ctx = view.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  if (!sf) {
    spacer.style.width = spacer.style.height = '0px';
    ctx.fillStyle = theme.dim; ctx.font = `13px ${theme.mono}`;
    ctx.fillText('Add an image to draw on.', 20, 30);
    $('z-val').textContent = '';
    return;
  }
  if (!ui.zoom) ui.zoom = fitZoom(sf);
  const z = ui.zoom, W = sf.w * z, H = sf.h * z;
  $('z-val').textContent = `${z}×`;
  // The spacer gives the scroller the picture's size and never the scroller's own: sized from
  // the scroller, a scroll bar coming or going changes the size it was made from, and the
  // scroll bars can turn on and off every frame.
  spacer.style.width = W + 2 * PAD + 'px'; spacer.style.height = H + 2 * PAD + 'px';
  const ox = (W + 2 * PAD <= cw ? Math.floor((cw - W) / 2) : PAD - scroller.scrollLeft);
  const oy = (H + 2 * PAD <= ch ? Math.floor((ch - H) / 2) : PAD - scroller.scrollTop);
  geo = { ox, oy, z };
  const x0 = Math.max(0, Math.floor(-ox / z)), y0 = Math.max(0, Math.floor(-oy / z));
  const x1 = Math.min(sf.w, Math.ceil((cw - ox) / z)), y1 = Math.min(sf.h, Math.ceil((ch - oy) / z));
  if (x1 <= x0 || y1 <= y0) return;
  const vw = x1 - x0, vh = y1 - y0;
  ctx.fillStyle = ctx.createPattern(checker, 'repeat');
  ctx.fillRect(ox + x0 * z, oy + y0 * z, vw * z, vh * z);

  // the pixels: onion skin under transparent ones, the floating selection and a shape being drawn on top
  tmp.width = vw; tmp.height = vh;
  const tctx = tmp.getContext('2d'), img = tctx.createImageData(vw, vh), d32 = new Uint32Array(img.data.buffer);
  const onion = ui.onion && !sf.sheet && sf.f > 0 ? sf.a.frames[sf.f - 1] : null;
  const shape = drag && drag.preview ? new Set(drag.preview.map(([x, y]) => y * sf.w + x)) : null;
  const fl = sel && sel.float ? sel : null;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      let v = sf.get(x, y);
      if (fl && x >= fl.x && y >= fl.y && x < fl.x + fl.w && y < fl.y + fl.h) {
        const fv = fl.float[(y - fl.y) * fl.w + x - fl.x];
        if (!S.isTransparent(sf.fmt, fv)) v = fv;
      }
      if (shape && shape.has(y * sf.w + x) && sf.can(x, y)) v = drag.value;
      let c = S.valueToArgb(sf.fmt, v, sf.bank);
      if (!(c >>> 24) && onion) {
        const oc = S.valueToArgb(sf.fmt, onion[y * sf.w + x], sf.bank);
        if (oc >>> 24) c = (0x50000000 | (oc & 0xFFFFFF)) >>> 0;
      }
      d32[(y - y0) * vw + x - x0] = abgr(c);
    }
  tctx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, ox + x0 * z, oy + y0 * z, vw * z, vh * z);

  const px = (x) => ox + x * z, py = (y) => oy + y * z;
  const lines = (sx, sy, colour, width) => {
    ctx.strokeStyle = colour; ctx.lineWidth = width;
    ctx.beginPath();
    for (let x = Math.ceil(x0 / sx) * sx; x <= x1; x += sx) { ctx.moveTo(px(x) + 0.5, py(y0)); ctx.lineTo(px(x) + 0.5, py(y1)); }
    for (let y = Math.ceil(y0 / sy) * sy; y <= y1; y += sy) { ctx.moveTo(px(x0), py(y) + 0.5); ctx.lineTo(px(x1), py(y) + 0.5); }
    ctx.stroke();
  };
  if (ui.grid && z >= 6) lines(1, 1, theme.line, 1);
  if (ui.tileGrid) { if (sf.sheet) lines(sf.fw, sf.fh, theme.faint, 1); else lines(8, 8, theme.faint, 1); }

  if (sf.sheet) {
    // places past the last frame, and the current frame
    const { fw, fh } = sf;
    ctx.fillStyle = theme.bg;
    for (let t = sf.count; t < Math.ceil(sf.count / COLS) * COLS; t++) { const [bx, by] = sf.frameBox(t); ctx.fillRect(px(bx), py(by), fw * z, fh * z); }
    const [cx, cy] = sf.frameBox(clamp(ui.frame, 0, sf.count - 1));
    ctx.strokeStyle = theme.cur; ctx.lineWidth = 2; ctx.strokeRect(px(cx) + 1, py(cy) + 1, fw * z - 2, fh * z - 2);
  } else {
    // the origin (hot spot)
    const a = sf.a, cx = px(a.ox) + z / 2, cy = py(a.oy) + z / 2;
    ctx.strokeStyle = theme.cur; ctx.lineWidth = 1; ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(px(0) - 8, Math.round(cy) + 0.5); ctx.lineTo(px(sf.w) + 8, Math.round(cy) + 0.5);
    ctx.moveTo(Math.round(cx) + 0.5, py(0) - 8); ctx.lineTo(Math.round(cx) + 0.5, py(sf.h) + 8);
    ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(3, z / 2.5), 0, 2 * Math.PI); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (sel) {
    ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
    ctx.strokeStyle = theme.bg; ctx.strokeRect(px(sel.x) + 0.5, py(sel.y) + 0.5, sel.w * z - 1, sel.h * z - 1);
    ctx.lineDashOffset = 3.5; ctx.strokeStyle = theme.accent; ctx.strokeRect(px(sel.x) + 0.5, py(sel.y) + 0.5, sel.w * z - 1, sel.h * z - 1);
    ctx.setLineDash([]); ctx.lineDashOffset = 0;
  }
  if (hover && sf.exists(hover[0], hover[1]) && z >= 3) {
    ctx.strokeStyle = theme.cur; ctx.lineWidth = 1;
    ctx.strokeRect(px(hover[0]) + 0.5, py(hover[1]) + 0.5, z - 1, z - 1);
  }
}

function setZoom(z, cx = clientSize().cw / 2, cy = clientSize().ch / 2) {
  const sf = surface();
  if (!sf) return;
  z = clamp(Math.round(z), 1, MAX_ZOOM);
  if (z === ui.zoom) return;
  const fx = (cx - geo.ox) / geo.z, fy = (cy - geo.oy) / geo.z;
  ui.zoom = z;
  renderCanvas();
  const { cw, ch } = clientSize();
  if (sf.w * z + 2 * PAD > cw) scroller.scrollLeft = PAD + fx * z - cx;
  if (sf.h * z + 2 * PAD > ch) scroller.scrollTop = PAD + fy * z - cy;
  renderCanvas();
  store();
}

// ---------------------------------------------------------------- the tools

function setTool(t) {
  if (t !== 'select' && sel) deselect();
  ui.tool = t;
  renderTools();
}
function toPixel(e) {
  const r = scroller.getBoundingClientRect();
  return [Math.floor((e.clientX - r.left - geo.ox) / geo.z), Math.floor((e.clientY - r.top - geo.oy) / geo.z)];
}
const inSel = (x, y) => sel && x >= sel.x && y >= sel.y && x < sel.x + sel.w && y < sel.y + sel.h;

scroller.addEventListener('pointerdown', (e) => {
  const r = scroller.getBoundingClientRect();
  if (e.clientX - r.left >= scroller.clientWidth || e.clientY - r.top >= scroller.clientHeight) return;   // the scroll bars
  scroller.focus();
  if (e.button === 1) {
    e.preventDefault();
    drag = { pan: true, sx: e.clientX, sy: e.clientY, sl: scroller.scrollLeft, st: scroller.scrollTop };
    try { scroller.setPointerCapture(e.pointerId); } catch { /* a pointer the browser did not report */ }
    return;
  }
  const sf = surface();
  if (!sf || (e.button !== 0 && e.button !== 2)) return;
  e.preventDefault();
  try { scroller.setPointerCapture(e.pointerId); } catch { /* a pointer the browser did not report */ }
  const [x, y] = toPixel(e), k = e.button === 2 ? 1 : 0, fmt = sf.fmt;
  if (sf.sheet && sf.exists(x, y) && sf.frameAt(x, y) !== ui.frame) { ui.frame = sf.frameAt(x, y); renderStrip(); renderProps(); }
  const value = ui.tool === 'eraser' ? T[fmt] : ui.colors[fmt][k];
  switch (ui.tool) {
    case 'pencil': case 'eraser':
      commitFloat(); snapshot();
      paint(sf, [[x, y]], value);
      drag = { tool: ui.tool, last: [x, y], value };
      break;
    case 'line': case 'rect': case 'ellipse':
      commitFloat();
      drag = { tool: ui.tool, x0: x, y0: y, value, preview: [[x, y]] };
      break;
    case 'fill': {
      commitFloat();
      if (!sf.can(x, y)) break;
      const [bx, by, bw, bh] = sf.box(x, y), buf = readRect(sf, bx, by, bw, bh);
      if (buf[(y - by) * bw + x - bx] === value) break;
      snapshot();
      paint(sf, S.floodPoints(buf, bw, bh, x - bx, y - by).map(([px, py]) => [px + bx, py + by]), value);
      endEdit();
      break;
    }
    case 'picker':
      if (sf.exists(x, y)) {
        ui.colors[fmt][k] = sf.get(x, y);
        if (fmt === IDX) ui.palPick = ui.colors[fmt][k];
        renderColours();
      }
      break;
    case 'select':
      if (sel && inSel(x, y)) {
        if (!sel.float) lift();
        drag = { move: true, dx: x - sel.x, dy: y - sel.y };
      } else {
        commitFloat();
        sel = sf.exists(x, y) ? { x, y, w: 1, h: 1, float: null } : null;
        drag = sel ? { select: true, x0: x, y0: y } : null;
      }
      break;
    case 'origin':
      if (!sf.sheet) {
        snapshot('origin' + imageNo());
        sf.a.ox = x; sf.a.oy = y;
        drag = { origin: true };
        changed(); renderProps();
      }
      break;
  }
  requestRender();
});

scroller.addEventListener('pointermove', (e) => {
  if (drag && drag.pan) {
    scroller.scrollLeft = drag.sl - (e.clientX - drag.sx); scroller.scrollTop = drag.st - (e.clientY - drag.sy);
    return;
  }
  const sf = surface();
  if (!sf) return;
  const [x, y] = toPixel(e);
  const was = hover;
  hover = [x, y];
  showPos(sf, x, y);
  if (drag) {
    if (drag.tool === 'pencil' || drag.tool === 'eraser') {
      paint(sf, S.linePoints(drag.last[0], drag.last[1], x, y), drag.value);
      drag.last = [x, y];
    } else if (drag.tool === 'line') drag.preview = S.linePoints(drag.x0, drag.y0, x, y);
    else if (drag.tool === 'rect') drag.preview = S.rectPoints(drag.x0, drag.y0, x, y, ui.filled);
    else if (drag.tool === 'ellipse') drag.preview = S.ellipsePoints(drag.x0, drag.y0, x, y, ui.filled);
    else if (drag.move) { sel.x = x - drag.dx; sel.y = y - drag.dy; }
    else if (drag.select) {
      const cx = clamp(x, 0, sf.w - 1), cy = clamp(y, 0, sf.h - 1);
      sel = { x: Math.min(drag.x0, cx), y: Math.min(drag.y0, cy), w: Math.abs(cx - drag.x0) + 1, h: Math.abs(cy - drag.y0) + 1, float: null };
    } else if (drag.origin) { sf.a.ox = x; sf.a.oy = y; renderProps(); }
    requestRender();
  } else if (!was || was[0] !== x || was[1] !== y) requestRender();
});

function endDrag() {
  if (!drag) return;
  const d = drag;
  drag = null;
  const sf = surface();
  if (d.preview && sf) {
    snapshot();
    paint(sf, d.preview, d.value);
    endEdit();
  } else if (d.tool === 'pencil' || d.tool === 'eraser') endEdit();
  else if (d.move) { changed(); status('Moved: drag again, or Enter to put it down.'); }
  else if (d.select && sel) status(`Selected ${sel.w} × ${sel.h} at ${sel.x}, ${sel.y}: drag to move, Ctrl+C / Ctrl+X / Ctrl+V, flips and turns work on it.`);
  else if (d.origin) changed();
  requestRender();
}
scroller.addEventListener('pointerup', endDrag);
scroller.addEventListener('pointercancel', endDrag);
scroller.addEventListener('pointerleave', () => { if (!drag) { hover = null; $('pos').textContent = ''; requestRender(); } });
scroller.addEventListener('contextmenu', (e) => e.preventDefault());
scroller.addEventListener('scroll', requestRender);
scroller.addEventListener('wheel', (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  const r = scroller.getBoundingClientRect();
  setZoom(ui.zoom * (e.deltaY < 0 ? 1.25 : 0.8) + (e.deltaY < 0 ? 1 : -1) * 0.01, e.clientX - r.left, e.clientY - r.top);
}, { passive: false });
new ResizeObserver(requestRender).observe(scroller);

function endEdit() { changed(); renderStrip(); renderUsed(); }

function showPos(sf, x, y) {
  if (!sf.exists(x, y)) { $('pos').textContent = ''; return; }
  const v = sf.get(x, y);
  let t = `x ${x} y ${y}`;
  if (sf.sheet) t += ` · frame ${sf.frameAt(x, y)} (${x % sf.fw}, ${y % sf.fh})`;
  if (sf.fmt === IDX) t += ` · colour ${v}${v ? ' ' + S.argbToHex(S.valueToArgb(IDX, v, sf.bank)) : ' (transparent)'}`;
  else if (S.isTransparent(sf.fmt, v)) t += ' · transparent';
  else t += ` · 0x${hex(v >>> 0, sf.fmt === S.VFMT_RGB565 ? 4 : 8)}`;
  $('pos').textContent = t;
}

// ---------------------------------------------------------------- left: graphics file and lists

function renderMeta() {
  for (const [id, k] of [['m-name', 'name'], ['m-auth', 'auth'], ['m-licn', 'licn'], ['m-tver', 'tver'], ['m-desc', 'desc']])
    if (document.activeElement !== $(id)) $(id).value = P[k] || '';
  if (document.activeElement !== $('m-date')) $('m-date').value = S.dateText(P.date);
}
for (const [id, k, max] of [['m-name', 'name', 64], ['m-auth', 'auth', 128], ['m-licn', 'licn', 1024], ['m-tver', 'tver', 32], ['m-desc', 'desc', 1024]])
  $(id).addEventListener('input', (e) => {
    snapshot('meta-' + k);
    P[k] = S.bytesText(S.textBytes(e.target.value, max));
    changed();
  });
$('m-date').addEventListener('change', (e) => {
  const v = e.target.value.trim(), d = S.textDate(v);
  if (v && !d) { status('A date is YYYY-MM-DD (or YYYY-MM, YYYY).', true); return; }
  snapshot(); P.date = d; changed(); renderMeta();
});

const FMT_SHORT = ['565', '8888', 'idx'];
function bankChips(b) {
  return `<span class="chips">${[1, 16, 40, 80, 120, 160, 200, 240].map((i) => `<i style="background:${cssColour(b[i] | 0xFF000000)}"></i>`).join('')}</span>`;
}
function renderLists() {
  const users = (n) => P.images.filter((a) => a.format === IDX && a.bank === n).length;
  $('l-bank').innerHTML = P.banks.length ? P.banks.map((b, i) => {
    const n = P.palFirst + i;
    return `<li data-k="${n}" class="${n === ui.bankView ? 'sel' : ''}">${bankChips(b)}bank ${n} <span class="meta">· ${users(n)} using</span></li>`;
  }).join('') : '<li class="none">no palette</li>';
  const item = (kind, i, label, meta) => `<li data-k="${i}" class="${ui.kind === kind && ui.index === i ? 'sel on' : ''}"><span class="n">${i}</span> ${esc(label || '(no name)')} <span class="meta">${meta}</span></li>`;
  $('l-image').innerHTML = P.images.map((s, i) => item('image', i, s.name, `${sheetFirst(s) ? '▦ ' : ''}${s.w}×${s.h} ×${s.frames.length} ${FMT_SHORT[s.format]}`)).join('') || '<li class="none">none</li>';
  $('l-anim').innerHTML = P.anims.map((a, i) => item('anim', i, a.name,
    `→ ${esc(P.images[a.image] ? P.images[a.image].name : '?')}${a.tile ? ` tile ${a.tile}` : ''} ·${a.entries.length}`)).join('') || '<li class="none">none</li>';
  $('pal-first').value = P.palFirst;
  $('pal-first').disabled = !P.banks.length;
}
for (const kind of ['image', 'anim'])
  $('l-' + kind).addEventListener('click', (e) => { const li = e.target.closest('li[data-k]'); if (li) select(kind, +li.dataset.k); });
$('l-bank').addEventListener('click', (e) => { const li = e.target.closest('li[data-k]'); if (li) { ui.bankView = +li.dataset.k; renderLists(); renderColours(); } });

function uniqueName(base, list) {
  const names = new Set(list.map((x) => x.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) { const n = S.fitName(`${base.slice(0, 12)} ${i}`); if (!names.has(n)) return n; }
}
const copyAsset = (a) => (a.frames ? { ...a, frames: a.frames.map((f) => f.slice()) } : { ...a, entries: a.entries.map((e) => ({ ...e })) });
const firstBank = () => (P.banks.length ? (ui.bankView >= P.palFirst ? ui.bankView : P.palFirst) : 0);

async function listAction(kind, act) {
  if (kind === 'bank') return bankAction(act);
  const list = listOf(kind), i = ui.kind === kind ? ui.index : -1;
  if (act === 'add') {
    snapshot();
    if (kind === 'image') P.images.push(S.newImage(uniqueName('image', P.images), { bank: firstBank() }));
    else {
      const im = imageNo() >= 0 ? imageNo() : 0, a = P.images[im];
      if (!a) { undoStack.pop(); return status('An animation shows the frames of an image: add an image first.', true); }
      if (ui.sheet && a.frames.length > 1) {
        // In a sheet: a tile animation of the current frame and the next ones, up to 4.
        const tile = clamp(ui.frame, 1, a.frames.length - 1);
        P.anims.push(S.newAnim(uniqueName('anim', P.anims), im, Array.from({ length: Math.min(4, a.frames.length - tile) }, (_, k) => ({ frame: tile + k, ticks: 8 })), S.ANIM_LOOP, tile));
        status(`A tile animation of tile ${tile}: where a tile map places tile ${tile}, the game shows the entries' frames in turn.`);
      } else P.anims.push(S.newAnim(uniqueName('anim', P.anims), im, a.frames.slice(0, S.MAX_ENTRIES).map((_, f) => ({ frame: f, ticks: 8 })), S.ANIM_LOOP));
    }
    changed(); return select(kind, listOf(kind).length - 1);
  }
  if (i < 0 || !list[i]) return status(`Select ${kind === 'image' ? 'an image' : 'an animation'} first.`, true);
  if (act === 'dup') {
    snapshot();
    const c = copyAsset(list[i]);
    c.name = uniqueName(S.fitName(list[i].name + ' copy'), list);
    list.push(c);
    changed(); return select(kind, list.length - 1);
  }
  if (act === 'del') {
    if (kind === 'image') {
      const uses = P.anims.filter((a) => a.image === i).length;
      if (uses && !(await ask('Delete the image?', `${uses} animation${uses > 1 ? 's show' : ' shows'} "${list[i].name}" and will be deleted with it.`, { ok: 'Delete' }))) return;
      snapshot();
      const order = list.map((_, k) => k).filter((k) => k !== i);
      P.images = S.applyOrder(P.images, order); S.remapImages(P, order);
    } else { snapshot(); list.splice(i, 1); }
    changed(); return select(kind, Math.max(0, i - 1));
  }
  if (act === 'up' || act === 'down') {
    const to = act === 'up' ? i - 1 : i + 1;
    if (to < 0 || to >= list.length) return;
    snapshot();
    const order = S.moveOrder(list.length, i, to);
    if (kind === 'image') { P.images = S.applyOrder(P.images, order); S.remapImages(P, order); }
    else P.anims = S.applyOrder(P.anims, order);
    changed(); return select(kind, to);
  }
}
async function bankAction(act) {
  const n = ui.bankView;
  if (act === 'add' || act === 'dup') {
    if (P.banks.length && P.palFirst + P.banks.length >= 16) return status('There are 16 banks at most (0-15).', true);
    snapshot();
    const b = act === 'dup' && P.banks.length ? S.bankColours(P, n).slice() : S.defaultPalette();
    P.banks.push(b);
    ui.bankView = P.palFirst + P.banks.length - 1;
    changed(); return renderAll();
  }
  if (act === 'del') {
    if (!P.banks.length) return;
    const users = P.images.filter((a) => a.format === IDX && a.bank === n);
    if (!(await ask(`Delete bank ${n}?`, users.length ? `${users.length} INDEXED8 image${users.length > 1 ? 's draw' : ' draws'} with it and will use bank ${P.palFirst === n ? n : P.palFirst} instead; the banks after it move down one number, with the images that use them.`
      : 'The banks after it move down one number, with the images that use them.', { ok: 'Delete' }))) return;
    snapshot();
    P.banks.splice(n - P.palFirst, 1);
    for (const a of P.images) { if (a.bank === n) a.bank = P.palFirst; else if (a.bank > n && a.bank < P.palFirst + P.banks.length + 1) a.bank--; }
    fix(); changed(); return renderAll();
  }
}
document.querySelectorAll('.row[data-list]').forEach((row) => row.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (b) listAction(row.dataset.list, b.dataset.act);
}));
$('pal-first').addEventListener('change', (e) => {
  const f = clamp(+e.target.value | 0, 0, 16 - P.banks.length), delta = f - P.palFirst;
  if (!delta) { e.target.value = P.palFirst; return; }
  snapshot();
  for (const a of P.images) if (a.bank >= P.palFirst && a.bank < P.palFirst + P.banks.length) a.bank += delta;
  P.palFirst = f; ui.bankView += delta;
  changed(); renderAll();
  status(`The banks are now ${f}-${f + P.banks.length - 1}; the images that used them moved with them.`);
});

// ---------------------------------------------------------------- right: properties

function bankOptions(cur) {
  if (!P.banks.length) return '<option value="0">no banks</option>';
  return P.banks.map((_, i) => `<option value="${P.palFirst + i}"${P.palFirst + i === cur ? ' selected' : ''}>bank ${P.palFirst + i}</option>`).join('');
}
const formatSelect = (f) => `<select data-f="format">${FORMAT_OPTIONS.map(([v, n]) => `<option value="${v}"${v === f ? ' selected' : ''}>${n}</option>`).join('')}</select>`;
function renderProps() {
  const el = $('props'), focus = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset.f : null;
  if (focus === 'name') return;              // keep typing undisturbed
  const a = ui.kind === 'anim' ? curAnim() : asset();
  if (!a) { $('p-title').textContent = 'Nothing selected'; el.innerHTML = '<p class="help">Add an image or an animation on the left.</p>'; return; }
  const name = `<label>Name</label><input data-f="name" value="${esc(a.name)}" title="16 bytes of UTF-8 at most">`;
  const plays = (x) => `<label>Plays</label><span class="pair"><label class="inline"><input type="checkbox" data-f="loop"${x.flags & S.ANIM_LOOP ? ' checked' : ''}> loop</label>
        <label class="inline"><input type="checkbox" data-f="pingpong"${x.flags & S.ANIM_PINGPONG ? ' checked' : ''}> ping-pong</label></span>`;
  if (ui.kind === 'image') {
    const ts = S.tileSizeOf(a);
    $('p-title').textContent = `Image ${ui.index}`;
    el.innerHTML = `<div class="form">${name}
      <label>Format</label>${formatSelect(a.format)}
      ${a.format === IDX ? `<label>Bank</label><select data-f="bank">${bankOptions(a.bank)}</select>` : ''}
      <label>Size</label><span class="pair"><input type="number" data-f="w" min="1" max="256" value="${a.w}"> × <input type="number" data-f="h" min="1" max="256" value="${a.h}"></span>
      <label>Frames</label><span class="pair"><input type="number" data-f="count" min="1" max="${S.MAX_FRAMES}" value="${a.frames.length}"> frame ${ui.frame} shown</span>
      ${ts ? `<label>Tile size</label><select data-f="tilesize"><option value="8"${ts === 8 ? ' selected' : ''}>8 × 8</option><option value="16"${ts === 16 ? ' selected' : ''}>16 × 16</option></select>` : ''}
      <label>Origin</label><span class="pair"><input type="number" data-f="ox" min="-32768" max="32767" value="${a.ox}"> , <input type="number" data-f="oy" min="-32768" max="32767" value="${a.oy}"></span>
      </div><div class="row"><button data-act="dedupe" title="Leave out frames that repeat an earlier one">Deduplicate frames</button></div>
      <p class="help">${ts ? `Usable as tiles: frame n is tile n, and frame 0 is the empty tile a tile map shows as nothing. ` : ''}Whether an image is a sprite or tiles is the game's choice.
        The origin (hot spot, <kbd>H</kbd>) is where the game places a sprite: feet, centre. <kbd>S</kbd> shows all frames as a sheet.</p>`;
  } else {
    const im = P.images[a.image];
    $('p-title').textContent = `${a.tile ? 'Tile animation' : 'Animation'} ${ui.index}`;
    el.innerHTML = `<div class="form">${name}
      <label>Image</label><select data-f="image">${P.images.map((s, i) => `<option value="${i}"${i === a.image ? ' selected' : ''}>${i} ${esc(s.name)}</option>`).join('')}</select>
      <label>Animates tile</label><span class="pair"><input type="number" data-f="tile" min="0" max="${im ? im.frames.length - 1 : 0}" value="${a.tile}"> 0 for none</span>
      ${plays(a)}
      </div><p class="help">${a.tile ? `Wherever a tile map places tile ${a.tile}, the game shows the entries' frames in turn (water, torches), by copying each entry's pixels over tile ${a.tile}'s.`
        : 'The entries show frames of the image; give it a tile to animate that tile wherever a tile map places it.'} Without loop it stops on its last entry; ping-pong plays back and forth.</p>`;
  }
}
$('props').addEventListener('input', (e) => {
  if (e.target.dataset.f !== 'name') return;
  const a = ui.kind === 'anim' ? curAnim() : asset();
  if (!a) return;
  snapshot(`name-${ui.kind}-${ui.index}`);
  a.name = S.fitName(e.target.value);
  if (a.name !== e.target.value) e.target.value = a.name;
  changed(); renderLists();
});
$('props').addEventListener('change', (e) => { const f = e.target.dataset.f; if (f && f !== 'name') setProp(f, e.target); });
$('props').addEventListener('click', (e) => { const b = e.target.closest('button[data-act="dedupe"]'); if (b) dedupe(); });

async function setProp(f, input) {
  const v = +input.value;
  if (ui.kind === 'anim') {
    const a = curAnim();
    snapshot();
    if (f === 'image') {
      a.image = v;
      const n = P.images[v].frames.length;
      for (const en of a.entries) en.frame = Math.min(en.frame, n - 1);
      if (a.tile >= n) a.tile = 0;
      entryFrame();
    } else if (f === 'tile') {
      a.tile = clamp(v | 0, 0, P.images[a.image].frames.length - 1);
      if (a.tile) ui.sheet = true;
    } else if (f === 'loop') a.flags = input.checked ? a.flags | S.ANIM_LOOP : a.flags & ~S.ANIM_LOOP;
    else if (f === 'pingpong') a.flags = input.checked ? a.flags | S.ANIM_PINGPONG : a.flags & ~S.ANIM_PINGPONG;
    pv.start = performance.now();
    changed(); return renderAll();
  }
  const a = asset(), im = imageNo();
  if (!a) return;
  commitFloat(); sel = null;
  if (f === 'format') {
    if (v === a.format) return;
    const r = await ask(`Convert to ${S.FORMAT_NAMES[v]}?`, v === IDX ? `The colours are matched to the nearest of bank ${firstBank()}${P.banks.length ? '' : ' (a default bank is added)'}.`
      : v === S.VFMT_RGB565 ? 'Colours are rounded to 5-6-5 bits; transparent pixels become magenta (0xF81F).' : 'Every colour is kept exactly.',
    { ok: 'Convert', check: v === IDX ? 'dither (Floyd-Steinberg)' : null });
    if (!r) return renderProps();
    snapshot();
    if (v === IDX && !P.banks.length) { P.palFirst = 0; P.banks = [S.defaultPalette()]; ui.bankView = 0; }
    S.convertImage(P, a, v, v === IDX ? firstBank() : a.bank, { dither: r.checked });
    status(`Converted to ${S.FORMAT_NAMES[v]}.`);
  } else if (f === 'bank') {
    snapshot(); a.bank = v; ui.bankView = v;
  } else if (f === 'tilesize') {
    const from = S.tileSizeOf(a);
    if (v === from) return;
    if (!(await ask(`Make the tiles ${v} × ${v}?`, v === 16 ? 'The frames after frame 0 are joined four by four: frames 1-4 become frame 1 (top left, top right, bottom left, bottom right), 5-8 frame 2, and so on.'
      : 'Each frame after frame 0 is cut into four: top left, top right, bottom left, bottom right.', { ok: 'Change' }))) return renderProps();
    snapshot();
    try { S.retileImage(a, v); } catch (e) { undoStack.pop(); status(e.message, true); return renderProps(); }
    const map = S.retileMap(from, v);
    S.remapFrames(P, im, (k) => { const t = map(k); return t < a.frames.length ? t : -1; });
    ui.frame = map(ui.frame); ui.zoom = 0;
  } else if (f === 'count') {
    const n = clamp(v | 0, 1, S.MAX_FRAMES);
    if (n === a.frames.length) return renderProps();
    if (n < a.frames.length) {
      const lost = a.frames.slice(n).filter((t) => !S.allOf(t, T[a.format])).length;
      if (lost && !(await ask(`Remove ${a.frames.length - n} frames?`, `${lost} of them ${lost > 1 ? 'have' : 'has'} pixels.`, { ok: 'Remove' }))) return renderProps();
    }
    snapshot();
    a.frames = n < a.frames.length ? a.frames.slice(0, n) : a.frames.concat(Array.from({ length: n - a.frames.length }, () => new Uint32Array(a.w * a.h).fill(T[a.format])));
    S.remapFrames(P, im, (k) => (k < n ? k : -1));
  } else if (f === 'w' || f === 'h') {
    const nw = f === 'w' ? clamp(v | 0, 1, 256) : a.w, nh = f === 'h' ? clamp(v | 0, 1, 256) : a.h;
    if (nw === a.w && nh === a.h) return renderProps();
    snapshot();
    a.frames = a.frames.map((fr) => S.resizeBuffer(fr, a.w, a.h, nw, nh, T[a.format]));
    a.w = nw; a.h = nh; ui.zoom = 0;
  } else if (f === 'ox' || f === 'oy') {
    snapshot('origin' + im);
    a[f] = clamp(v | 0, -32768, 32767);
  }
  fix(); changed(); renderAll();
}
async function dedupe() {
  const a = asset(), im = imageNo();
  if (!a) return;
  const d = S.dedupeFrames(a.frames), n = a.frames.length - d.frames.length;
  if (!n) return status('No frame repeats another.');
  if (!(await ask(`Leave out ${n} duplicate frame${n > 1 ? 's' : ''}?`, 'The frames after them move down to fill the gaps, so their numbers change: tile maps made with the old numbers need the new ones (animations follow).', { ok: 'Leave out' }))) return;
  snapshot();
  a.frames = d.frames;
  S.remapFrames(P, im, (k) => d.map[k]);
  ui.frame = d.map[ui.frame] ?? 0;
  fix(); changed(); renderAll();
  status(`${n} duplicate frame${n > 1 ? 's' : ''} left out; ${a.frames.length} frames.`);
}

// ---------------------------------------------------------------- right: colours

const palCanvas = $('pal'), CELL = 15;
function renderColours() {
  if (!theme) readTheme();
  const a = asset(), fmt = a ? a.format : IDX, bank = S.bankColours(P, ui.bankView);
  // the two drawing colours
  for (const k of [0, 1]) {
    const v = ui.colors[fmt][k], c = fmt === IDX ? (v ? (bank && a && a.bank === ui.bankView ? bank[v] : (S.bankColours(P, a ? a.bank : 0) || [])[v] || 0) : 0) : S.valueToArgb(fmt, v, null);
    $('slot' + k).querySelector('i').style.background = c >>> 24 ? cssColour(c) : 'transparent';
    $('slot' + k).classList.toggle('sel', fmt !== IDX && ui.slot === k);
  }
  const desc = (v) => (fmt === IDX ? (v ? `${v}` : '0 transparent') : S.isTransparent(fmt, v) ? 'transparent' : '0x' + hex(v >>> 0, fmt === S.VFMT_RGB565 ? 4 : 8));
  $('slotinfo').innerHTML = `${esc(desc(ui.colors[fmt][0]))}<br>${esc(desc(ui.colors[fmt][1]))}`;
  // a direct colour for RGB565 and ARGB8888
  if (fmt === IDX) $('direct').innerHTML = '';
  else {
    if (!$('d-c')) {
      $('direct').innerHTML = `<div class="help">Drawing colour (${fmt === S.VFMT_RGB565 ? 'snapped to 5-6-5' : 'with alpha'}); click a box above to pick which:</div>${colourFields('d', fmt !== S.VFMT_RGB565)}
        <div class="help">In this picture:</div><div class="used" id="used"></div>`;
      wireColour('d', (c) => { ui.colors[fmt][ui.slot] = S.argbToValue(fmt, c, null); renderColours(); store(); });
    }
    $('direct').dataset.fmt = fmt;
    fillColour('d', S.valueToArgb(fmt, ui.colors[fmt][ui.slot], null) || (fmt === S.VFMT_RGB565 ? 0xFFFF00FF : 0));
    renderUsed();
  }
  // the bank
  $('bank-view').innerHTML = bankOptions(ui.bankView);
  $('bank-view').disabled = !P.banks.length;
  $('bank-note').textContent = !P.banks.length ? 'The graphics file has no palette: add a bank on the left.'
    : a && a.format === IDX && a.bank !== ui.bankView ? `This image draws with bank ${a.bank}; you are editing bank ${ui.bankView}.` : '';
  const ctx = palCanvas.getContext('2d');
  ctx.clearRect(0, 0, palCanvas.width, palCanvas.height);
  ctx.fillStyle = ctx.createPattern(checker, 'repeat');
  ctx.fillRect(0, 0, palCanvas.width, palCanvas.height);
  if (bank) {
    for (let i = 0; i < 256; i++) {
      const x = (i % 16) * CELL, y = (i >> 4) * CELL;
      if (i === 0) {
        ctx.strokeStyle = theme.faint; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x + 3, y + 3); ctx.lineTo(x + CELL - 3, y + CELL - 3); ctx.moveTo(x + CELL - 3, y + 3); ctx.lineTo(x + 3, y + CELL - 3); ctx.stroke();
        continue;
      }
      ctx.fillStyle = cssColour(bank[i]); ctx.fillRect(x + 1, y + 1, CELL - 1, CELL - 1);
    }
    const mark = (i, colour, w) => { ctx.strokeStyle = colour; ctx.lineWidth = w; ctx.strokeRect((i % 16) * CELL + 1, (i >> 4) * CELL + 1, CELL - 1, CELL - 1); };
    if (fmt === IDX) { mark(ui.colors[IDX][1], theme.accent, 2); mark(ui.colors[IDX][0], theme.cur, 2); }
    mark(ui.palPick, theme.fx, 1);
  }
  // the colour being edited
  if (!$('p-c')) {
    $('paled').innerHTML = `<div class="help" id="p-what"></div>${colourFields('p', true)}`;
    wireColour('p', (c) => {
      const b = ui.bankView - P.palFirst;
      if (!P.banks[b]) return;
      snapshot(`pal-${ui.bankView}-${ui.palPick}`);
      own(P.banks, b)[ui.palPick] = c >>> 0;
      changed(); renderColours(); requestRender(); renderStripSoon();
    });
  }
  $('p-what').innerHTML = bank ? `Bank ${ui.bankView}, colour <b>${ui.palPick}</b>${ui.palPick === 0 ? ' (always transparent for INDEXED8 pixels)' : ''}` : '';
  $('paled').style.display = bank ? '' : 'none';
  if (bank) fillColour('p', bank[ui.palPick]);
}
function renderUsed() {
  const a = asset(), el = $('used');
  if (!el || !a || a.format === IDX) return;
  const seen = new Set(), pieces = ui.sheet ? a.frames : [a.frames[clamp(frameNo(), 0, a.frames.length - 1)]];
  outer: for (const p of pieces) for (const v of p) { if (!S.isTransparent(a.format, v)) seen.add(v >>> 0); if (seen.size >= 48) break outer; }
  el.innerHTML = [...seen].map((v) => `<button data-v="${v}" title="0x${hex(v, a.format === S.VFMT_RGB565 ? 4 : 8)}" style="background:${cssColour(S.valueToArgb(a.format, v, null))}"></button>`).join('');
}
$('direct').addEventListener('mousedown', (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  e.preventDefault();
  ui.colors[formatOf()][e.button === 2 ? 1 : 0] = +b.dataset.v;
  renderColours();
});
$('direct').addEventListener('contextmenu', (e) => { if (e.target.closest('button[data-v]')) e.preventDefault(); });
function colourFields(p, alpha) {
  return `<div class="coled"><input type="color" id="${p}-c" title="Pick a colour"><input class="hex" id="${p}-hex" maxlength="7" spellcheck="false" title="#rrggbb">
    <label>R</label><input type="number" id="${p}-r" min="0" max="255"><label>G</label><input type="number" id="${p}-g" min="0" max="255">
    <label>B</label><input type="number" id="${p}-b" min="0" max="255">${alpha ? `<label>A</label><input type="number" id="${p}-a" min="0" max="255" title="0 is transparent">` : ''}</div>`;
}
function fillColour(p, c) {
  const set = (id, v) => { if ($(id) && document.activeElement !== $(id)) $(id).value = v; };
  set(`${p}-c`, S.argbToHex(c)); set(`${p}-hex`, S.argbToHex(c));
  set(`${p}-r`, c >>> 16 & 255); set(`${p}-g`, c >>> 8 & 255); set(`${p}-b`, c & 255); set(`${p}-a`, c >>> 24);
}
function wireColour(p, apply) {
  const read = (from) => {
    const alpha = $(`${p}-a`) ? clamp(+$(`${p}-a`).value | 0, 0, 255) : 255;
    if (from === 'c' || from === 'hex') return S.hexToArgb($(`${p}-${from}`).value, alpha);
    const ch = (k) => clamp(+$(`${p}-${k}`).value | 0, 0, 255);
    return ((alpha << 24) | ch('r') << 16 | ch('g') << 8 | ch('b')) >>> 0;
  };
  for (const k of ['c', 'hex', 'r', 'g', 'b', 'a']) {
    const el = $(`${p}-${k}`);
    if (!el) continue;
    el.addEventListener(k === 'hex' ? 'change' : 'input', () => { const c = read(k); if (c !== null) apply(c); });
  }
}
palCanvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const bank = S.bankColours(P, ui.bankView);
  if (!bank) return;
  const r = palCanvas.getBoundingClientRect();
  const i = clamp(Math.floor((e.clientY - r.top) / CELL), 0, 15) * 16 + clamp(Math.floor((e.clientX - r.left) / CELL), 0, 15);
  const k = e.button === 2 ? 1 : 0, fmt = formatOf();
  ui.palPick = i;
  if (fmt === IDX) ui.colors[IDX][k] = i;
  else ui.colors[fmt][k] = i === 0 ? T[fmt] : S.argbToValue(fmt, bank[i], null);
  renderColours();
});
palCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
$('bank-view').addEventListener('change', (e) => { ui.bankView = +e.target.value; renderLists(); renderColours(); });
for (const k of [0, 1]) $('slot' + k).addEventListener('click', () => { ui.slot = k; renderColours(); });
$('swap').addEventListener('click', swapColours);
function swapColours() { const c = ui.colors[formatOf()]; [c[0], c[1]] = [c[1], c[0]]; renderColours(); }

// ---------------------------------------------------------------- centre: tools, frames, entries

function renderTools() {
  $('tools').innerHTML = TOOLS.map(([t, key, icon, name]) => `<button data-t="${t}" class="${t === ui.tool ? 'sel' : ''}" title="${name} (${key})">${icon}<span class="k">${key}</span></button>`).join('')
    + `<span class="sep"></span><label class="inline" title="S: all frames, ${COLS} a row, as a tile sheet; or one frame"><input type="checkbox" id="g-sheet"> sheet</label>`;
  $('t-filled').textContent = ui.filled ? '■ filled' : '▭ outline';
  $('g-pix').checked = ui.grid; $('g-tile').checked = ui.tileGrid; $('g-onion').checked = ui.onion; $('g-sheet').checked = ui.sheet;
}
$('tools').addEventListener('click', (e) => { const b = e.target.closest('button[data-t]'); if (b) setTool(b.dataset.t); });
$('t-filled').addEventListener('click', () => { ui.filled = !ui.filled; renderTools(); });
document.querySelectorAll('button[data-x]').forEach((b) => b.addEventListener('click', () => transform(b.dataset.x)));
$('z-in').addEventListener('click', () => setZoom(ui.zoom + Math.max(1, Math.round(ui.zoom / 4))));
$('z-out').addEventListener('click', () => setZoom(ui.zoom - Math.max(1, Math.round(ui.zoom / 5))));
$('z-fit').addEventListener('click', () => { ui.zoom = 0; renderCanvas(); });
$('g-pix').addEventListener('change', (e) => { ui.grid = e.target.checked; requestRender(); });
$('g-tile').addEventListener('change', (e) => { ui.tileGrid = e.target.checked; requestRender(); });
$('g-onion').addEventListener('change', (e) => { ui.onion = e.target.checked; requestRender(); });
$('tools').addEventListener('change', (e) => { if (e.target.id === 'g-sheet') setSheet(e.target.checked); });
// All frames as a sheet, or one frame.
function setSheet(on) {
  commitFloat(); sel = null;
  ui.sheet = on; ui.zoom = 0;
  renderTools(); renderStrip(); renderUsed(); requestRender(); store();
}

function drawPixels(cv, buf, w, h, fmt, bank) {
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  const c = cv.getContext('2d'), img = c.createImageData(w, h), d = new Uint32Array(img.data.buffer);
  for (let i = 0; i < w * h; i++) d[i] = abgr(S.valueToArgb(fmt, buf[i], bank));
  c.putImageData(img, 0, 0);
}
let stripTimer = 0;
function renderStripSoon() { clearTimeout(stripTimer); stripTimer = setTimeout(renderStrip, 150); }
// Scroll a list so its selected row shows, moving it no further than needed. Only the list
// moves: scrollIntoView would also scroll the strip, which is meant to stay put.
function showRow(list, row) {
  if (!list || !row) return;
  const top = row.offsetTop - list.offsetTop, bottom = top + row.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}
function renderStrip() {
  const el = $('strip'), a = asset();
  const oldList = el.querySelector('.entries'), listTop = oldList ? oldList.scrollTop : 0;
  el.classList.remove('anim');
  if (ui.kind === 'image' && a) {
    const f = clamp(ui.frame, 0, a.frames.length - 1), ts = S.tileSizeOf(a);
    const buttons = `<div class="row"><button data-s="fadd" title="An empty frame after this one">Add frame</button><button data-s="fdup">Duplicate</button><button data-s="fdel">Delete</button>
      <button data-s="fleft" title="Move left (animations follow)">◀ Move</button><button data-s="fright" title="Move right">Move ▶</button>
      <span class="mono">frame ${f} of ${a.frames.length}${ts && f === 0 ? ' · the empty tile, when used as tiles' : ''} · , and . step</span></div>`;
    if (ui.sheet) {
      el.innerHTML = `<div class="anim-ed"><div class="help">${buttons}
        Click a frame in the sheet to make it current; flips, turns and shifts without a selection work on it.
        The sheet shows ${COLS} frames a row, as an exported PNG does${ts ? ', so frame n is tile n' : ''}.</div>
        <canvas id="tile-big" class="px"></canvas></div>`;
      const cv = $('tile-big'), sc = Math.max(1, Math.floor(128 / Math.max(a.w, a.h)));
      drawPixels(cv, a.frames[f], a.w, a.h, a.format, S.bankColours(P, a.bank));
      cv.style.width = a.w * sc + 'px'; cv.style.height = a.h * sc + 'px';
      return;
    }
    el.innerHTML = `${buttons}<div class="thumbs" id="thumbs"></div>`;
    const bank = S.bankColours(P, a.bank), shown = a.frames.slice(0, 512);
    $('thumbs').innerHTML = shown.map((_, i) => `<div class="thumb${i === f ? ' sel' : ''}" data-k="${i}"><canvas class="px"></canvas>${i}</div>`).join('');
    $('thumbs').querySelectorAll('canvas').forEach((cv, i) => drawPixels(cv, a.frames[i], a.w, a.h, a.format, bank));
    return;
  }
  const an = curAnim();
  if (an && a) {
    // An image can hold 65535 frames, too many for a list: past 256 an entry takes the frame as a number.
    const pick = (en) => (a.frames.length > 256 ? `frame <input type="number" data-e="frame" min="0" max="${a.frames.length - 1}" value="${en.frame}">`
      : `<select data-e="frame">${a.frames.map((_, i) => `<option value="${i}"${i === en.frame ? ' selected' : ''}>frame ${i}</option>`).join('')}</select>`);
    el.classList.add('anim');
    el.innerHTML = `<div class="anim-ed"><div class="anim-list">
      <div class="row"><button data-s="eadd" title="An entry after this one, showing the ${an.tile ? 'next frame' : 'same frame'}">Add entry</button><button data-s="edel">Delete</button>
        <button data-s="eup">↑</button><button data-s="edown">↓</button><span class="mono">ticks are 1/60 s</span></div>
      <div class="entries">${an.entries.map((en, k) => `<div class="entry${k === ui.entry ? ' sel' : ''}" data-k="${k}"><span class="n">${k}</span>
        ${pick(en)}<input type="number" data-e="ticks" min="1" max="65535" value="${en.ticks}"> <span class="ms">ticks · ${Math.round(en.ticks * 1000 / 60)} ms</span></div>`).join('')}</div></div>
      <div class="preview"><canvas id="pv" class="px"></canvas><div class="row"><button data-s="play" id="pv-play" title="Space"></button><button data-s="restart">⏮ Start</button></div>
        <div class="mono" id="pv-info"></div></div></div>`;
    const list = el.querySelector('.entries');
    list.scrollTop = listTop;
    showRow(list, list.querySelector('.entry.sel'));
    pv.key = '';
    pvKick();
    return;
  }
  el.innerHTML = '<p class="help">Nothing to show.</p>';
}
$('strip').addEventListener('click', async (e) => {
  const th = e.target.closest('.thumb[data-k]');
  if (th) { commitFloat(); sel = null; ui.frame = +th.dataset.k; renderStrip(); renderProps(); renderUsed(); requestRender(); return; }
  const en = e.target.closest('.entry[data-k]');
  if (en && !e.target.closest('select, input')) { commitFloat(); sel = null; ui.entry = +en.dataset.k; entryFrame(); renderStrip(); requestRender(); return; }
  if (en) ui.entry = +en.dataset.k;
  const b = e.target.closest('button[data-s]');
  if (b) stripAction(b.dataset.s);
});
$('strip').addEventListener('change', (e) => {
  const en = e.target.closest('.entry[data-k]'), an = curAnim();
  if (!en || !an) return;
  const k = +en.dataset.k, f = e.target.dataset.e;
  snapshot();
  if (f === 'frame') an.entries[k].frame = clamp(+e.target.value | 0, 0, P.images[an.image].frames.length - 1);
  else an.entries[k].ticks = clamp(+e.target.value | 0, 1, 65535);
  ui.entry = k; entryFrame();
  changed(); renderStrip(); renderLists(); requestRender();
});
function stripAction(s) {
  commitFloat(); sel = null;
  const a = asset(), an = curAnim(), im = imageNo();
  if (s.startsWith('f')) {
    const i = clamp(ui.frame, 0, a.frames.length - 1), n = a.frames.length;
    if ((s === 'fadd' || s === 'fdup') && n >= S.MAX_FRAMES) return status('An image has 65535 frames at most.', true);
    snapshot();
    if (s === 'fadd' || s === 'fdup') {
      a.frames.splice(i + 1, 0, s === 'fadd' ? new Uint32Array(a.w * a.h).fill(T[a.format]) : a.frames[i].slice());
      S.remapFrames(P, im, S.insertMap(i + 1));
      ui.frame = i + 1;
    } else {
      let order;
      if (s === 'fdel') {
        if (n < 2) { undoStack.pop(); return status('An image keeps at least one frame.', true); }
        order = a.frames.map((_, k) => k).filter((k) => k !== i);
        ui.frame = Math.max(0, i - 1);
      } else {
        const to = s === 'fleft' ? i - 1 : i + 1;
        if (to < 0 || to >= n) { undoStack.pop(); return; }
        order = S.moveOrder(n, i, to);
        ui.frame = to;
      }
      a.frames = S.applyOrder(a.frames, order); S.remapFrames(P, im, order);
    }
    changed(); return renderAll();
  }
  if (!an) return;
  if (s === 'play') { pv.run = !pv.run; if (pv.run) pv.start = performance.now() - pv.tick * 1000 / 60; return pvKick(); }
  if (s === 'restart') { pv.start = performance.now(); pv.tick = 0; return pvKick(); }
  const k = ui.entry;
  if (s === 'eadd') {
    if (an.entries.length >= S.MAX_ENTRIES) return status('An animation has 1024 entries at most.', true);
    const cur = an.entries[k], ticks = cur ? cur.ticks : 8, f = cur ? cur.frame : 0;
    snapshot();
    an.entries.splice(k + 1, 0, { frame: an.tile ? Math.min(f + 1, a.frames.length - 1) : f, ticks });
    ui.entry = k + 1; entryFrame();
  } else if (s === 'edel') {
    if (an.entries.length < 2) return status('An animation keeps at least one entry.', true);
    snapshot(); an.entries.splice(k, 1); ui.entry = Math.max(0, k - 1); entryFrame();
  } else {
    const to = s === 'eup' ? k - 1 : k + 1;
    if (to < 0 || to >= an.entries.length) return;
    snapshot(); an.entries = S.applyOrder(an.entries, S.moveOrder(an.entries.length, k, to)); ui.entry = to; entryFrame();
  }
  changed(); renderAll();
}

// The animation preview: the entry shown is worked out from the time since
// it started, in ticks of 1/60 s, so it plays at the console's real speed.
const pv = { start: performance.now(), run: true, tick: 0, key: '', raf: 0 };
function pvKick() { if (!pv.raf) pv.raf = requestAnimationFrame(pvFrame); }
function pvFrame(now) {
  pv.raf = 0;
  const an = curAnim(), cv = $('pv');
  if (!an || !cv || !asset()) return;
  if (pv.run) pv.tick = Math.floor((now - pv.start) * 60 / 1000);
  const pic = S.animPicture(P, an, pv.tick), { entry, done } = pic, s = pic.asset, shown = pic.frame;
  const key = `${version}:${ui.index}:${shown}`;
  if (key !== pv.key) {
    pv.key = key;
    drawPixels(cv, pic.buf, pic.w, pic.h, s.format, S.bankColours(P, s.bank));
    // At most 88 px high, so the picture, its buttons and the tick line fit the strip unscrolled.
    const fit = Math.min(160 / pic.w, 88 / pic.h), scale = fit >= 1 ? Math.floor(fit) : fit;
    cv.style.width = pic.w * scale + 'px'; cv.style.height = pic.h * scale + 'px';
  }
  $('pv-info').textContent = `tick ${pv.tick} · entry ${entry} · frame ${shown}${done ? ' · stopped' : ''}`;
  $('pv-play').textContent = pv.run ? '❚❚ Pause' : '▶ Play';
  if (pv.run && !done) pvKick();
  else if (done) pv.run = false, $('pv-play').textContent = '▶ Play';
}

// ---------------------------------------------------------------- dialogs

function ask(title, text, { ok = 'OK', check = null } = {}) {
  $('a-title').textContent = title; $('a-text').textContent = text; $('a-ok').textContent = ok;
  $('a-checkrow').style.display = check ? '' : 'none'; $('a-checktext').textContent = check || ''; $('a-check').checked = false;
  return new Promise((resolve) => {
    const d = $('ask');
    d.returnValue = '';
    d.addEventListener('close', () => resolve(d.returnValue === 'ok' ? { checked: $('a-check').checked } : null), { once: true });
    d.showModal(); $('a-ok').focus();
  });
}
$('a-ok').onclick = () => $('ask').close('ok');
$('a-cancel').onclick = () => $('ask').close();

// Import a picture: its frames into this image, or a new one.
// The preview shows the cut: one box per frame, numbered as the frames will be.
let importing = null;
function openImport(pic, name) {
  importing = { pic, name };
  const a = asset(), base = S.fitName(name.replace(/\.[^.]*$/, ''));
  const [gw, gh] = importing.guess = S.guessFrame(pic.width, pic.height);
  $('i-what').textContent = `${name}: ${pic.width} × ${pic.height} pixels${pic.palette ? `, a palette PNG of ${pic.palette.length} colours` : ''}.`;
  const t = [];
  if (a) t.push(['add', `image "${a.name}" (${a.w} × ${a.h}): add frames`], ['replace', `image "${a.name}" (${a.w} × ${a.h}): replace its frames`]);
  t.push(['new', `a new image "${base}"`]);
  $('i-target').innerHTML = t.map(([v, n]) => `<option value="${v}">${esc(n)}</option>`).join('');
  // Into the selected image when the picture fits its frame size or it is tiles; otherwise a new image of the guessed size.
  if (!a || ((a.w !== gw || a.h !== gh) && !S.tileSizeOf(a))) $('i-target').value = 'new';
  $('i-fw').value = gw; $('i-fh').value = gh;
  $('i-empty').checked = false;
  $('i-format').value = a ? a.format : IDX;
  const cv = $('i-prev');
  drawPixels(cv, Uint32Array.from(pic.argb), pic.width, pic.height, S.VFMT_ARGB8888, null);
  const sc = Math.min(8, 680 / pic.width, 260 / pic.height), z = sc >= 1 ? Math.floor(sc) : sc;
  importing.z = z;
  cv.style.width = pic.width * z + 'px'; cv.style.height = pic.height * z + 'px';
  importOptions();
  $('import').showModal();
}
// The frame size and the frames across and down for the current choices.
function importCut() {
  const { pic } = importing, isNew = $('i-target').value === 'new', a = asset();
  const w = isNew ? clamp(+$('i-fw').value | 0, 1, 256) : a.w;
  const h = isNew ? clamp(+$('i-fh').value | 0, 1, 256) : a.h;
  return { w, h, nx: Math.ceil(pic.width / w), ny: Math.ceil(pic.height / h) };
}
// Frame 0 left empty, for the empty tile of a tile map: a choice for a new image or a replace,
// ticked at first when the frames are 8 x 8 or 16 x 16.
function importEmptyGuess() {
  const tg = $('i-target').value, c = importCut(), a = asset();
  $('i-empty').checked = tg !== 'add' && c.w === c.h && (c.w === 8 || c.w === 16) && (tg === 'new' || !!S.tileSizeOf(a));
}
function importOptions() {
  const tg = $('i-target').value, isNew = tg === 'new', a = asset();
  const fmt = isNew ? +$('i-format').value : a.format;
  $('i-fw').disabled = $('i-fh').disabled = $('i-nx').disabled = $('i-ny').disabled = !isNew;
  $('i-format').disabled = !isNew;
  $('i-empty').disabled = tg === 'add';
  importEmptyGuess();
  const bankNo = isNew ? firstBank() : a.bank;
  const room = P.banks.length === 0 || P.palFirst + P.banks.length < 16;
  const was = $('i-colours').value;
  $('i-colours').innerHTML = (P.banks.length ? `<option value="bank">matched to bank ${bankNo}</option>` : '') +
    (isNew && room ? `<option value="new">a new bank of the picture's colours</option>` : '');
  $('i-colours').disabled = fmt !== IDX;
  if ([...$('i-colours').options].some((o) => o.value === was)) $('i-colours').value = was;
  else if (isNew && room && (importing.pic.palette || !P.banks.length)) $('i-colours').value = 'new';
  $('i-note').textContent = fmt === IDX ? '' : `${S.FORMAT_NAMES[fmt]} keeps the colours directly; alpha below 128 is transparent.`;
  importPreview();
}
// The cut drawn over the picture, and in words.
function importPreview() {
  const { pic, z, guess } = importing, c = importCut(), tg = $('i-target').value, a = asset();
  if (tg !== 'new') { $('i-fw').value = c.w; $('i-fh').value = c.h; }
  const nx = c.nx, ny = c.ny, n = nx * ny;
  $('i-nx').value = nx; $('i-ny').value = ny;
  const first = tg === 'add' ? a.frames.length : $('i-empty').checked ? 1 : 0;
  const cv = $('i-grid'), W = Math.round(pic.width * z), H = Math.round(pic.height * z), dpr = window.devicePixelRatio || 1;
  cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const g = cv.getContext('2d'), css = getComputedStyle(document.documentElement);
  g.scale(dpr, dpr);
  g.strokeStyle = css.getPropertyValue('--cur').trim(); g.lineWidth = 1;
  g.beginPath();
  for (let i = 0; i <= nx; i++) { const x = Math.min(i * c.w * z, W - 0.5) + 0.5; g.moveTo(x, 0); g.lineTo(x, H); }
  for (let j = 0; j <= ny; j++) { const y = Math.min(j * c.h * z, H - 0.5) + 0.5; g.moveTo(0, y); g.lineTo(W, y); }
  g.stroke();
  const bw = c.w * z, bh = c.h * z;
  if (n <= 400 && bw >= 24 && bh >= 14) {
    g.font = `${Math.min(12, Math.floor(bh / 2))}px ui-monospace, Menlo, monospace`; g.textBaseline = 'top';
    for (let k = 0; k < n; k++) {
      const x = (k % nx) * bw + 2, y = Math.floor(k / nx) * bh + 2, label = String(k + first);
      g.fillStyle = 'rgba(7,4,15,0.75)'; g.fillRect(x, y, g.measureText(label).width + 4, Math.min(12, Math.floor(bh / 2)) + 2);
      g.fillStyle = css.getPropertyValue('--cur').trim(); g.fillText(label, x + 2, y + 1);
    }
  }
  let line = `Cuts into ${n} frame${n === 1 ? '' : 's'} of ${c.w} × ${c.h}: ${nx} across × ${ny} down, numbered left to right, then top to bottom.`;
  if (pic.width % c.w || pic.height % c.h) line += ' The picture is not a whole number of frames, so the last ones are filled out with transparent pixels.';
  if ($('i-empty').checked && tg !== 'add') line += ' Frame 0 is left empty before them.';
  if ($('i-skip').checked || $('i-dedupe').checked) line += ' Empty or repeated frames are then left out.';
  if (n > S.MAX_FRAMES) line += ` Only the first ${S.MAX_FRAMES} are kept.`;
  $('i-cut').textContent = line;
  const [gw, gh] = guess;
  $('i-warn').textContent = tg !== 'new' && (c.w !== gw || c.h !== gh)
    ? `The image's frames are ${c.w} × ${c.h}, so that is the size the picture is cut into. The picture looks like ${gw} × ${gh} frames: choose "a new image" to keep that size.`
    : '';
}
for (const id of ['i-target', 'i-format']) $(id).addEventListener('change', importOptions);
for (const id of ['i-fw', 'i-fh']) $(id).addEventListener('input', () => { importEmptyGuess(); importPreview(); });
for (const id of ['i-empty', 'i-skip', 'i-dedupe']) $(id).addEventListener('input', importPreview);
// Across and down set the frame size to fit the picture.
$('i-nx').addEventListener('input', () => { const v = +$('i-nx').value | 0; if (v > 0) { $('i-fw').value = clamp(Math.ceil(importing.pic.width / v), 1, 256); importEmptyGuess(); importPreview(); } });
$('i-ny').addEventListener('input', () => { const v = +$('i-ny').value | 0; if (v > 0) { $('i-fh').value = clamp(Math.ceil(importing.pic.height / v), 1, 256); importEmptyGuess(); importPreview(); } });
$('i-cancel').onclick = () => $('import').close();
$('i-ok').onclick = () => {
  const { pic, name } = importing, tg = $('i-target').value, isNew = tg === 'new';
  const a = isNew ? null : asset();
  const o = { index: isNew ? null : imageNo(), replace: tg === 'replace',
    frameWidth: clamp(+$('i-fw').value | 0, 1, 256), frameHeight: clamp(+$('i-fh').value | 0, 1, 256),
    format: isNew ? +$('i-format').value : a.format, colours: $('i-colours').value || 'new', bank: firstBank(),
    dither: $('i-dither').checked, skipEmpty: $('i-skip').checked, dedupe: $('i-dedupe').checked,
    emptyFirst: tg !== 'add' && $('i-empty').checked, name };
  let r;
  try { r = minoarc.change(() => S.importPicture(P, pic, o)); } catch (e) { return status(`Cannot import ${name}: ${e.message}`, true); }
  $('import').close();
  if (ui.kind !== 'anim' || isNew) { ui.kind = 'image'; ui.index = r.index; ui.frame = 0; ui.entry = 0; if (isNew) ui.sheet = sheetFirst(P.images[r.index]); }
  if (r.bank !== null) ui.bankView = r.bank;
  ui.zoom = 0; sel = null;
  fix(); renderAll();
  status(`Imported ${r.added} frame${r.added === 1 ? '' : 's'} from ${name} into "${r.name}".${r.kept ? ` Only the first ${r.kept} were kept.` : ''}`, !!r.kept);
};

// Export: sheets as PNG and the raw bytes the video driver reads.
function openExport() {
  const a = asset();
  $('x-what').textContent = a ? `The image "${a.name}" (${a.w} × ${a.h}, ${a.frames.length} frame${a.frames.length === 1 ? '' : 's'}, ${S.FORMAT_NAMES[a.format]}).` : 'Nothing selected.';
  $('x-sheet').disabled = $('x-raw').disabled = $('x-frame').disabled = !a;
  $('x-pal').disabled = !P.banks.length;
  $('x-sheet-t').textContent = a ? `All ${a.frames.length} frames, ${COLS} a row, frame 0 included${S.tileSizeOf(a) ? ' (the usual tile sheet)' : ''}.` : '';
  $('x-sheet-t').textContent += a && a.format === IDX ? ' A palette PNG of its bank: importing it again keeps its colour numbers.' : '';
  $('x-raw-t').textContent = 'The frames exactly as a PIXL chunk holds them, frame n at n × w × h × bytes per pixel: for TileLayer.tiles_offset or Sprite.image_offset.';
  $('export').showModal();
}
const fileBase = (s) => (s || 'graphics').replace(/[^\w\- ]+/g, '').trim().replace(/ +/g, '_') || 'graphics';
$('x-sheet').onclick = () => { const a = asset(); saveBytes(S.sheetPng(P, a, S.frameSheet(a)), fileBase(a.name) + '.png', 'PNG picture', '.png'); };
$('x-frame').onclick = () => { const a = asset(), f = clamp(frameNo(), 0, a.frames.length - 1); saveBytes(S.sheetPng(P, a, { w: a.w, h: a.h, buf: a.frames[f] }), `${fileBase(a.name)}-${f}.png`, 'PNG picture', '.png'); };
$('x-raw').onclick = () => { const a = asset(); saveBytes(S.imageBytes(a), fileBase(a.name) + '.bin', 'Raw pixels', '.bin'); };
$('x-pal').onclick = () => saveBytes(S.paletteBytes(P), 'palettes.bin', 'Raw palettes', '.bin');
$('x-close').onclick = () => $('export').close();

// ---------------------------------------------------------------- help

const KEYS = [
  ['B E L R O G I M H', 'pencil, eraser, line, rectangle, ellipse, flood fill, eyedropper, select, hot spot'],
  ['F', 'rectangles and ellipses filled or outlined'],
  ['left / right button', 'draw with the primary / secondary colour; the eyedropper sets the one of its button'],
  ['X', 'swap the primary and secondary colours'],
  ['[  ]', 'the previous / next colour of the palette as primary'],
  ['Shift+H  Shift+V', 'flip the selection (or this frame) horizontally / vertically'],
  ['Shift+R', 'turn it a quarter clockwise'],
  ['Shift+arrows', 'shift it one pixel, wrapping round'],
  ['arrows', 'move the selection a pixel; without one, the previous / next frame (up and down a row in a sheet)'],
  [', .', 'the previous / next frame (or animation entry)'],
  ['Ctrl/Cmd+C X V', 'copy, cut, paste: the selection, or this frame; paste works across frames and images, converting colours'],
  ['Ctrl/Cmd+A  Ctrl/Cmd+D', 'select all, deselect'],
  ['Enter  Escape', 'put a moved or pasted selection down; Escape also deselects'],
  ['Delete', 'clear the selection to transparent'],
  ['Ctrl/Cmd+Z', 'undo every kind of change; Ctrl/Cmd+Shift+Z or Ctrl+Y redo'],
  ['+  −  0', 'zoom in, out, to fit; Ctrl/Cmd+wheel zooms at the mouse, middle button drags'],
  ['Shift+G  Shift+T  N', 'pixel grid, tile grid, onion skin'],
  ['S', 'all frames as a sheet, or one frame'],
  ['Space', 'play / pause the animation preview'],
  ['Ctrl/Cmd+S  Shift+S  O', 'save, save as, open'],
  ['F1', 'this help']];
const HELP_TABS = {
  Drawing: () => `
    <p>The centre shows a frame of the selected image, or with <b>sheet</b> (<kbd>S</kbd>) all its frames, ${COLS} a row, as a tile
      sheet. Draw with the left mouse button in the primary colour and the right in the secondary; the eraser draws transparent pixels.
      In a sheet, the frame you click becomes the current one (cyan).</p>
    <p><b>Select</b> (<kbd>M</kbd>) drags out a rectangle. Dragging inside it lifts the pixels and moves them; copy, cut and paste
      work on it, and paste works into another frame or image (colours converted to its format and bank). Transparent pixels of a
      moved or pasted part leave what is under them. Flips, turns and shifts work on the selection, or without one on the current
      frame. The <b>hot spot</b> tool (<kbd>H</kbd>) sets an image's origin, shown as a cyan cross.</p>
    <p><b>Onion skin</b> shows the previous frame faintly under the transparent pixels of this one.</p>
    <h4>Keys</h4><dl>${KEYS.map(([k, d]) => `<dt>${esc(k)}</dt><dd>${esc(d)}</dd>`).join('')}</dl>`,
  'Colours and images': () => `
    <p><b>Pixel formats</b> are the console's: <b>INDEXED8</b> stores a colour number per pixel (0 is always transparent) and
      draws with one of 16 palette banks of 256 ARGB colours; <b>RGB565</b> stores 16-bit colour (5 bits red, 6 green, 5 blue)
      with magenta <code>0xF81F</code> transparent; <b>ARGB8888</b> stores 32-bit colour with alpha, 0 transparent. Changing an
      image's format converts its pixels (to INDEXED8 by the nearest colours of the bank, dithered if you like).</p>
    <p><b>Palette banks</b>: the file holds banks from a first number on (usually 0). Click a colour in the palette to draw with it,
      edit it below the palette (hex, RGB and alpha). An INDEXED8 image draws with its own bank (its properties);
      giving it another bank recolours it without changing its pixels.</p>
    <p><b>Images</b> are 1-256 pixels each way, with up to 65535 frames of that size; the strip below the canvas adds, copies,
      deletes and moves frames, and animations keep showing the same pictures. Whether an image is a <b>sprite</b> or <b>tiles</b>
      is the game's choice when it loads it: an 8 × 8 or 16 × 16 image can be used as tiles, frame n being tile n and frame 0 the
      empty tile a tile map shows as nothing (▦ in the list marks such an image of several frames). Changing the tile size joins frames four by four, or cuts each into four.
      <b>Deduplicate</b> leaves out frames equal to an earlier one (numbers after them change).</p>
    <p><b>Animations</b> show an image's frames in entries, each for a number of ticks (1/60 s), looping, ping-pong, or stopping
      on the last; the preview plays them at that speed. An animation that <b>animates a tile</b> is a tile animation, as water or
      a torch: wherever a tile map places that tile, the game shows each entry's frame in turn. Add animation with a sheet shown
      makes one of the current frame.</p>
    <p><b>Import PNG</b> cuts a picture into frames, left to right, then top to bottom; the preview draws the cut and numbers each piece.
      A strip of square frames is cut into squares; for frames of another size, set the frame size, or the frames across and down.
      Adding to an image cuts at its own frame size. For tiles, frame 0 can be left empty, and empty or repeated frames left out.
      For INDEXED8 the colours are matched to a bank, or a new bank is made of the picture's own colours. A palette PNG of
      the bank keeps its colour numbers exactly. <b>Export</b> writes sheets as PNG and the raw bytes a game copies to video memory.</p>`,
  Files: () => `
    <p>Graphics files are <b>.rgfx</b> files, the Minoarc graphics format (docs/graphics-format.md in the minoarc repository): the
      palettes, images (sprites or tiles) and animations stored exactly as the video driver reads them, in the Minoarc chunk container.
      Files of version 1, with separate tile sets and sprites, open as images and are saved as version 2.
      The editor keeps its own settings (tool, zoom, colours, what is selected) in a private chunk, <code>xSTD</code>, that other
      programs skip.</p>
    <p><b>Save</b> writes back to the file you opened where the browser allows it (Chrome, Edge); elsewhere it downloads the file.
      <b>Open…</b> takes a .rgfx file or a PNG (imported). Nothing is uploaded: everything stays on this computer.</p>
    <p><b>Projects:</b> graphics files are kept in this browser, in a project shared with the tracker and the studio, so a reload
      loses nothing. The dropdown beside <b>Graphics</b> switches to another graphics file of the project or makes a new one, and
      <b>Delete</b> removes the open one. <b>New</b> and <b>Open…</b> add a graphics file to the project and keep the one open
      before. Rename, delete, export and import whole projects in the studio, <a href="https://minoarc.com/studio/" target="_blank" rel="noopener">minoarc.com/studio</a>.</p>
    <p>The command-line converters <code>png2rgfx.js</code> and <code>rgfx2png.js</code> (in the sprites repository) do the same
      conversions as Import and Export.</p>`,
  Scripting: () => `
    <p>Everything the editor does is also a function of <code>document.minoarc.sprites</code>, for scripts in the browser's console and for
      AI agents: <code>await document.minoarc.sprites.addImage({ width: 32, height: 32 })</code>. Each takes one object and returns plain JSON;
      bad input is refused with an error that names the field. A call that changes the graphics file is one undo step, so Undo takes it back.
      Numbers count from 0, sizes are pixels, times are ticks of 1/60 s; INDEXED8 pixels are colour numbers, the other formats
      <code>"#rrggbb"</code>, <code>"#rrggbbaa"</code> or <code>"transparent"</code>. docs/api.md in the sprites repository describes every field.</p>
    <p><b>Seeing the pictures:</b> <code>renderPng</code> returns a picture as data. An agent that sees the page only in screenshots
      calls <code>showPreview</code> instead, which shows a frame, a sheet or a playing animation in a window you can drag or close.</p>
    <p><b>MCP:</b> the sprites repository also has a local MCP server, <code>mcp/server.mjs</code>, with the same tools for Claude Code
      and other MCP clients, working on .rgfx files on disk (README, "Use with Claude Code").</p>
    <p><b>WebMCP:</b> ${minoarc.webmcp && minoarc.webmcp.form ? `${minoarc.webmcp.tools} tools are registered (${minoarc.webmcp.form}), so an AI agent in this browser can use them.`
      : 'this browser has no WebMCP, so the tools are not offered to agents. WebMCP is in an origin trial in Chrome 149 and Edge 150; locally, enable <code>chrome://flags/#enable-webmcp-testing</code>.'}</p>
    <h4>The ${minoarc.tools.length} tools</h4><dl>${minoarc.tools.map((t) => `<dt>${esc(t.name)}</dt><dd>${esc(t.title)}${t.readOnly ? ' (reads only)' : ''}</dd>`).join('')}</dl>`,
};
let helpTab = 'Drawing';
function renderHelp() {
  $('h-tabs').innerHTML = Object.keys(HELP_TABS).map((t) => `<button type="button" data-t="${t}" class="${t === helpTab ? 'sel' : ''}">${t}</button>`).join('');
  $('h-body').innerHTML = HELP_TABS[helpTab]();
}
function openHelp(tab) { if (tab) helpTab = tab; renderHelp(); $('help').showModal(); }
$('helpbtn').onclick = () => openHelp();
$('h-close').onclick = $('h-x').onclick = () => $('help').close();
$('h-tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) { helpTab = b.dataset.t; renderHelp(); } };

// ---------------------------------------------------------------- files

function editorState() {
  return { v: 2, kind: ui.kind, index: ui.index, frame: ui.frame, entry: ui.entry, sheet: ui.sheet, bankView: ui.bankView, palPick: ui.palPick,
    zoom: ui.zoom, grid: ui.grid, tileGrid: ui.tileGrid, onion: ui.onion, tool: ui.tool, filled: ui.filled, colors: ui.colors };
}
// The editor's state as saved; version 1 (tile sets and sprites) keeps only what still means the same.
function applyEditor(st) {
  if (!st || (st.v !== 1 && st.v !== 2)) return;
  const old = st.v === 1;
  for (const k of old ? ['bankView', 'palPick', 'zoom'] : ['index', 'frame', 'entry', 'bankView', 'palPick', 'zoom']) if (Number.isInteger(st[k]) && st[k] >= 0) ui[k] = st[k];
  for (const k of ['grid', 'tileGrid', 'onion', 'filled', ...(old ? [] : ['sheet'])]) if (typeof st[k] === 'boolean') ui[k] = st[k];
  if (old) { ui.kind = 'image'; ui.index = 0; ui.frame = 0; ui.entry = 0; }
  else if (['image', 'anim'].includes(st.kind)) ui.kind = st.kind;
  if (TOOLS.some((t) => t[0] === st.tool)) ui.tool = st.tool;
  if (Array.isArray(st.colors) && st.colors.length === 3 && st.colors.every((c) => Array.isArray(c) && c.length === 2 && c.every(Number.isInteger)))
    ui.colors = st.colors.map((c) => c.map((v) => v >>> 0));
  ui.zoom = clamp(ui.zoom, 0, MAX_ZOOM);
}
function setGraphics(p, name, handle) {
  P = p; fileName = name; fileHandle = handle || null;
  undoStack = []; redoStack = []; fresh = new WeakSet(); sel = null; lastKey = null;
  ui.zoom = 0; ui.kind = 'image'; ui.index = 0; ui.frame = 0; ui.entry = 0; ui.sheet = false;
  applyEditor(p.editor);
  fix();
  if (!(p.editor && p.editor.v === 2)) ui.sheet = ui.kind === 'image' && sheetFirst(asset());
  dirty = false; version++;
  renderAll();
  if (!loadingFile) store();
}
async function openBuffer(bytes, name, handle) {
  if (S.isPng(bytes)) {
    let pic;
    try { pic = S.decodePng(bytes); } catch (e) { return status(`Cannot read ${name}: ${e.message}`, true); }
    return openImport(pic, name);
  }
  let p;
  try { p = S.readRgfx(bytes); } catch (e) {
    return status(e.code === 'unsupported' ? `${name} is in a version this editor cannot read: ${e.message}.`
      : e.code === 'type' ? `${name} is not a Minoarc graphics file (.rgfx) or a PNG.` : `${name} is damaged: ${e.message}.`, true);
  }
  if (!project && dirty && !(await ask('Open another graphics file?', 'The changes to this one since it was last saved will be lost.', { ok: 'Open' }))) return;
  newFile();
  setGraphics(p, name, handle);
  status(`Opened ${name}${project ? ` into ${project.name}` : ''}: ${p.images.length} image${p.images.length === 1 ? '' : 's'}, ${p.anims.length} animation${p.anims.length === 1 ? '' : 's'}.`);
}
async function openFile() {
  if (window.showOpenFilePicker) {
    try {
      const [h] = await showOpenFilePicker({ types: [{ description: 'Minoarc graphics or PNG picture', accept: { 'application/octet-stream': ['.rgfx'], 'image/png': ['.png'] } }] });
      const f = await h.getFile();
      return openBuffer(new Uint8Array(await f.arrayBuffer()), f.name, /\.rgfx$/i.test(f.name) ? h : null);
    } catch (e) { if (e.name === 'AbortError') return; }
  }
  $('file').click();
}
async function saveBytes(bytes, name, description, ext) {
  try {
    if (window.showSaveFilePicker) {
      const h = await showSaveFilePicker({ suggestedName: name, types: [{ description, accept: { 'application/octet-stream': [ext] } }] });
      const w = await h.createWritable(); await w.write(bytes); await w.close();
      status(`Saved ${h.name} (${bytes.length} bytes).`);
      return h;
    }
    download(bytes, name);
    status(`Downloaded ${name} (${bytes.length} bytes).`);
    return null;
  } catch (e) { if (e.name !== 'AbortError') status('Cannot save: ' + e.message, true); return undefined; }
}
function download(bytes, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([bytes])), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
async function save(as) {
  commitFloat();
  P.editor = editorState();
  let bytes;
  try { bytes = S.writeRgfx(P); } catch (e) { return status('Cannot write the file: ' + e.message, true); }
  const name = fileBase(P.name) + '.rgfx';
  try {
    if (!as && fileHandle && fileHandle.createWritable) {
      const w = await fileHandle.createWritable(); await w.write(bytes); await w.close();
      status(`Saved ${fileHandle.name} (${bytes.length} bytes).`);
    } else {
      const h = await saveBytes(bytes, as || !fileName ? name : fileName, 'Minoarc graphics', '.rgfx');
      if (h === undefined) return;
      if (h) { fileHandle = h; fileName = h.name; } else fileName = as ? name : fileName;
    }
    dirty = false; store();
  } catch (e) { if (e.name !== 'AbortError') status('Cannot save: ' + e.message, true); }
}

// ---------------------------------------------------------------- projects
// The graphics file is kept in the browser as a file of the open project
// (kind "graphics"): its .rgfx bytes as Save would write them now, with the
// editor's state as the record's view. A change is kept 0.4 s after the last
// one, and at once when the page goes away or out of sight.
function setAddress() {
  if (!project || !file) return;
  const q = new URLSearchParams(location.search);
  q.set('project', project.id); q.set('graphics', file.id);
  const url = '?' + q.toString() + location.hash;
  if (url !== location.search + location.hash) history.replaceState(null, '', url);
}
// The open graphics file as a record of the store, made now.
function graphicsRecord() {
  const st = editorState();
  return { id: file.id, project: project.id, kind: 'graphics', name: P.name || 'Untitled graphics', fileName: fileName || 'graphics.rgfx',
    bytes: S.writeRgfx({ ...P, editor: st }), dirty, view: st, handle: fileHandle || null, created: file.created };
}
// The pictures alone, without the editor's state: what a change in another tab is compared on.
const content = (p) => S.writeRgfx({ ...p, editor: {} });
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
let storeTimer = 0, keepFailed = false;
function store() { if (!project || !file) return; clearTimeout(storeTimer); storeTimer = setTimeout(storeNow, 400); }
// Keeps the open graphics file now, or rec, a record of one being left.
async function storeNow(rec) {
  if (!rec) { clearTimeout(storeTimer); storeTimer = 0; }
  if (!project || (!rec && (!file || elsewhere))) return;
  try {
    const kept = await M.putFile(rec || graphicsRecord());
    if (file && kept.id === file.id) setAddress();
    keepFailed = false;
    renderFileList();
  } catch (e) {
    if (!keepFailed) status(`Cannot keep the graphics file in this browser: ${e.message}. Save it to disk.`, true);
    keepFailed = true;
  }
}
// Before another graphics file takes the editor: the open one kept, and a new file of the project for the next.
function newFile() {
  if (!project) return;
  if (file && !elsewhere) storeNow(graphicsRecord());
  clearTimeout(storeTimer); storeTimer = 0;
  file = { id: M.newId(), created: Date.now() }; elsewhere = false;
}
// A graphics file of the project into the editor, as it was left; a fresh undo history.
async function loadFile(id) {
  const rec = await M.getFile(id);
  if (!rec || rec.project !== project.id || rec.kind !== 'graphics') throw new Error(`There is no graphics file ${id} in ${project.name}.`);
  let p;
  try { p = S.readRgfx(rec.bytes); } catch (e) { throw new Error(`${rec.name} cannot be read: ${e.message}.`); }
  if (file && storeTimer && file.id !== rec.id) await storeNow();
  loadingFile = true;
  try {
    file = { id: rec.id, created: rec.created }; elsewhere = false;
    setGraphics(p, rec.fileName || 'graphics.rgfx', rec.handle);
    applyEditor(rec.view);
    dirty = !!rec.dirty;
    renderAll();
  } finally { loadingFile = false; }
  setAddress();
  renderFileList();
  return rec;
}
async function renderFileList() {
  showProject();
  if (!project) return;
  const files = (await M.listFiles(project.id, 'graphics')).sort((a, b) => a.created - b.created);
  const opt = (value, text) => Object.assign(document.createElement('option'), { value, textContent: text });
  const list = files.map((f) => opt(f.id, (f.name || 'Untitled graphics') + (f.dirty ? ' •' : '')));
  if (file && !files.some((f) => f.id === file.id)) list.push(opt(file.id, (P.name || 'Untitled graphics') + (dirty ? ' •' : '')));   // not kept yet
  $('gfxsel').replaceChildren(...list, opt('new', '+ New graphics file'));
  if (file) $('gfxsel').value = file.id;
  $('gfxsel').title = `The graphics files in ${project.name} (• changed since saved to disk): pick one to work on it, or make a new one`;
}
function showProject() {
  $('projname').innerHTML = project ? `Project <b>${esc(project.name)}</b>` : '';
  document.title = `${P.name || fileName}${project ? ' · ' + project.name : ''} · Minoarc sprites`;
}
// The project to work in: one of those already in this browser, newest first,
// or a new one by name. The dialog closes only on a choice.
async function askProject(unknown) {
  const projects = await M.listProjects();
  const counts = await Promise.all(projects.map((p) => M.countFiles(p.id)));
  const missing = unknown ? `There is no project ${unknown} in this browser. ` : '';
  const many = projects.length > 0;
  $('np-title').textContent = many ? 'Projects' : 'New project';
  $('np-what').textContent = missing + (many
    ? 'Pick a project kept in this browser to work on its graphics files.'
    : 'A project keeps your graphics files in this browser, so they are still here when you come back. Give it a name.');
  $('np-newhead').hidden = $('np-list').hidden = !many;
  const when = (t) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  const graphics = (n) => `${n || 0} graphics file${n === 1 ? '' : 's'}`;
  return new Promise((resolve) => {
    const d = $('newproj');
    let chosen = null;
    $('np-list').replaceChildren(...projects.map((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `<span>${esc(p.name)}</span><span class="meta">${graphics(counts[i].graphics)} · ${when(p.updated)}</span>`;
      b.title = `Open ${p.name}`;
      b.onclick = () => { chosen = p; d.close(); };
      return b;
    }));
    d.oncancel = (e) => e.preventDefault();
    d.onclose = () => { if (chosen) resolve(chosen); else d.showModal(); };   // a browser may close it on Escape all the same
    $('np-form').onsubmit = async (e) => {
      e.preventDefault();
      try { chosen = await M.newProject($('np-name').value.trim() || 'My project'); d.close(); }
      catch (err) { $('np-what').textContent = `Cannot make the project: ${err.message}`; }
    };
    $('np-name').value = '';
    d.showModal();
    (many ? $('np-list').firstElementChild : $('np-name')).focus();
  });
}
async function startProjects() {
  try {
    await M.open(() => status('A newer Minoarc page changed the project store: reload this page.', true));
    M.persist();
    const q = new URLSearchParams(location.search), want = q.get('project');
    let p = want ? await M.getProject(want) : null;
    if (!p) p = await askProject(want);
    project = { id: p.id, name: p.name };
    showProject();
    const files = await M.listFiles(project.id, 'graphics'), id = q.get('graphics');
    let rec = (id && files.find((f) => f.id === id)) || files[0];
    const asked = !id || (!!rec && rec.id === id);
    if (rec) {
      try {
        await loadFile(rec.id);
        status(asked ? `Opened ${rec.name} in ${project.name}. F1 for help.` : `There is no graphics file ${id} in ${project.name}; opened its newest, ${rec.name}.`, !asked);
      } catch (e) { status(e.message, true); rec = null; }
    }
    if (!rec) {
      file = { id: M.newId(), created: Date.now() };
      await storeNow();
      status(asked ? `A new graphics file in ${project.name}: draw on the sprite image, or pick the tiles image on the left. F1 for help.`
        : `There is no graphics file ${id} in ${project.name}; started a new one.`, !asked);
    }
    M.listen(fromOtherTab);
  } catch (e) {
    project = null; file = null; showProject();
    status(`Graphics files cannot be kept in this browser (${e.message}): save them to disk.`, true);
  }
}
async function fromOtherTab(m) {
  if (!project || m.project !== project.id) return;
  if (m.type === 'project-deleted') {
    status(`${project.name} was deleted in another tab. Save this graphics file to disk to keep it.`, true);
    clearTimeout(storeTimer); storeTimer = 0;
    project = null; file = null;
    showProject();
    $('gfxsel').replaceChildren();
    return;
  }
  if (m.type === 'project-changed') { const p = await M.getProject(project.id); if (p) project.name = p.name; }
  if (file && m.file === file.id) {
    if (m.type === 'file-deleted') status('This graphics file was deleted in another tab. Save it to disk to keep it, or it is kept again at your next change.', true);
    else if (m.type === 'file-changed' && !elsewhere) {   // only the editor's state changed there: nothing to warn of
      const rec = await M.getFile(file.id);
      let theirs = null;
      try { theirs = rec && content(S.readRgfx(rec.bytes)); } catch { theirs = null; }
      if (theirs && !sameBytes(theirs, content(P))) { elsewhere = true; clearTimeout(storeTimer); storeTimer = 0; $('elsewhere').showModal(); }
    }
  }
  renderFileList();
}
$('ew-load').onclick = async () => { $('elsewhere').close(); elsewhere = false; try { await loadFile(file.id); status('Loaded the version from the other tab.'); } catch (e) { status(e.message, true); } };
$('ew-keep').onclick = () => { $('elsewhere').close(); elsewhere = false; storeNow(); status('Kept this version.'); };
$('elsewhere').oncancel = (e) => e.preventDefault();
$('gfxsel').onchange = async (e) => {
  const v = e.target.value;
  e.target.blur();
  if (v === 'new') { await $('new').onclick(); renderFileList(); }
  else if (!file || v !== file.id) try { const r = await loadFile(v); status(`Opened ${r.name}.`); } catch (err) { status(err.message, true); renderFileList(); }
  scroller.focus({ preventScroll: true });
};
$('gfxdel').onclick = () => {
  if (!project || !file) return;
  $('gd-what').textContent = `${P.name || 'This graphics file'} is removed from ${project.name} in this browser. ${dirty ? 'It has changes not saved to disk. ' : ''}This cannot be undone.`;
  $('gfxdelete').showModal();
};
$('gd-cancel').onclick = () => $('gfxdelete').close();
$('gd-ok').onclick = async () => {
  $('gfxdelete').close();
  const gone = file, name = P.name || 'The graphics file';
  clearTimeout(storeTimer); storeTimer = 0;
  file = null;
  try {
    await M.deleteFile(gone.id);
    const files = await M.listFiles(project.id, 'graphics');
    if (files.length) await loadFile(files[0].id);
    else { newFile(); setGraphics(S.newGraphics(), 'graphics.rgfx'); }
    status(`Deleted ${name}.`);
  } catch (e) { status(e.message, true); }
};
$('gfxdelete').addEventListener('close', () => scroller.focus({ preventScroll: true }));

// ---------------------------------------------------------------- wiring

function renderAll() {
  fix();
  renderMeta(); renderLists(); renderProps(); renderTools(); renderColours(); renderStrip();
  $('undo').disabled = !undoStack.length; $('redo').disabled = !redoStack.length;
  requestRender();
}

$('new').onclick = async () => {
  if (!project && dirty && !(await ask('Start a new graphics file?', 'The changes to this one since it was last saved will be lost.', { ok: 'New graphics file' }))) return;
  newFile();
  setGraphics(S.newGraphics(), 'graphics.rgfx');
  status(`A new graphics file${project ? ` in ${project.name}` : ''}: a 16 × 16 image and an image of 8 × 8 tiles, INDEXED8, with the default palette in bank 0.`);
};
$('open').onclick = openFile;
$('file').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openBuffer(new Uint8Array(await f.arrayBuffer()), f.name); };
$('save').onclick = () => save(false);
$('saveas').onclick = () => save(true);
$('importbtn').onclick = () => $('pngfile').click();
$('pngfile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openBuffer(new Uint8Array(await f.arrayBuffer()), f.name); };
$('exportbtn').onclick = openExport;
$('undo').onclick = undo;
$('redo').onclick = redo;
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f) openBuffer(new Uint8Array(await f.arrayBuffer()), f.name);
});
// The editor's state and anything not yet kept, kept when the page goes away or out of sight;
// without a project, a warning for changes not saved to disk.
window.addEventListener('pagehide', () => storeNow());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') storeNow(); });
window.addEventListener('beforeunload', (e) => { if (!project && dirty) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('resize', requestRender);
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { theme = null; renderAll(); });

function step(d) {
  commitFloat(); sel = null;
  const a = asset(), an = curAnim();
  if (an) { ui.entry = clamp(ui.entry + d, 0, an.entries.length - 1); entryFrame(); }
  else if (a) ui.frame = clamp(ui.frame + d, 0, a.frames.length - 1);
  renderStrip(); renderProps(); renderUsed(); requestRender();
}
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;          // the dialog has the keys
  const t = e.target, mod = e.ctrlKey || e.metaKey;
  if (e.key === 'F1') { e.preventDefault(); return openHelp(); }
  if (mod && e.code === 'KeyS') { e.preventDefault(); return save(e.shiftKey); }
  if (mod && e.code === 'KeyO') { e.preventDefault(); return openFile(); }
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) {
    if (e.key === 'Escape' || (e.key === 'Enter' && t.tagName !== 'TEXTAREA')) t.blur();
    return;
  }
  if (mod) {
    const k = e.code;
    if (k === 'KeyZ') { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
    if (k === 'KeyY') { e.preventDefault(); return redo(); }
    if (k === 'KeyC') { e.preventDefault(); return copy(false); }
    if (k === 'KeyX') { e.preventDefault(); return copy(true); }
    if (k === 'KeyV') { e.preventDefault(); return paste(); }
    if (k === 'KeyA') { e.preventDefault(); const sf = surface(); if (sf) { commitFloat(); sel = { x: 0, y: 0, w: sf.w, h: sf.h, float: null }; setTool('select'); requestRender(); } return; }
    if (k === 'KeyD') { e.preventDefault(); return deselect(); }
    return;
  }
  const arrows = { ArrowLeft: [-1, 0, 'left'], ArrowRight: [1, 0, 'right'], ArrowUp: [0, -1, 'up'], ArrowDown: [0, 1, 'down'] };
  if (e.key in arrows) {
    e.preventDefault();
    const [dx, dy, op] = arrows[e.key];
    if (e.shiftKey) return transform(op);
    if (sel) { if (!sel.float) lift(); sel.x += dx; sel.y += dy; changed(); return requestRender(); }
    return step(dx || dy * (ui.sheet ? COLS : 1));
  }
  if (e.shiftKey) {
    if (e.code === 'KeyH') return transform('flipH');
    if (e.code === 'KeyV') return transform('flipV');
    if (e.code === 'KeyR') return transform('rotate');
    if (e.code === 'KeyG') { ui.grid = !ui.grid; renderTools(); return requestRender(); }
    if (e.code === 'KeyT') { ui.tileGrid = !ui.tileGrid; renderTools(); return requestRender(); }
  }
  const tool = TOOLS.find((x) => x[1] === e.key.toUpperCase() && !e.shiftKey);
  if (tool) { e.preventDefault(); return setTool(tool[0]); }
  switch (e.key) {
    case 'f': case 'F': ui.filled = !ui.filled; return renderTools();
    case 'x': case 'X': return swapColours();
    case 'n': case 'N': ui.onion = !ui.onion; renderTools(); return requestRender();
    case 's': case 'S': return setSheet(!ui.sheet);
    case '+': case '=': return setZoom(ui.zoom + Math.max(1, Math.round(ui.zoom / 4)));
    case '-': case '_': return setZoom(ui.zoom - Math.max(1, Math.round(ui.zoom / 5)));
    case '0': ui.zoom = 0; return requestRender();
    case ',': return step(-1);
    case '.': return step(1);
    case '[': case ']': {
      const fmt = formatOf();
      if (fmt !== IDX) return;
      ui.colors[IDX][0] = ui.palPick = clamp(ui.colors[IDX][0] + (e.key === '[' ? -1 : 1), 0, 255);
      return renderColours();
    }
    case 'Enter': e.preventDefault(); commitFloat(); return requestRender();
    case 'Escape': return deselect();
    case 'Delete': case 'Backspace': e.preventDefault(); return clearSelection();
    case ' ':
      e.preventDefault();
      if (curAnim()) stripAction('play');
      return;
    default: break;
  }
});
// a clicked button gives the keys back to the canvas
document.addEventListener('click', (e) => {
  const b = e.target.closest('button, input[type=checkbox]');
  if (b && !b.closest('dialog')) setTimeout(() => { b.blur(); scroller.focus({ preventScroll: true }); }, 0);
});

// For scripted checks and the console: the graphics file and the editor's state.
window.sprites = { get graphics() { return P; }, get geo() { return geo; }, ui, select, setTool, renderAll, transform, undo, redo, openImport, openHelp };

// ---------------------------------------------------------------- the API and WebMCP

// document.minoarc.sprites: the editor's tools (src/api.js) on this editor. Each change
// is an undo step of the editor's own, saved in the browser and drawn at once.
const KIND_API = { image: 'image', anim: 'animation' }, KIND_UI = { image: 'image', animation: 'anim' };
let redoKept = [], replacedFrom = null;
const pageHost = {
  graphics: () => P,
  // newGraphics and openRgfx: in a project, a new graphics file of it; the one open before is kept first.
  replace(p) {
    if (project) { replacedFrom = { file, fileName, fileHandle }; newFile(); fileName = 'graphics.rgfx'; fileHandle = null; }
    P = p; applyEditor(p.editor); ui.zoom = 0;
  },
  selection: () => ({ kind: KIND_API[ui.kind], index: ui.index, frame: ui.frame, entry: ui.entry, bank: ui.bankView }),
  select(s) {
    const kind = s.kind ? KIND_UI[s.kind] : ui.kind, index = s.index ?? (kind !== ui.kind ? 0 : ui.index), moved = kind !== ui.kind || index !== ui.index;
    if (moved) {
      commitFloat(); sel = null;
      Object.assign(ui, { kind, index, frame: 0, entry: 0, zoom: 0, sheet: kind === 'anim' ? !!(P.anims[index] && P.anims[index].tile) : sheetFirst(P.images[index]) });
    }
    for (const k of ['frame', 'entry']) if (s[k] !== undefined) ui[k] = s[k];
    fix();
    if (moved || s.entry !== undefined) entryFrame();
    if (s.bank !== undefined) ui.bankView = s.bank;
    else if (moved && asset() && asset().format === IDX) ui.bankView = asset().bank;
    if (moved && kind === 'anim') { pv.start = performance.now(); pv.run = true; }
    fix(); renderAll();
  },
  snapshot() { commitFloat(); sel = null; redoKept = redoStack; snapshot(); },
  rollback() {
    if (replacedFrom) { ({ file, fileName, fileHandle } = replacedFrom); replacedFrom = null; }
    const u = undoStack.pop();
    P = u.p; Object.assign(ui, u.at); redoStack = redoKept; fresh = new WeakSet();
    fix(); renderAll();
  },
  changed() {
    if (replacedFrom) { replacedFrom = null; undoStack = []; redoStack = []; fresh = new WeakSet(); }   // another file: a fresh history
    fix(); changed(); renderAll();
  },
  undo() { const had = undoStack.length > 0; undo(); return had; },
  redo() { const had = redoStack.length > 0; redo(); return had; },
  editorState,
};
// The tools that work on the editor itself rather than the graphics file.
const PAGE_RUNS = {
  setTool({ tool, filled }) {
    setTool(tool);
    if (filled !== undefined) ui.filled = filled;
    renderTools(); store();
    return { tool: ui.tool, filled: ui.filled };
  },
  setDrawColours({ primary, secondary }) {
    const fmt = formatOf(), a = asset(), bank = a ? S.bankColours(P, a.bank) : null, c = ui.colors[fmt];
    const v = [primary, secondary].map((x, i) => (x === undefined ? c[i] : S.pixelValue(fmt, bank, x, i ? 'secondary' : 'primary')));
    c[0] = v[0]; c[1] = v[1];
    renderColours(); store();
    return { format: S.FORMAT_NAMES[fmt], primary: S.pixelJson(fmt, c[0]), secondary: S.pixelJson(fmt, c[1]) };
  },
  setView({ zoom, sheet, grid, tileGrid, onion }) {
    if (sheet !== undefined && sheet !== ui.sheet) { commitFloat(); sel = null; ui.sheet = sheet; ui.zoom = 0; renderStrip(); renderColours(); }
    if (grid !== undefined) ui.grid = grid;
    if (tileGrid !== undefined) ui.tileGrid = tileGrid;
    if (onion !== undefined) ui.onion = onion;
    renderTools();
    if (zoom === 0) { ui.zoom = 0; renderCanvas(); } else if (zoom !== undefined) setZoom(zoom); else renderCanvas();
    store();
    return { zoom: ui.zoom, sheet: ui.sheet, grid: ui.grid, tileGrid: ui.tileGrid, onion: ui.onion };
  },
  showPreview(input) { return showPreview(input); },
  captureView() {
    renderCanvas();
    return { dataUrl: view.toDataURL('image/png'), width: view.width, height: view.height };
  },
  async listFiles() {
    const files = project ? (await M.listFiles(project.id, 'graphics')).sort((a, b) => a.created - b.created) : [];
    return { project: project && { id: project.id, name: project.name },
      files: files.map((f) => ({ id: f.id, name: f.name, fileName: f.fileName, dirty: !!f.dirty, updated: new Date(f.updated).toISOString(), open: !!file && f.id === file.id })) };
  },
  async switchFile({ id }) {
    if (!project) throw new Error('No project is open.');
    const r = await loadFile(id);
    return { id: r.id, name: r.name };
  },
};
// ---------------------------------------------------------------- the preview window (showPreview)
// A picture in a window over the editor, for agents that see the page only in screenshots. It is
// drawn by renderPng, so it shows exactly what renderPng returns, and follows the graphics file as it changes.
const apv = { spec: null, key: '', start: 0, busy: false, frame: 0 };
function apvWhat(s) {
  const n = (list, i) => (list[i] && list[i].name ? ` ${list[i].name}` : '');
  if (s.animation !== undefined) return `animation ${s.animation}${n(P.anims, s.animation)}`;
  return `image ${s.image}${n(P.images, s.image)}${s.frame !== undefined ? `, frame ${s.frame}` : ', all frames'}`;
}
async function apvDraw(input) {
  const r = await minoarc.renderPng({ ...input, scale: 1 }), png = S.decodePng(S.base64ToBytes(r.dataUrl));
  const cv = $('apv-cv'), s = apv.spec, scale = s.scale || Math.max(1, Math.min(32, Math.floor(Math.min(480 / png.width, 360 / png.height))));
  if (cv.width !== png.width) cv.width = png.width;
  if (cv.height !== png.height) cv.height = png.height;
  const c = cv.getContext('2d'), img = c.createImageData(png.width, png.height), d = new Uint32Array(img.data.buffer);
  for (let i = 0; i < d.length; i++) d[i] = abgr(png.argb[i]);
  c.putImageData(img, 0, 0);
  cv.style.width = png.width * scale + 'px'; cv.style.height = png.height * scale + 'px';
  return { r, w: png.width, h: png.height, scale };
}
async function showPreview(input) {
  const { scale, close, ...pic } = input;
  if (close) { apv.spec = null; $('apv').hidden = true; return { open: false }; }
  const prev = apv.spec;
  apv.spec = { pic, scale, what: apvWhat(pic) };
  let d;
  try { d = await apvDraw(pic); } catch (e) { apv.spec = prev; throw e; }
  apv.key = `${version}:${d.r.frame ?? ''}`; apv.start = performance.now();
  $('apv-title').textContent = `Preview: ${apv.spec.what}`;
  $('apv').hidden = false;
  apvInfo({ ...d.r, tick: 0 });
  requestAnimationFrame(apvTick);
  return { open: true, shows: apv.spec.what, width: d.w * d.scale, height: d.h * d.scale, scale: d.scale };
}
function apvInfo(r) {
  const s = apv.spec, cv = $('apv-cv');
  $('apv-info').textContent = s.pic.animation !== undefined ? `tick ${r.tick} · entry ${r.entry} · frame ${r.frame}`
    : `${cv.width} × ${cv.height} px · ×${parseInt(cv.style.width, 10) / cv.width}`;
}
// Redraws when the graphics file changes, and plays an animation; runs only while the window is open.
async function apvTick(now) {
  const s = apv.spec;
  if (!s || $('apv').hidden) return;
  if (!apv.busy) {
    const tick = s.pic.animation !== undefined ? Math.floor((now - apv.start) * 60 / 1000) : undefined;
    apv.busy = true;
    try {
      let r = null;
      if (tick !== undefined) {
        const an = P.anims[s.pic.animation];
        if (!an || !an.entries.length) throw new Error(`There is no animation ${s.pic.animation} with entries any more.`);
        const { entry } = S.animEntryAt(an, tick);
        r = { tick, entry, frame: an.entries[entry].frame };
      }
      const key = `${version}:${r ? r.frame : ''}`;
      if (key !== apv.key) { apv.key = key; await apvDraw(r ? { ...s.pic, tick } : s.pic); }
      apvInfo(r || {});
    } catch (e) { $('apv-info').textContent = e.message; }
    apv.busy = false;
  }
  requestAnimationFrame(apvTick);
}
$('apv-x').onclick = () => { apv.spec = null; $('apv').hidden = true; };
// Dragged by its title bar, kept inside the window.
$('apv-bar').addEventListener('pointerdown', (e) => {
  if (e.target.closest('button')) return;
  const el = $('apv'), r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
  $('apv-bar').setPointerCapture(e.pointerId);
  const move = (ev) => {
    el.style.right = 'auto';
    el.style.left = clamp(ev.clientX - dx, 0, innerWidth - 60) + 'px';
    el.style.top = clamp(ev.clientY - dy, 0, innerHeight - 30) + 'px';
  };
  const up = () => { $('apv-bar').removeEventListener('pointermove', move); $('apv-bar').removeEventListener('pointerup', up); };
  $('apv-bar').addEventListener('pointermove', move);
  $('apv-bar').addEventListener('pointerup', up);
});

const minoarc = S.makeApi(pageHost, PAGE_RUNS);
minoarc.webmcp = { form: null, tools: 0 };
// document.minoarc is shared by the Minoarc pages (the tracker adds its own): made if missing, never replaced.
document.minoarc ??= {};
document.minoarc.sprites = minoarc;
// WebMCP, where the browser has it: the same tools offered to AI agents.
// It is shown in its own place in the status bar, so later messages do not hide it.
function showWebmcp(text, title, error) {
  const el = $('webmcp');
  el.textContent = text; el.title = title; el.hidden = !text; el.classList.toggle('error', !!error);
}
try {
  const w = S.registerWebMcp(minoarc, { window, navigator, document });
  minoarc.webmcp = { form: w.form, tools: w.tools, unregister: w.unregister };
  if (w.form) {
    showWebmcp(`WebMCP: ${w.tools} tools registered (${w.form})`, 'AI agents in this browser can use the editor\'s tools: F1, Scripting.');
    w.ready.catch((e) => { minoarc.webmcp.error = e.message; showWebmcp('WebMCP: registering failed', e.message, true); });
  }
} catch (e) { minoarc.webmcp = { form: null, tools: 0, error: e.message }; showWebmcp('WebMCP: not registered', e.message, true); }

renderAll();
startProjects().then(() => scroller.focus({ preventScroll: true }));
