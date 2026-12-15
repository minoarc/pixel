#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Write the pictures of a Minoarc graphics file (.rgfx) as PNGs, with the
// same code the editor exports with (src/):
//
//     node converters/rgfx2png.js file.rgfx [-o DIR] [--cols N] [--raw] [--list]
//
//   - Each tile set as one sheet, 16 tiles a row (--cols N), tile 0 included;
//     each sprite as its frames side by side (or --cols N a row). INDEXED8
//     pictures are palette PNGs of their bank (index 0 transparent), so
//     png2rgfx.js reads them back to the same colour numbers; RGB565 and
//     ARGB8888 ones are RGBA PNGs.
//   - Files are named DIR/<number>-tiles-<name>.png and
//     DIR/<number>-sprite-<name>.png; DIR defaults to the file's name
//     without .rgfx.
//   - --raw also writes the pixel data as the video driver reads it:
//     <...>.bin for each tile set and sprite, and palettes.bin (the PALT
//     banks, 1024 bytes a bank).
//   - --list prints what the file holds and writes nothing.

import fs from 'fs';
import path from 'path';
import S from '../src/index.js';

const USAGE = 'usage: node converters/rgfx2png.js file.rgfx [-o DIR] [--cols N] [--raw] [--list]';

function die(msg) { console.error('rgfx2png: ' + msg); process.exit(1); }

const safe = (name) => (name || 'unnamed').replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '') || 'unnamed';

function main(argv) {
  const opt = {};
  let input = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], val = () => { if (i + 1 >= argv.length) die(`${a} needs a value`); return argv[++i]; };
    if (a === '-h' || a === '--help') { console.log(USAGE); return; }
    else if (a === '-o' || a === '--output') opt.output = val();
    else if (a === '--cols') { opt.cols = +val(); if (!(opt.cols >= 1)) die('--cols: 1 or more'); }
    else if (a === '--raw') opt.raw = true;
    else if (a === '--list') opt.list = true;
    else if (a.startsWith('-')) die(`unknown option ${a}\n${USAGE}`);
    else if (input === null) input = a;
    else die(USAGE);
  }
  if (input === null) die(USAGE);
  let p;
  try { p = S.readRgfx(fs.readFileSync(input)); } catch (e) { die(`${input}: ${e.message}`); }
  if (opt.list) {
    console.log(`${p.name}${p.auth ? ' by ' + p.auth : ''}${p.licn ? ' (' + p.licn + ')' : ''}`);
    if (p.banks.length) console.log(`palette: banks ${p.palFirst}-${p.palFirst + p.banks.length - 1}`);
    p.tilesets.forEach((t, i) => console.log(`tile set ${i} "${t.name}": ${t.tiles.length} tiles of ${t.size} x ${t.size}, ${S.FORMAT_NAMES[t.format]}${t.format === S.VFMT_INDEXED8 ? ', bank ' + t.bank : ''}`));
    p.sprites.forEach((s, i) => console.log(`sprite ${i} "${s.name}": ${s.frames.length} frames of ${s.w} x ${s.h}, ${S.FORMAT_NAMES[s.format]}${s.format === S.VFMT_INDEXED8 ? ', bank ' + s.bank : ''}, origin ${s.ox},${s.oy}`));
    p.anims.forEach((a, i) => console.log(`animation ${i} "${a.name}": sprite ${a.sprite}, ${a.entries.map((e) => `${e.frame}x${e.ticks}`).join(' ')}${a.flags & S.ANIM_LOOP ? ', loops' : ''}${a.flags & S.ANIM_PINGPONG ? ', ping-pong' : ''}`));
    return;
  }
  const dir = opt.output || path.join(path.dirname(input), path.basename(input, path.extname(input)));
  fs.mkdirSync(dir, { recursive: true });
  const written = [];
  const write = (file, bytes) => { fs.writeFileSync(path.join(dir, file), bytes); written.push(file); };
  p.tilesets.forEach((t, i) => {
    const base = `${i}-tiles-${safe(t.name)}`;
    write(base + '.png', S.sheetPng(p, t, S.tileSheet(t, opt.cols || S.TILE_SHEET_COLS)));
    if (opt.raw) write(base + '.bin', S.tilesetBytes(t));
  });
  p.sprites.forEach((s, i) => {
    const base = `${i}-sprite-${safe(s.name)}`;
    write(base + '.png', S.sheetPng(p, s, S.frameSheet(s, opt.cols || s.frames.length)));
    if (opt.raw) write(base + '.bin', S.spriteBytes(s));
  });
  if (opt.raw && p.banks.length) write('palettes.bin', S.paletteBytes(p));
  console.log(`${dir}: ${written.join(', ') || 'nothing to write'}`);
}

main(process.argv.slice(2));
