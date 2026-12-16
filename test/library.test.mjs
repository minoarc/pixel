// SPDX-License-Identifier: GPL-3.0-only
// Tests for the graphics library (src/) and the converters, run by `npm test`, with Node:
//   1. the chunk container: CRC-32, END, text cut at a whole character;
//   2. a graphics file with every chunk kind and every pixel format, written and
//      read back the same, written again byte for byte the same, its chunks
//      in order and laid out as docs/file-chunks.md says;
//   3. damaged and unsupported files, each refused for its reason; chunks a
//      graphics file does not use, skipped;
//   4. the pixel formats: RGB565 and ARGB8888 both ways, transparency, the
//      bytes the video driver reads, conversion between formats;
//   5. palettes: nearest colour, quantising (plain and dithered), a bank
//      made from a picture, median cut, the default bank;
//   6. PNG: pictures made here with Node's zlib in every colour type and bit
//      depth, every row filter, interlaced, with tRNS, read back pixel for
//      pixel; damage refused;
//   7. PNG written and read back (RGBA and palette), its data readable by
//      Node's zlib;
//   8. drawing: lines, rectangles, ellipses, flood fill, flips, turns,
//      shifts, sheets, duplicate tiles;
//   9. animations: timing with loop and ping-pong; sprites and frames
//      reordered or deleted with the animations kept right;
//   10. pictures to assets and back: a palette PNG keeps its colour numbers,
//       sheets as PNG, a change of format;
//   11. the converters png2rgfx.js and rgfx2png.js end to end;
//   12. the page's copy of the library (scripts/build.mjs): the same names, the same bytes.

import fs from 'fs';
import os from 'os';
import path from 'path';
import vm from 'vm';
import zlib from 'zlib';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import S from '../src/index.js';
import { bundle } from '../scripts/build.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0, failed = 0;
const check = (ok, what) => { checks++; if (!ok) { failed++; console.log('FAIL', what); } };
const json = (x) => JSON.stringify(x, (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const throwsCode = (f, code, re) => {
  try { f(); return false; } catch (e) { return (!code || e.code === code) && (!re || re.test(e.message)); }
};
let seed = 12345;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };

// 1. the container
{
  check(S.crc32(new TextEncoder().encode('123456789')) === 0xCBF43926, 'crc32 check value');
  check(S.crc32(new TextEncoder().encode('END \0\0\0\0')) === 0x45637ABA, 'END CRC is 0x45637ABA');
  const file = S.writeChunks('TEST', [{ tag: 'ABCD', data: Uint8Array.of(1, 2, 3) }]);
  check(file.length === 16 + 16 + 12 && file[16 + 8 + 3] === 0, 'chunk padded to 4 bytes with zero');
  check(json(S.readChunks(file, 'TEST')) === json([{ tag: 'ABCD', data: [1, 2, 3] }]), 'container read back');
  const e = S.textBytes('ÅÅÅÅÅÅÅÅÅ', 16);
  check(e.length === 16 && S.bytesText(e) === 'ÅÅÅÅÅÅÅÅ', 'text cut at 16 bytes, whole characters');
  check(S.bytesText(S.textBytes('ab€€€€€', 16)) === 'ab€€€€', 'three-byte characters cut whole');
  check(S.bytesText(Uint8Array.of(0x41, 0xFF, 0x42)) === 'A�B', 'invalid UTF-8 shown as U+FFFD');
}

// 2. a graphics file with every chunk kind and format
function bigGraphics() {
  const p = S.newGraphics();
  p.name = 'Player and enemies'; p.auth = 'Test Artist'; p.desc = 'Many words\nand lines'; p.licn = 'CC BY 4.0'; p.tver = '1.2';
  p.date = { time: 1765700000, tz: 60 };
  p.palFirst = 2;
  p.banks = [S.defaultPalette(), Uint32Array.from({ length: 256 }, () => (rnd(0x7fffffff) * 2 + rnd(2)) >>> 0), S.defaultPalette().reverse()];
  const fill = (buf, format) => { for (let i = 0; i < buf.length; i++) buf[i] = format === 2 ? rnd(256) : format === 0 ? rnd(65536) : (rnd(0x7fffffff) * 2 + rnd(2)) >>> 0; return buf; };
  p.tilesets = [];
  for (const format of [0, 1, 2]) for (const size of [8, 16]) {
    const t = S.newTileSet(`t${format}_${size}`, { format, size, bank: format === 2 ? 3 : 0, count: 3 + rnd(5) });
    t.tiles.forEach((x, i) => { if (i) fill(x, format); });
    p.tilesets.push(t);
  }
  p.sprites = [];
  for (const format of [0, 1, 2]) {
    const s = S.newSprite(`s${format}`, { w: 5 + format * 7, h: 3 + format * 11, format, bank: format === 2 ? 4 : 0, frames: 2 + format, ox: -3, oy: 40 });
    s.frames.forEach((f) => fill(f, format));
    p.sprites.push(s);
  }
  const big = S.newSprite('huge', { w: 256, h: 256, format: 2, bank: 2, frames: 2 });
  big.frames.forEach((f) => fill(f, 2));
  p.sprites.push(big);
  p.anims = [S.newAnim('walk', 2, [{ frame: 0, ticks: 6 }, { frame: 3, ticks: 65535 }, { frame: 1, ticks: 1 }], S.ANIM_LOOP),
    S.newAnim('wave', 3, [{ frame: 1, ticks: 4 }], S.ANIM_LOOP | S.ANIM_PINGPONG), S.newAnim('once', 0, [{ frame: 1, ticks: 2 }], 0)];
  const img = new Uint8Array(6 + 4 * 3 * 2); img[0] = 4; img[2] = 3;
  p.image = img;
  p.editor = { v: 1, zoom: 12, sel: { kind: 'sprite', i: 1 } };
  p.extra = [{ tag: 'xOTH', data: Uint8Array.of(9, 8, 7, 6, 5) }];
  return p;
}
{
  const p = bigGraphics(), bytes = S.writeRgfx(p), q = S.readRgfx(bytes);
  check(json(q) === json(p), 'every chunk kind and format: read back the same');
  check(same(S.writeRgfx(q), bytes), 'written again byte for byte the same');
  const tags = S.readChunks(bytes, 'RGFX').map((c) => c.tag);
  check(tags.join(' ') === 'NAME AUTH DESC LICN DATE TVER DVER IMAG xSTD xOTH PALT TILE TILE TILE TILE TILE TILE SPRT SPRT SPRT SPRT ANIM ANIM ANIM',
    'chunks in the graphics file order: ' + tags.join(' '));
  const ch = (tag, k = 0) => S.readChunks(bytes, 'RGFX').filter((c) => c.tag === tag)[k].data;
  const dv = (d) => new DataView(d.buffer, d.byteOffset, d.byteLength);
  check(new DataView(bytes.buffer).getUint32(8, true) === 16 && bytes[6] === 0 && bytes[12] === 0, 'header: header_size 16, flags and reserved 0');
  check(dv(ch('DVER')).getUint32(0, true) === 1 && ch('DVER').length === 4, 'DVER 1');
  check(ch('DATE').length === 10 && dv(ch('DATE')).getInt16(8, true) === 60, 'DATE with its time zone');
  const palt = ch('PALT');
  check(palt[0] === 2 && palt[1] === 3 && palt[2] === 0 && palt[3] === 0 && palt.length === 4 + 3 * 1024, 'PALT: first bank, count, reserved, length');
  check(dv(palt).getUint32(4 + 1024 + 4 * 7, true) === p.banks[1][7], 'PALT: colours as little-endian 0xAARRGGBB');
  const tile = ch('TILE', 2);                                   // ARGB8888, 8 x 8
  check(S.readChunks(bytes, 'RGFX').filter((c) => c.tag === 'TILE')[2].data.subarray(0, 16).every((b, i) => b === [...'t1_8'].map((c) => c.charCodeAt(0)).concat(Array(12).fill(0))[i]),
    'TILE: name padded with zeros');
  check(tile[16] === 1 && tile[17] === 8 && tile[19] === 0 && dv(tile).getUint32(20, true) === p.tilesets[2].tiles.length, 'TILE: format, size, reserved, count');
  check(dv(tile).getUint32(24 + 64 * 4 + 4 * 5, true) === p.tilesets[2].tiles[1][5], 'TILE: tile 1 pixel 5 where tiles_offset expects it');
  check(tile.length === 24 + p.tilesets[2].tiles.length * 64 * 4, 'TILE: exact length');
  const t565 = ch('TILE', 0);
  check(dv(t565).getUint16(24 + 128 + 2 * 3, true) === p.tilesets[0].tiles[1][3], 'TILE RGB565: little-endian uint16');
  const spr = ch('SPRT', 1);                                     // ARGB8888, 12 x 14, 3 frames
  check(dv(spr).getUint16(16, true) === 12 && dv(spr).getUint16(18, true) === 14 && spr[20] === 1 && dv(spr).getUint16(22, true) === 3,
    'SPRT: w, h, format, frames');
  check(dv(spr).getInt16(24, true) === -3 && dv(spr).getInt16(26, true) === 40, 'SPRT: origin, signed');
  check(dv(spr).getUint32(28 + 2 * 12 * 14 * 4, true) === p.sprites[1].frames[2][0], 'SPRT: frame n at n * w * h * bytes');
  const spr8 = ch('SPRT', 2);
  check(spr8[21] === 4 && spr8[28 + 19 * 25 + 7] === p.sprites[2].frames[1][7], 'SPRT INDEXED8: palette bank and bytes');
  const anim = ch('ANIM', 0);
  check(dv(anim).getUint16(16, true) === 2 && anim[18] === 1 && dv(anim).getUint16(20, true) === 3 && anim.length === 24 + 12, 'ANIM: sprite, flags, count, length');
  check(dv(anim).getUint16(28, true) === 3 && dv(anim).getUint16(30, true) === 65535, 'ANIM: entries of frame and ticks');
  check(ch('ANIM', 1)[18] === 3, 'ANIM: loop and ping-pong flags');
  check(JSON.parse(new TextDecoder().decode(ch('xSTD'))).zoom === 12, 'xSTD: the editor state as JSON');
  check(same(S.tilesetBytes(p.tilesets[2]), tile.subarray(24)), 'raw tile set export: the TILE pixels');
  check(same(S.spriteBytes(p.sprites[1]), spr.subarray(28)), 'raw sprite export: the SPRT pixels');
  check(same(S.paletteBytes(p), palt.subarray(4)), 'raw palette export: the PALT colours');

  const n = S.newGraphics(), nb = S.writeRgfx(n), nq = S.readRgfx(nb);
  check(n.banks[0][0] === 0 && n.sprites[0].w === 16 && n.sprites[0].format === 2 && n.tilesets[0].size === 8 && n.tilesets[0].format === 2,
    'a new graphics file: bank 0, a 16 x 16 INDEXED8 sprite, an 8 x 8 INDEXED8 tile set');
  check(json(nq) === json(n), 'a new graphics file read back the same');
  const longName = S.newGraphics();
  longName.sprites[0].name = 'a very long sprite name indeed';
  check(S.readRgfx(S.writeRgfx(longName)).sprites[0].name === 'a very long spri', 'a long name cut to 16 bytes');
  const unicodeName = S.newGraphics();
  unicodeName.tilesets[0].name = 'xblåbærsyltetøy';
  check(S.readRgfx(S.writeRgfx(unicodeName)).tilesets[0].name === 'xblåbærsyltet', 'a UTF-8 name cut at a whole character');
  const onlyPal = S.newGraphics(); onlyPal.tilesets = []; onlyPal.sprites = [];
  check(S.readRgfx(S.writeRgfx(onlyPal)).banks.length === 1, 'a file with only a palette');
  const noPal = S.newGraphics(); noPal.banks = []; noPal.sprites[0].format = 1; noPal.sprites[0].frames[0].fill(0xFF102030);
  check(!S.readChunks(S.writeRgfx(noPal), 'RGFX').some((c) => c.tag === 'PALT'), 'no PALT without banks');
}

// 3. damage
{
  const good = S.newGraphics();
  good.anims = [S.newAnim('a', 0, [{ frame: 0, ticks: 3 }])];
  const chunks = S.readChunks(S.writeRgfx(good), 'RGFX');
  const make = (f) => S.writeChunks('RGFX', f(chunks.map((c) => ({ tag: c.tag, data: c.data.slice() }))));
  const edit = (tag, f) => make((cs) => { const c = cs.find((x) => x.tag === tag); f(c, new DataView(c.data.buffer)); return cs; });
  const bytes = S.writeRgfx(good);
  const patched = (f) => { const b = bytes.slice(); f(b, new DataView(b.buffer)); return b; };
  check(throwsCode(() => S.readRgfx(patched((b) => { b[0] = 0x58; })), 'type'), 'wrong magic: not a graphics file');
  check(throwsCode(() => S.readRgfx(patched((b, d) => d.setUint16(4, 2, true))), 'unsupported'), 'container version 2: unsupported');
  check(throwsCode(() => S.readRgfx(patched((b, d) => d.setUint32(8, 18, true))), 'damaged', /header/), 'header_size not a multiple of 4');
  check(throwsCode(() => S.readRgfx(patched((b, d) => d.setUint32(8, 8, true))), 'damaged', /header/), 'header_size below 16');
  check(throwsCode(() => S.readRgfx(patched((b) => { b[40] ^= 1; })), 'damaged', /CRC/), 'a changed byte: CRC');
  check(throwsCode(() => S.readRgfx(bytes.subarray(0, bytes.length - 12)), 'damaged', /cut off/), 'no END: cut off');
  check(throwsCode(() => S.readRgfx(bytes.subarray(0, bytes.length - 100)), 'damaged'), 'cut in a chunk');
  check(throwsCode(() => S.readRgfx(patched((b, d) => d.setUint32(16 + 4, 0xFFFFFFFF, true))), 'damaged', /reserved length/), 'length 0xFFFFFFFF');
  check(throwsCode(() => S.readRgfx(patched((b) => { b[16] = 0x10; })), 'damaged', /bad tag/), 'a tag with a control character');
  check(throwsCode(() => S.readRgfx(make((cs) => cs.filter((c) => c.tag !== 'NAME'))), 'damaged', /NAME/), 'no NAME');
  check(throwsCode(() => S.readRgfx(make((cs) => cs.filter((c) => c.tag !== 'DVER'))), 'damaged', /DVER/), 'no DVER');
  check(throwsCode(() => S.readRgfx(edit('DVER', (c, d) => d.setUint32(0, 2, true))), 'unsupported', /unsupported version/), 'DVER 2: unsupported version');
  check(throwsCode(() => S.readRgfx(edit('NAME', (c) => { c.data = new Uint8Array(65).fill(65); })), 'damaged', /NAME/), 'NAME over 64 bytes');
  check(throwsCode(() => S.readRgfx(make((cs) => [cs[0], ...cs])), 'damaged', /more than one NAME/), 'two NAME chunks');
  check(throwsCode(() => S.readRgfx(make((cs) => { const i = cs.findIndex((c) => c.tag === 'PALT'); return [...cs.slice(0, i + 1), cs[i], ...cs.slice(i + 1)]; })), 'damaged', /PALT/), 'two PALT chunks');
  check(throwsCode(() => S.readRgfx(edit('PALT', (c) => { c.data[1] = 2; })), 'damaged', /PALT/), 'PALT count not matching its length');
  check(throwsCode(() => S.readRgfx(edit('PALT', (c) => { c.data[0] = 15; c.data[1] = 2; c.data = S.concatBytes([c.data, new Uint8Array(1024)]); })), 'damaged', /bank range/), 'PALT past bank 15');
  check(throwsCode(() => S.readRgfx(edit('PALT', (c) => { c.data[1] = 0; c.data = c.data.subarray(0, 4); })), 'damaged', /PALT/), 'PALT of no banks');
  check(throwsCode(() => S.readRgfx(edit('TILE', (c) => { c.data[17] = 12; })), 'damaged', /8 or 16/), 'TILE of 12 pixels');
  check(throwsCode(() => S.readRgfx(edit('TILE', (c) => { c.data[16] = 3; })), 'damaged', /format/), 'TILE format 3');
  check(throwsCode(() => S.readRgfx(edit('TILE', (c) => { c.data[18] = 16; })), 'damaged', /bank/), 'TILE bank 16');
  check(throwsCode(() => S.readRgfx(edit('TILE', (c, d) => d.setUint32(20, 0, true))), 'damaged', /tiles/), 'TILE of 0 tiles');
  check(throwsCode(() => S.readRgfx(edit('TILE', (c) => { c.data = c.data.subarray(0, c.data.length - 1); })), 'damaged', /length/), 'TILE a byte short');
  check(throwsCode(() => S.readRgfx(edit('TILE', (c) => { c.data = c.data.subarray(0, 20); })), 'damaged', /short/), 'TILE below its minimum');
  check(throwsCode(() => S.readRgfx(edit('SPRT', (c, d) => d.setUint16(16, 0, true))), 'damaged', /1-256/), 'SPRT 0 wide');
  check(throwsCode(() => S.readRgfx(edit('SPRT', (c, d) => d.setUint16(18, 257, true))), 'damaged', /1-256/), 'SPRT 257 high');
  check(throwsCode(() => S.readRgfx(edit('SPRT', (c, d) => d.setUint16(22, 0, true))), 'damaged', /no frames/), 'SPRT of 0 frames');
  check(throwsCode(() => S.readRgfx(edit('SPRT', (c, d) => d.setUint16(22, 2, true))), 'damaged', /length/), 'SPRT frames not matching its length');
  check(throwsCode(() => S.readRgfx(edit('ANIM', (c, d) => d.setUint16(16, 1, true))), 'damaged', /sprite 1/), 'ANIM of a sprite the file lacks');
  check(throwsCode(() => S.readRgfx(edit('ANIM', (c, d) => d.setUint16(24, 1, true))), 'damaged', /frame 1/), 'ANIM of a frame the sprite lacks');
  check(throwsCode(() => S.readRgfx(edit('ANIM', (c, d) => d.setUint16(26, 0, true))), 'damaged', /0 ticks/), 'ANIM entry of 0 ticks');
  check(throwsCode(() => S.readRgfx(edit('ANIM', (c, d) => d.setUint16(20, 2, true))), 'damaged', /length/), 'ANIM count not matching its length');
  check(throwsCode(() => S.readRgfx(edit('ANIM', (c, d) => d.setUint16(20, 0, true))), 'damaged', /entries/), 'ANIM of no entries');
  check(throwsCode(() => S.readRgfx(make((cs) => [...cs.filter((c) => c.tag !== 'PALT'), ...cs.filter((c) => c.tag === 'PALT')])), 'damaged', /out of order/),
    'PALT after the tile sets: out of order');
  check(throwsCode(() => S.readRgfx(make((cs) => { const a = cs.filter((c) => c.tag !== 'AUTH'); a.push({ tag: 'AUTH', data: Uint8Array.of(65) }); return a; })), 'damaged', /out of order/),
    'metadata after the bulk data: out of order');
  check(throwsCode(() => S.readRgfx(make((cs) => cs.filter((c) => !['PALT', 'TILE', 'SPRT', 'ANIM'].includes(c.tag)))), 'damaged', /no PALT, TILE or SPRT/), 'no palette, tile set or sprite');
  const skipped = S.readRgfx(make((cs) => { const i = cs.findIndex((c) => c.tag === 'TILE'); cs.splice(i, 0, { tag: 'SONG', data: Uint8Array.of(1) }, { tag: 'ZZZZ', data: Uint8Array.of(2, 3) }); return cs; }));
  check(skipped.tilesets.length === 1 && skipped.sprites.length === 1, 'a chunk not used in graphics files and an unknown tag: skipped');
  check(S.readRgfx(bytes).sprites[0].w === 16, 'the good file itself read');
}

// 4. pixel formats
{
  let ok = true;
  for (let v = 0; v < 65536; v++) if (v !== 0xF81F && S.argbToRgb565(S.rgb565ToArgb(v)) !== v) { ok = false; break; }
  check(ok, 'RGB565 -> ARGB -> RGB565 for every value');
  check(S.rgb565ToArgb(0xF81F) === 0 && S.rgb565ToArgb(0xFFFF) === 0xFFFFFFFF && S.rgb565ToArgb(0) === 0xFF000000, 'RGB565: magenta transparent, white, black');
  check(S.argbToRgb565(0xFFFF00FF) === 0xF81E, 'an opaque magenta stays visible in RGB565');
  check(S.argbToRgb565(0x7FFFFFFF) === 0xF81F && S.argbToRgb565(0x80FFFFFF) === 0xFFFF, 'RGB565: alpha below 128 transparent');
  check(S.argbToRgb565(0xFF808080) === (16 << 11 | 32 << 5 | 16), 'RGB565 rounds to 5-6-5');
  check(S.isTransparent(0, 0xF81F) && S.isTransparent(1, 0x00FFFFFF) && S.isTransparent(2, 0) && !S.isTransparent(2, 1) && !S.isTransparent(1, 0x01000000), 'transparency of each format');
  for (const [f, vals] of [[0, [0, 1, 0xF81F, 0xFFFF, 0x1234]], [1, [0, 0xFFFFFFFF, 0x80123456, 0xDEADBEEF]], [2, [0, 1, 128, 255]]]) {
    const u = Uint32Array.from(vals), b = S.packPixels(u, f);
    check(b.length === u.length * S.BYTES_PER_PIXEL[f] && same(S.unpackPixels(b, f, u.length), u), `${S.FORMAT_NAMES[f]}: packed and unpacked`);
  }
  check(same(S.packPixels(Uint32Array.of(0x1234), 0), [0x34, 0x12]) && same(S.packPixels(Uint32Array.of(0xAABBCCDD), 1), [0xDD, 0xCC, 0xBB, 0xAA]), 'little-endian pixel bytes');
  const bank = S.defaultPalette();
  const idx = Uint32Array.from([0, 1, 5, 16, 20, 100, 200, 240, 255]);
  check(same(S.convertPixels(S.convertPixels(idx, 2, 1, bank, null), 1, 2, null, bank), idx), 'INDEXED8 -> ARGB8888 -> INDEXED8');
  check(S.convertPixels(idx, 2, 0, bank, null)[0] === 0xF81F && S.convertPixels(idx, 2, 0, bank, null)[1] === 0, 'INDEXED8 -> RGB565: 0 transparent, black');
  const argb = Uint32Array.of(0, 0xFFFF0000, 0x40FFFFFF);
  check(same(S.convertPixels(argb, 1, 0, null, null), [0xF81F, 0xF800, 0xF81F]), 'ARGB8888 -> RGB565');
  check(S.hexToArgb('#ff8000') === 0xFFFF8000 && S.argbToHex(0x12345678) === '#345678' && S.hexToArgb('nope') === null, 'hex colours');
}

// 5. palettes
{
  const bank = S.defaultPalette();
  check(bank[0] === 0 && bank[1] === 0xFF000000 && bank[16] === 0xFFFFFFFF && bank[17 + 215] === 0xFFFFFFFF && bank[233] === S.EXTRA_COLOURS[0] && bank[255] !== 0,
    'the default bank: transparent, greys, cube, extra colours');
  check(S.nearestIndex(bank, 0xFF333333) === bank.indexOf(0xFF333333) || bank[S.nearestIndex(bank, 0xFF333333)] === 0xFF333333, 'nearest: an exact colour');
  check(S.nearestIndex(bank, 0xFF000000) !== 0, 'nearest never picks index 0');
  const pic = Uint32Array.from({ length: 64 }, (_, i) => (i % 9 ? bank[1 + (i * 37) % 255] : 0x00000000));
  const q = S.quantize(pic, 8, 8, bank);
  check(q.every((k, i) => (pic[i] >>> 24 ? bank[k] === pic[i] : k === 0)), 'quantising colours of the bank: exact, transparent to 0');
  const bw = new Uint32Array(256); bw[1] = 0xFF000000; bw[2] = 0xFFFFFFFF; for (let i = 3; i < 256; i++) bw[i] = 0xFF000000;
  const grey = new Uint32Array(32 * 32).fill(0xFF808080);
  const plain = S.quantize(grey, 32, 32, bw), dith = S.quantize(grey, 32, 32, bw, { dither: true });
  const whites = (a) => a.filter((k) => k === 2).length;
  check(new Set(plain).size === 1, 'plain quantising: one colour for a flat grey');
  check(Math.abs(whites(dith) / dith.length - 0.5) < 0.05, `Floyd-Steinberg: a 50% grey as half white (${whites(dith)}/${dith.length})`);
  const few = Uint32Array.from([0xFF112233, 0x00000000, 0xFF445566, 0xFF112233, 0x80778899]);
  const fb = S.makePalette(few);
  check(fb[0] === 0 && fb[1] === 0xFF112233 && fb[2] === 0xFF445566 && fb[3] === 0x80778899 && fb[4] === 0, 'a bank from a picture: its colours in order');
  const many = Uint32Array.from({ length: 4096 }, (_, i) => (0xFF000000 | (i & 15) << 20 | (i >> 4 & 15) << 12 | (i >> 8) << 4) >>> 0);
  const mb = S.makePalette(many);
  check(mb[0] === 0 && mb.slice(1).every((c) => c >>> 24 === 0xFF) && new Set(mb.slice(1)).size > 200, 'a bank of 4096 colours: median cut to 255');
  check(S.medianCut(Array.from(many), 16).length === 16, 'median cut to 16');
  const err = S.quantize(many, 64, 64, mb).reduce((n, k, i) => n + Math.abs((mb[k] >> 16 & 255) - (many[i] >> 16 & 255)), 0) / many.length;
  check(err < 20, `quantised to the median-cut bank, mean red error ${err.toFixed(1)}`);
  const pal = Uint32Array.from([0xFFAA0000, 0xFF00AA00]);
  check(S.makePalette(Uint32Array.of(0xFF00AA00), { order: Array.from(pal) })[1] === 0xFFAA0000, 'a bank keeps a PNG palette\'s order');
}

// 6. PNG pictures made here with Node's zlib
// samples(x, y) gives the raw channel values at the picture's bit depth.
function makePng({ w, h, type, depth, plte, trns, interlace = false, samples, extra = [] }) {
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type], bpp = Math.max(1, (ch * depth) >> 3);
  const passes = interlace ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  const raw = [];
  let rowNo = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
    if (pw <= 0 || ph <= 0) continue;
    const stride = Math.ceil(pw * ch * depth / 8);
    let prev = new Uint8Array(stride);
    for (let y = 0; y < ph; y++) {
      const row = new Uint8Array(stride);
      let bit = 0;
      for (let x = 0; x < pw; x++) {
        for (const s of samples(x0 + x * dx, y0 + y * dy)) {
          if (depth === 16) { row[bit >> 3] = s >> 8; row[(bit >> 3) + 1] = s & 255; }
          else if (depth === 8) row[bit >> 3] = s;
          else row[bit >> 3] |= s << (8 - depth - (bit & 7));
          bit += depth;
        }
      }
      const f = rowNo++ % 5, out = new Uint8Array(stride + 1);
      out[0] = f;
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? row[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        out[i + 1] = (row[i] - pred) & 255;
      }
      raw.push(out);
      prev = row;
    }
  }
  const chunk = (t, d) => {
    const b = Buffer.alloc(12 + d.length);
    b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); Buffer.from(d).copy(b, 8);
    b.writeUInt32BE(S.crc32(b.subarray(4, 8 + d.length)), 8 + d.length);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = type; ihdr[12] = interlace ? 1 : 0;
  const z = zlib.deflateSync(Buffer.concat(raw.map((r) => Buffer.from(r))));
  const idat = [z.subarray(0, z.length >> 1), z.subarray(z.length >> 1)];     // two IDAT chunks
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    ...extra.map(([t, d]) => chunk(t, d)),
    ...(plte ? [chunk('PLTE', plte)] : []), ...(trns ? [chunk('tRNS', trns)] : []),
    ...idat.map((d) => chunk('IDAT', d)), chunk('IEND', Buffer.alloc(0))]));
}
{
  const w = 13, h = 11;
  for (const interlace of [false, true]) {
    const il = interlace ? ', interlaced' : '';
    for (const depth of [1, 2, 4, 8, 16]) {
      const max = (1 << depth) - 1, v = (x, y) => (x * 7 + y * 3) % (max + 1);
      const keyed = depth === 8 ? 5 : -1;
      const png = makePng({ w, h, type: 0, depth, interlace, samples: (x, y) => [v(x, y)], trns: depth === 8 ? Uint8Array.of(0, keyed) : null });
      const pic = S.decodePng(png);
      const want = (x, y) => { const s = v(x, y); if (s === keyed) return 0; const g = depth === 16 ? s >> 8 : Math.round(s * 255 / max); return (0xFF000000 | g << 16 | g << 8 | g) >>> 0; };
      check(pic.width === w && pic.height === h && pic.argb.every((c, i) => c === want(i % w, Math.floor(i / w))), `PNG grey ${depth}-bit${il}`);
    }
    for (const depth of [8, 16]) {
      const rgb = (x, y) => [(x * 40 + y) * (depth === 16 ? 257 : 1) & (depth === 16 ? 0xFFFF : 255), (y * 23) % 256 * (depth === 16 ? 257 : 1), ((x ^ y) * 17) % 256 * (depth === 16 ? 257 : 1)];
      const key = rgb(2, 3);
      const trns = Uint8Array.from(key.flatMap((s) => [s >> 8, s & 255]));
      const pic = S.decodePng(makePng({ w, h, type: 2, depth, interlace, samples: rgb, trns }));
      const want = (x, y) => { const s = rgb(x, y); if (s.every((c, i) => c === key[i])) return 0; const e = depth === 16 ? s.map((c) => c >> 8) : s; return (0xFF000000 | e[0] << 16 | e[1] << 8 | e[2]) >>> 0; };
      check(pic.argb.every((c, i) => c === want(i % w, Math.floor(i / w))) && pic.argb[3 * w + 2] === 0, `PNG RGB ${depth}-bit with a tRNS colour key${il}`);
      const ga = (x, y) => [(x * 19 + y * 5) % 256 * (depth === 16 ? 257 : 1), (x * 31) % 256 * (depth === 16 ? 257 : 1)];
      const gpic = S.decodePng(makePng({ w, h, type: 4, depth, interlace, samples: ga }));
      check(gpic.argb.every((c, i) => { const [g, a] = ga(i % w, Math.floor(i / w)).map((s) => (depth === 16 ? s >> 8 : s)); return c === (a << 24 | g << 16 | g << 8 | g) >>> 0; }), `PNG grey + alpha ${depth}-bit${il}`);
      const rgba = (x, y) => [x * 17 % 256, y * 21 % 256, (x + y) * 9 % 256, (x * y * 13) % 256].map((s) => s * (depth === 16 ? 257 : 1));
      const apic = S.decodePng(makePng({ w, h, type: 6, depth, interlace, samples: rgba }));
      check(apic.argb.every((c, i) => { const [r, g, b, a] = rgba(i % w, Math.floor(i / w)).map((s) => (depth === 16 ? s >> 8 : s)); return c === (a << 24 | r << 16 | g << 8 | b) >>> 0; }), `PNG RGBA ${depth}-bit${il}`);
    }
    for (const depth of [1, 2, 4, 8]) {
      const n = Math.min(1 << depth, 200), plte = Uint8Array.from({ length: n * 3 }, (_, i) => (i * 53 + 7) & 255);
      const trns = Uint8Array.from({ length: Math.min(n, 3) }, (_, i) => [0, 128, 255][i]);
      const v = (x, y) => (x + y * 2) % n;
      const pic = S.decodePng(makePng({ w, h, type: 3, depth, interlace, plte, trns, samples: (x, y) => [v(x, y)] }));
      const want = (k) => ((k < trns.length ? trns[k] : 255) << 24 | plte[3 * k] << 16 | plte[3 * k + 1] << 8 | plte[3 * k + 2]) >>> 0;
      check(pic.indices.every((k, i) => k === v(i % w, Math.floor(i / w))) && pic.argb.every((c, i) => c === want(pic.indices[i])) && pic.palette.length === n,
        `PNG palette ${depth}-bit with tRNS${il}`);
    }
  }
  const tiny = makePng({ w: 1, h: 1, type: 6, depth: 8, samples: () => [1, 2, 3, 4], interlace: true });
  check(S.decodePng(tiny).argb[0] === 0x04010203, 'a 1 x 1 interlaced PNG (empty passes)');
  const anc = makePng({ w: 2, h: 2, type: 2, depth: 8, samples: () => [9, 9, 9], extra: [['tEXt', Buffer.from('Comment\0hi')], ['gAMA', Buffer.from([0, 0, 177, 143])]] });
  check(S.decodePng(anc).argb[3] === 0xFF090909, 'ancillary PNG chunks skipped');
  const bad = makePng({ w: 4, h: 4, type: 2, depth: 8, samples: () => [1, 2, 3] });
  bad[40] ^= 0x40;
  check(throwsCode(() => S.decodePng(bad), null, /CRC|damaged|cut/), 'a damaged PNG refused');
  check(throwsCode(() => S.decodePng(Uint8Array.of(1, 2, 3)), null, /not a PNG/), 'not a PNG');
  check(throwsCode(() => S.decodePng(makePng({ w: 4, h: 4, type: 2, depth: 8, samples: () => [1, 2, 3], extra: [['ABCD', Buffer.from([1])]] })), null, /chunk/), 'a critical unknown PNG chunk refused');
}

// 7. PNG written and read back
{
  const w = 70, h = 45, argb = Uint32Array.from({ length: w * h }, (_, i) => {
    const x = i % w, y = (i / w) | 0;
    return ((x < 10 ? 0 : x < 20 ? 0x80 : 0xFF) << 24 | (x * 3) << 16 | (y * 5) << 8 | ((x * y) & 255)) >>> 0;
  });
  const png = S.encodePng({ width: w, height: h, argb }), pic = S.decodePng(png);
  check(pic.width === w && pic.height === h && same(pic.argb, argb), 'RGBA PNG written and read back');
  const pal = Uint32Array.from({ length: 20 }, (_, i) => ((i === 0 ? 0 : i === 3 ? 0x80 : 0xFF) << 24 | i * 0x0A0B0C) >>> 0);
  const idx = Uint8Array.from({ length: w * h }, (_, i) => (i * 7 + (i / w | 0)) % 20);
  const ppng = S.encodePng({ width: w, height: h, indices: idx, palette: pal }), ppic = S.decodePng(ppng);
  check(ppic.colourType === 3 && same(ppic.indices, idx) && same(ppic.palette, pal) && ppic.argb[0] === 0, 'palette PNG written and read back, tRNS kept');
  // Node's zlib reads its data
  const pngChunks = [];
  for (let at = 8; at < ppng.length;) {
    const len = new DataView(ppng.buffer).getUint32(at, false);
    pngChunks.push([String.fromCharCode(...ppng.subarray(at + 4, at + 8)), ppng.subarray(at + 8, at + 8 + len)]);
    at += 12 + len;
  }
  check(pngChunks.map((c) => c[0]).join(' ') === 'IHDR PLTE tRNS IDAT IEND' && pngChunks[2][1].length === 4 &&
    zlib.inflateSync(pngChunks[3][1]).length === h * (w + 1), 'the PNG\'s chunks, its deflate data read by Node\'s zlib');
  const noisy = new Uint8Array(300000);
  for (let i = 0; i < noisy.length; i++) noisy[i] = i % 1000 < 500 ? rnd(256) : (i >> 3) & 255;
  const z = S.zlibDeflate(noisy);
  check(same(zlib.inflateSync(z), noisy) && same(S.zlibInflate(z), noisy), `deflate: 300 KB with long matches, read by Node's zlib and ours (${z.length} bytes)`);
  check(same(S.zlibInflate(S.zlibDeflate(new Uint8Array(0))), []), 'deflate: nothing');
  const stored = zlib.deflateSync(Buffer.from(noisy.subarray(0, 70000)), { level: 0 }), dyn = zlib.deflateSync(Buffer.from(noisy), { level: 9 });
  check(same(S.zlibInflate(stored), noisy.subarray(0, 70000)) && same(S.zlibInflate(dyn), noisy), 'inflate: stored and dynamic-Huffman blocks from Node\'s zlib');
}

// 8. drawing
{
  const ln = S.linePoints(0, 0, 7, 3);
  check(ln.length === 8 && json(ln[0]) === '[0,0]' && json(ln[7]) === '[7,3]', 'a line, both ends');
  check(S.linePoints(3, 3, 3, 3).length === 1 && S.linePoints(5, 9, 5, 2).length === 8, 'a point, a vertical line');
  check(S.rectPoints(1, 1, 4, 3).length === 10 && S.rectPoints(4, 3, 1, 1, true).length === 12, 'a rectangle, outline and filled');
  const el = S.ellipsePoints(0, 0, 8, 8, true), elo = S.ellipsePoints(0, 0, 8, 8);
  check(el.length > 50 && el.length < 81 && elo.length < el.length && el.some(([x, y]) => x === 4 && y === 0) && !el.some(([x, y]) => x === 0 && y === 0), 'an ellipse, filled and outline');
  check(json(S.ellipsePoints(0, 0, 8, 8, true).map(([x, y]) => [8 - x, y]).sort()) === json(el.slice().sort()), 'an ellipse symmetric');
  const w = 8, h = 8, buf = new Uint32Array(64);
  for (let y = 0; y < 8; y++) buf[y * 8 + 4] = 1;                // a wall at x = 4
  check(S.floodPoints(buf, w, h, 0, 0).length === 32, 'flood fill stops at a wall');
  check(S.floodPoints(buf, w, h, 0, 0, [0, 0, 2, 2]).length === 4, 'flood fill kept to a tile');
  const pic = Uint32Array.from({ length: 6 * 4 }, (_, i) => i);
  check(same(S.flipH(S.flipH(pic, 6, 4), 6, 4), pic) && S.flipH(pic, 6, 4)[0] === 5, 'flip horizontal');
  check(same(S.flipV(S.flipV(pic, 6, 4), 6, 4), pic) && S.flipV(pic, 6, 4)[0] === 18, 'flip vertical');
  const r1 = S.rotate90(pic, 6, 4);
  check(r1[0] === 18 && r1[3] === 0, 'a quarter turn clockwise');
  check(same(S.rotate90(S.rotate90(S.rotate90(r1, 4, 6), 6, 4), 4, 6), pic), 'four quarter turns');
  check(same(S.shiftWrap(S.shiftWrap(pic, 6, 4, 2, -1), 6, 4, -2, 1), pic) && S.shiftWrap(pic, 6, 4, 1, 0)[1] === 0 && S.shiftWrap(pic, 6, 4, 1, 0)[0] === 5, 'shift with wrap-around');
  check(json(S.resizeBuffer(Uint32Array.of(1, 2, 3, 4), 2, 2, 3, 1, 9)) === '[1,2,9]', 'resize');
  const sheet = S.sheetOf([Uint32Array.of(1, 2, 3, 4), Uint32Array.of(5, 6, 7, 8), Uint32Array.of(9, 9, 9, 9)], 2, 2, 2, 0);
  check(sheet.w === 4 && sheet.h === 4 && json(sheet.buf) === '[1,2,5,6,3,4,7,8,9,9,0,0,9,9,0,0]', 'a sheet of pieces');
  check(json(S.cutSheet(sheet.buf, 4, 4, 2, 2).slice(0, 3)) === json([[1, 2, 3, 4], [5, 6, 7, 8], [9, 9, 9, 9]]), 'a sheet cut back');
  check(json(S.cutSheet(Uint32Array.of(1, 2, 3), 3, 1, 2, 2, 7)) === '[[1,2,7,7],[3,7,7,7]]', 'part pieces filled');
  const tiles = [new Uint32Array(4), Uint32Array.of(1, 1, 1, 1), new Uint32Array(4), Uint32Array.of(1, 1, 1, 1), Uint32Array.of(2, 2, 2, 2), new Uint32Array(4)];
  const dd = S.dedupeTiles(tiles);
  check(dd.tiles.length === 4 && json(dd.map) === '[0,1,2,1,3,2]', 'duplicate tiles left out, tile 0 kept');
}

// 9. animations
{
  const a = S.newAnim('x', 0, [{ frame: 0, ticks: 2 }, { frame: 1, ticks: 3 }, { frame: 2, ticks: 1 }], S.ANIM_LOOP);
  const seq = (an, n) => Array.from({ length: n }, (_, t) => S.animEntryAt(an, t).entry).join('');
  check(seq(a, 12) === '001112001112', 'loop: entries for their ticks, round and round');
  a.flags = S.ANIM_LOOP | S.ANIM_PINGPONG;
  check(seq(a, 16) === '0011121110011121', 'ping-pong: back and forth, ends shown once a turn');
  a.flags = 0;
  check(seq(a, 9) === '001112222' && S.animEntryAt(a, 100).done, 'no loop: stops on the last entry');
  a.flags = S.ANIM_PINGPONG;
  check(seq(a, 14) === '00111211100000' && S.animEntryAt(a, 100).entry === 0, 'ping-pong without loop: there and back once');
  const p = S.newGraphics();
  p.sprites = [S.newSprite('a', { frames: 3 }), S.newSprite('b', { frames: 2 }), S.newSprite('c', { frames: 4 })];
  p.anims = [S.newAnim('on a', 0, [{ frame: 2, ticks: 1 }]), S.newAnim('on c', 2, [{ frame: 3, ticks: 1 }, { frame: 1, ticks: 2 }]), S.newAnim('on b', 1)];
  const order = S.moveOrder(3, 2, 0);                            // c, a, b
  p.sprites = S.applyOrder(p.sprites, order); S.remapSprites(p, order);
  check(p.sprites.map((s) => s.name).join('') === 'cab' && p.anims.map((x) => x.sprite).join('') === '102', 'sprites reordered, animations follow');
  const del = [0, 2];                                            // delete a (now at 1)
  p.sprites = S.applyOrder(p.sprites, del); S.remapSprites(p, del);
  check(p.anims.length === 2 && p.anims.map((x) => x.name + x.sprite).join() === 'on c0,on b1', 'a sprite deleted with its animations');
  const fo = S.moveOrder(4, 3, 0);                               // frame 3 to the front
  p.sprites[0].frames = S.applyOrder(p.sprites[0].frames, fo); S.remapFrames(p, 0, fo);
  check(json(p.anims[0].entries) === json([{ frame: 0, ticks: 1 }, { frame: 2, ticks: 2 }]), 'frames reordered, entries follow');
  const fd = [1, 2, 3];                                          // delete frame 0
  p.sprites[0].frames = S.applyOrder(p.sprites[0].frames, fd); S.remapFrames(p, 0, fd);
  check(json(p.anims[0].entries) === json([{ frame: 1, ticks: 2 }]), 'a frame deleted, its entries dropped');
  check(S.checkGraphics(p).length === 0 && S.readRgfx(S.writeRgfx(p)).anims.length === 2, 'still a valid file');
  p.anims[0].entries[0].frame = 9;
  check(S.checkGraphics(p).some((m) => /frame 9/.test(m)) && throwsCode(() => S.writeRgfx(p), null, /frame 9/), 'a writer refuses an animation of a missing frame');
}

// 9b. tile animations (TANM)
{
  const dv = (d) => new DataView(d.buffer, d.byteOffset, d.byteLength);
  const nameOf = (d) => new TextDecoder().decode(d.subarray(0, 16)).replace(/\0+$/, '');
  const p = S.newGraphics();
  p.tilesets = [S.newTileSet('ground', { count: 4 }), S.newTileSet('water', { count: 10 })];
  p.tilesets[1].tiles = p.tilesets[1].tiles.map((t, i) => t.map(() => i));
  p.anims = [S.newAnim('walk', 0, [{ frame: 0, ticks: 4 }]),
    S.newTileAnim('waves', 1, 2, [{ tile: 2, ticks: 10 }, { tile: 3, ticks: 10 }, { tile: 4, ticks: 65535 }], S.ANIM_LOOP | S.ANIM_PINGPONG),
    S.newTileAnim('torch', 0, 1, [{ tile: 3, ticks: 5 }], 0)];
  check(S.isTileAnim(p.anims[1]) && !S.isTileAnim(p.anims[0]) && S.checkGraphics(p).length === 0, 'tile animations: a valid graphics file');
  const bytes = S.writeRgfx(p), tags = S.readChunks(bytes, 'RGFX').map((c) => c.tag);
  check(tags.slice(-3).join(' ') === 'ANIM TANM TANM', 'tile animations are TANM chunks, in list order after the sprites');
  const tanm = S.readChunks(bytes, 'RGFX').filter((c) => c.tag === 'TANM')[0].data, tv = dv(tanm);
  check(nameOf(tanm) === 'waves' && tv.getUint16(16, true) === 1 && tanm[18] === 3 && tanm[19] === 0 && tv.getUint16(20, true) === 3 && tv.getUint16(22, true) === 2 && tanm.length === 24 + 12,
    'TANM: name, tile set, flags, count, animated tile, length');
  check(tv.getUint16(24, true) === 2 && tv.getUint16(26, true) === 10 && tv.getUint16(32, true) === 4 && tv.getUint16(34, true) === 65535, 'TANM: entries of tile and ticks');
  const back = S.readRgfx(bytes);
  check(json(back.anims) === json(p.anims), 'tile animations read back the same, between animations of sprites');
  check(json(S.writeRgfx(back)) === json(bytes), 'and write again byte for byte the same');
  const pic = S.animPicture(p, p.anims[1], 12);
  check(pic.tile === 3 && pic.entry === 1 && pic.w === 8 && pic.buf[0] === 3 && pic.asset === p.tilesets[1], 'animPicture: the tile an entry shows');
  check(S.animPicture(p, p.anims[0], 0).frame === 0, 'animPicture: a sprite frame');
  // A reader before tile animations skips TANM as a newer registry chunk: here, a file without them reads as one.
  const tanmEdit = (fn) => S.writeChunks('RGFX', S.readChunks(bytes, 'RGFX').map((c) => {
    if (c.tag !== 'TANM' || nameOf(c.data) !== 'waves') return c;
    const d = c.data.slice(); fn(d, new DataView(d.buffer)); return { tag: c.tag, data: d };
  }));
  check(throwsCode(() => S.readRgfx(tanmEdit((d, v) => v.setUint16(16, 2, true))), 'damaged', /tile set 2/), 'TANM of a tile set the file lacks');
  check(throwsCode(() => S.readRgfx(tanmEdit((d, v) => v.setUint16(22, 0, true))), 'damaged', /animates tile 0/), 'TANM animating tile 0');
  check(throwsCode(() => S.readRgfx(tanmEdit((d, v) => v.setUint16(24, 10, true))), 'damaged', /tile 10 of 10/), 'TANM entry of a tile the set lacks');
  check(throwsCode(() => S.readRgfx(tanmEdit((d, v) => v.setUint16(26, 0, true))), 'damaged', /0 ticks/), 'TANM entry of 0 ticks');
  check(throwsCode(() => S.readRgfx(tanmEdit((d, v) => v.setUint16(20, 2, true))), 'damaged', /length/), 'TANM count not matching its length');
  check(throwsCode(() => S.readRgfx(tanmEdit((d, v) => v.setUint16(20, 0, true))), 'damaged', /entries/), 'TANM of no entries');
  const early = S.writeChunks('RGFX', (() => { const cs = S.readChunks(bytes, 'RGFX'), t = cs.findIndex((c) => c.tag === 'TANM'); const [x] = cs.splice(t, 1); cs.splice(cs.findIndex((c) => c.tag === 'PALT'), 0, x); return cs; })());
  check(throwsCode(() => S.readRgfx(early), 'damaged', /TANM chunk is out of order|PALT chunk is out of order/), 'TANM before the palette is out of order');
  // Keeping them right.
  const q = S.readRgfx(bytes);
  const to = S.moveOrder(2, 1, 0);
  q.tilesets = S.applyOrder(q.tilesets, to); S.remapTileSets(q, to);
  check(q.anims[1].tileSet === 0 && q.anims[2].tileSet === 1 && q.anims[0].sprite === 0, 'tile sets reordered, tile animations follow; sprites\' stay');
  const so = [0]; q.sprites = S.applyOrder(q.sprites, so); S.remapSprites(q, so);
  check(q.anims.length === 3, 'remapping sprites keeps tile animations');
  const dels = [0]; q.tilesets = S.applyOrder(q.tilesets, dels); S.remapTileSets(q, dels);
  check(q.anims.length === 2 && q.anims.map((a) => a.name).join() === 'walk,waves', 'a tile set deleted with its tile animations');
  check(S.remapTiles(q, 0, (t) => (t === 3 ? -1 : t > 3 ? t - 1 : t)) === 0 && json(q.anims[1].entries) === json([{ tile: 2, ticks: 10 }, { tile: 3, ticks: 65535 }]), 'a tile gone: its entries dropped, later tiles follow');
  S.remapTiles(q, 0, (t) => (t === 2 ? -1 : t));
  check(q.anims[1].tile === 3 && json(q.anims[1].entries) === json([{ tile: 3, ticks: 65535 }]), 'the animated tile gone: it becomes the first entry\'s tile');
  check(S.remapTiles(q, 0, () => -1) === 1 && q.anims.length === 1, 'every tile gone: the tile animation is dropped');
  const m8 = S.retileMap(8, 16), m16 = S.retileMap(16, 8);
  check([1, 4, 5, 9].map(m8).join() === '1,1,2,3' && [1, 2, 3].map(m16).join() === '1,5,9' && S.retileMap(8, 8)(7) === 7, 'retileMap: tile numbers when tiles are joined or cut');
  const r = S.readRgfx(bytes);
  r.anims[1].entries[0].tile = 0;
  check(S.checkGraphics(r).some((m) => /entry 0 shows tile 0/.test(m)) && throwsCode(() => S.writeRgfx(r), null, /tile 0/), 'a writer refuses a tile animation showing tile 0');
}

// 10. pictures and assets
{
  const p = S.newGraphics(), bank = p.banks[0];
  const w = 20, h = 12, idx = Uint8Array.from({ length: w * h }, (_, i) => (i % 7 ? 1 + (i * 13) % 255 : 0));
  const palette = Uint32Array.from(bank); palette[0] = 0;
  const pic = S.decodePng(S.encodePng({ width: w, height: h, indices: idx, palette }));
  const tiles = S.pictureTiles(pic, 8, 2, bank);
  check(tiles.length === 3 * 2 && tiles[0][1] === idx[1] && tiles[4][8 * 3 + 5] === idx[(8 + 3) * w + 8 + 5] && tiles[2][7] === 0, 'a palette PNG of the bank: tiles keep its colour numbers');
  const t = S.newTileSet('imp', { count: 1 }); t.tiles = t.tiles.concat(tiles);
  const back = S.decodePng(S.sheetPng(p, t, S.tileSheet(t, 7)));
  const backTiles = S.pictureTiles(back, 8, 2, bank);
  check(back.colourType === 3 && back.width === 56 && backTiles.length === 7 && t.tiles.every((x, k) => same(backTiles[k], x)),
    'a tile sheet PNG read back to the same tiles');
  for (const format of [0, 1]) {
    const s = S.newSprite('s', { w: 6, h: 5, format, frames: 3 });
    s.frames.forEach((f, k) => f.forEach((_, i) => { f[i] = format ? ((i % 4 ? 0xFF : 0) << 24 | k * 0x111111 + i * 0x010203) >>> 0 : S.argbToRgb565((0xFF000000 | i * 0x0A0B0C + k * 40) >>> 0); }));
    const sp = S.decodePng(S.sheetPng(p, s, S.frameSheet(s)));
    const frames = S.pictureFrames(sp, 6, 5, format, null);
    check(sp.width === 18 && frames.length === 3 && frames.every((f, k) => same(f, s.frames[k].map((v) => (format === 1 && !(v >>> 24) ? 0 : v)))), `${S.FORMAT_NAMES[format]} sprite sheet PNG read back to the same frames`);
  }
  const s = S.newSprite('c', { w: 4, h: 4, format: 2, frames: 2 });
  s.frames[0].set([1, 2, 3, 16, 17, 100, 233, 0]);
  const before = S.toArgb(2, s.frames[0], bank);
  S.convertAsset(p, s, 1, 0);
  check(s.format === 1 && same(s.frames[0], before), 'INDEXED8 sprite to ARGB8888: the same colours');
  S.convertAsset(p, s, 2, 0);
  check(s.format === 2 && same(S.toArgb(2, s.frames[0], bank), before), 'and back to INDEXED8: the same colours');
  S.convertAsset(p, s, 0, 0);
  check(s.format === 0 && s.frames[0][7] === 0xF81F && s.frames[1][0] === 0xF81F, 'to RGB565: transparent as magenta');
  const true24 = { width: 4, height: 1, argb: Uint32Array.of(0xFFFF0000, 0xFFFE0101, 0x00000000, 0xFF0000FF) };
  const q = S.pictureValues(true24, 2, bank);
  check(bank[q[0]] === 0xFFFF0000 && bank[q[1]] === 0xFFFF0000 && q[2] === 0 && bank[q[3]] === 0xFF0000FF, 'a true-colour picture quantised to the bank');
}

// 11. the converters
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sprites-test-'));
  const run = (script, args) => execFileSync(process.execPath, [path.join(ROOT, 'converters', script), ...args], { encoding: 'utf8' });
  try {
    // a 32 x 16 RGBA picture: four 8 x 8 tiles of each half, two of them the same, one empty
    const w = 32, h = 16, argb = new Uint32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const tx = x >> 3, ty = y >> 3, k = ty * 4 + tx;
      argb[y * w + x] = k === 3 ? 0 : k === 5 ? argb[y * w + x - 8 * w] : (0xFF000000 | (x & 7) * 32 << 16 | (y & 3) * 64 << 8 | (k * 30)) >>> 0;
    }
    const pngFile = path.join(tmp, 'pic.png');
    fs.writeFileSync(pngFile, S.encodePng({ width: w, height: h, argb }));
    const out1 = path.join(tmp, 'tiles.rgfx');
    run('png2rgfx.js', [pngFile, '-o', out1, '--tile', '8', '--name', 'Test tiles', '--licn', 'CC0-1.0']);
    const p1 = S.readRgfx(fs.readFileSync(out1));
    const t1 = p1.tilesets[0];
    check(p1.name === 'Test tiles' && p1.licn === 'CC0-1.0' && t1.tiles.length === 9 && t1.format === 2 && t1.tiles[0].every((v) => v === 0),
      'png2rgfx --tile 8: tile 0 empty, then the picture\'s 8 tiles');
    check(t1.tiles.every((tile, k) => k === 0 || tile.every((v, i) => {
      const pk = k - 1, x = (pk % 4) * 8 + i % 8, y = (pk >> 2) * 8 + (i >> 3);
      return S.valueToArgb(2, v, p1.banks[0]) === argb[y * w + x];
    })), 'png2rgfx: the bank made from the picture\'s colours, every pixel exact');
    run('png2rgfx.js', [pngFile, '-o', out1, '--tile', '8', '--dedupe', '--skip-empty', '--format', 'rgb565']);
    const t2 = S.readRgfx(fs.readFileSync(out1)).tilesets[0];
    check(t2.tiles.length === 1 + 6 && t2.format === 0 && S.readRgfx(fs.readFileSync(out1)).banks.length === 0, 'png2rgfx --dedupe --skip-empty --format rgb565');
    const out2 = path.join(tmp, 'sprite.rgfx');
    const msg = run('png2rgfx.js', [pngFile, '-o', out2, '--sprite', '16x16', '--format', 'argb', '--origin', '8,15', '--asset', 'hero']);
    const s2 = S.readRgfx(fs.readFileSync(out2)).sprites[0];
    check(s2.name === 'hero' && s2.w === 16 && s2.frames.length === 2 && s2.ox === 8 && s2.oy === 15 && s2.frames[1][0] === argb[16] && /2 frames/.test(msg),
      'png2rgfx --sprite 16x16 --format argb --origin');
    run('png2rgfx.js', [pngFile, '--into', out2, '--tile', '16', '--bank', '0', '--dither', '--asset', 'big']);
    const p3 = S.readRgfx(fs.readFileSync(out2));
    check(p3.sprites.length === 1 && p3.tilesets.length === 1 && p3.tilesets[0].size === 16 && p3.tilesets[0].tiles.length === 3 && p3.banks.length === 1,
      'png2rgfx --into: a tile set added to a file');
    const dir = path.join(tmp, 'pngs');
    const listing = run('rgfx2png.js', [out2, '--list']);
    check(/sprite 0 "hero": 2 frames of 16 x 16, ARGB8888, origin 8,15/.test(listing) && /tile set 0 "big": 3 tiles of 16 x 16, INDEXED8, bank 0/.test(listing), 'rgfx2png --list');
    run('rgfx2png.js', [out2, '-o', dir, '--raw']);
    const files = fs.readdirSync(dir).sort();
    check(json(files) === json(['0-sprite-hero.bin', '0-sprite-hero.png', '0-tiles-big.bin', '0-tiles-big.png', 'palettes.bin']), 'rgfx2png -o --raw: ' + files.join(' '));
    const sheet = S.decodePng(fs.readFileSync(path.join(dir, '0-sprite-hero.png')));
    check(sheet.width === 32 && sheet.height === 16 && same(sheet.argb, argb), 'rgfx2png: the sprite sheet is the picture again');
    check(same(fs.readFileSync(path.join(dir, '0-tiles-big.bin')), S.tilesetBytes(p3.tilesets[0])) && same(fs.readFileSync(path.join(dir, 'palettes.bin')), S.paletteBytes(p3)),
      'rgfx2png --raw: tile set and palette bytes');
    // a palette PNG from rgfx2png goes back to the same colour numbers
    run('png2rgfx.js', [path.join(dir, '0-tiles-big.png'), '--into', out2, '--tile', '16', '--asset', 'again']);
    const p4 = S.readRgfx(fs.readFileSync(out2));
    check(p4.tilesets[1].tiles.length === 4 && p3.tilesets[0].tiles.every((t, k) => same(p4.tilesets[1].tiles[k + 1], t)), 'rgfx2png then png2rgfx: the same tiles (after a new empty tile 0)');
    let refused = false;
    try { execFileSync(process.execPath, [path.join(ROOT, 'converters', 'png2rgfx.js'), pngFile, '--tile', '12'], { stdio: 'pipe' }); } catch (e) { refused = /8 or 16/.test(e.stderr); }
    check(refused, 'png2rgfx refuses --tile 12');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// 12. the page's copy of the library
{
  const box = { globalThis: null, TextDecoder, TextEncoder };   // what a page has
  box.globalThis = box;
  vm.runInNewContext(bundle(), box);
  const B = box.SPRITES;
  check(B && json(Object.keys(B).sort()) === json(Object.keys(S).sort()), 'bundle: the same names as the modules');
  const p = bigGraphics();
  check(same(B.writeRgfx(p), S.writeRgfx(p)), 'bundle: writes a file byte for byte as the modules do');
  const pic = { width: 3, height: 2, argb: Uint32Array.of(1, 0xFF000000, 0xFFFFFFFF, 0x80808080, 5, 6) };
  check(same(B.encodePng(pic), S.encodePng(pic)), 'bundle: writes a PNG as the modules do');
}

console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
