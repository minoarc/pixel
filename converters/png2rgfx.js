#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Convert a PNG into a Minoarc graphics file (.rgfx, the minoarc
// repository's docs/graphics-format.md): an image whose frames are cut from
// the picture, as tiles or as a sprite's frames, with the same code the
// editor imports pictures with (src/):
//
//     node converters/png2rgfx.js picture.png [-o out.rgfx] [--tile 8|16 | --sprite WxH]
//          [--format indexed|rgb565|argb] [--bank N] [--dither] [--name TEXT]
//          [--asset NAME] [--into FILE.rgfx] [--frames N] [--origin X,Y]
//          [--dedupe] [--skip-empty] [--auth TEXT] [--licn TEXT] [--desc TEXT]
//
// How it converts:
//   - --tile 8 or 16 (the default, 8): an image of 8 x 8 or 16 x 16 tiles.
//     Frame 0 is left empty (as tiles it is the empty tile a tile map never
//     draws), then the picture's tiles left to right, top to bottom; a part
//     tile at the edge is filled with transparent pixels.
//   - --sprite WxH: an image of W x H frames cut from the picture in the
//     same order; --frames N keeps the first N, --origin X,Y sets the hot spot.
//   - Either way, --dedupe leaves out repeated frames and --skip-empty wholly
//     transparent ones. A game decides how it uses the image: an 8 x 8 or
//     16 x 16 image works as tiles and as a sprite alike.
//   - --format indexed (the default): INDEXED8 on palette bank N (--bank,
//     default 0). The bank is made from the picture's colours (a palette
//     PNG's own palette first; more than 255 colours are reduced by median
//     cut), or with --into, the file's bank N is used if it has one, the
//     picture quantised to it (--dither: Floyd-Steinberg). rgb565 and argb
//     store the colours directly; alpha below 128 is transparent, and
//     RGB565 uses magenta (0xF81F) for it.
//   - --into FILE.rgfx adds the image to that file instead of making a new
//     one (written to -o, or back to FILE).

import fs from 'fs';
import path from 'path';
import S from '../src/index.js';

const USAGE = 'usage: node converters/png2rgfx.js picture.png [-o out.rgfx] [--tile 8|16 | --sprite WxH]\n' +
  '       [--format indexed|rgb565|argb] [--bank N] [--dither] [--name TEXT] [--asset NAME] [--into FILE.rgfx]\n' +
  '       [--frames N] [--origin X,Y] [--dedupe] [--skip-empty] [--auth TEXT] [--licn TEXT] [--desc TEXT]';
const FORMATS = { indexed: S.VFMT_INDEXED8, rgb565: S.VFMT_RGB565, argb: S.VFMT_ARGB8888 };

function die(msg) { console.error('png2rgfx: ' + msg); process.exit(1); }

function main(argv) {
  const opt = { format: 'indexed', bank: 0 };
  let input = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], val = () => { if (i + 1 >= argv.length) die(`${a} needs a value`); return argv[++i]; };
    if (a === '-h' || a === '--help') { console.log(USAGE); return; }
    else if (a === '-o' || a === '--output') opt.output = val();
    else if (a === '--tile') { opt.tile = +val(); if (opt.tile !== 8 && opt.tile !== 16) die('--tile: 8 or 16'); }
    else if (a === '--sprite') {
      const m = /^(\d+)x(\d+)$/i.exec(val());
      if (!m || +m[1] < 1 || +m[1] > 256 || +m[2] < 1 || +m[2] > 256) die('--sprite: WxH, each 1-256');
      opt.sprite = [+m[1], +m[2]];
    } else if (a === '--format') { opt.format = val(); if (!(opt.format in FORMATS)) die('--format: indexed, rgb565 or argb'); }
    else if (a === '--bank') { opt.bank = +val(); if (!(Number.isInteger(opt.bank) && opt.bank >= 0 && opt.bank < 16)) die('--bank: 0-15'); }
    else if (a === '--frames') { opt.frames = +val(); if (!(opt.frames >= 1)) die('--frames: 1 or more'); }
    else if (a === '--origin') {
      const m = /^(-?\d+),(-?\d+)$/.exec(val());
      if (!m) die('--origin: X,Y');
      opt.origin = [+m[1], +m[2]];
    } else if (a === '--dither') opt.dither = true;
    else if (a === '--dedupe') opt.dedupe = true;
    else if (a === '--skip-empty') opt.skipEmpty = true;
    else if (a === '--into') opt.into = val();
    else if (['--name', '--asset', '--auth', '--licn', '--desc'].includes(a)) opt[a.slice(2)] = val();
    else if (a.startsWith('-')) die(`unknown option ${a}\n${USAGE}`);
    else if (input === null) input = a;
    else die(USAGE);
  }
  if (input === null) die(USAGE);
  if (opt.tile && opt.sprite) die('--tile and --sprite: one or the other');

  let pic;
  try { pic = S.decodePng(fs.readFileSync(input)); } catch (e) { die(`${input}: ${e.message}`); }
  let p;
  if (opt.into) {
    try { p = S.readRgfx(fs.readFileSync(opt.into)); } catch (e) { die(`${opt.into}: ${e.message}`); }
  } else {
    p = S.newGraphics();
    p.banks = []; p.images = [];
    p.name = opt.name || path.basename(input, path.extname(input));
  }
  if (opt.into && opt.name) p.name = opt.name;
  for (const k of ['auth', 'licn', 'desc']) if (opt[k] !== undefined) p[k] = opt[k];

  const format = FORMATS[opt.format];
  let bank = null;
  if (format === S.VFMT_INDEXED8) {
    bank = S.bankColours(p, opt.bank);
    if (!bank) {
      bank = S.makePalette(pic.argb, { order: pic.palette ? Array.from(pic.palette) : [] });
      if (!p.banks.length) { p.palFirst = opt.bank; p.banks = [bank]; }
      else if (opt.bank === p.palFirst + p.banks.length) p.banks.push(bank);
      else if (opt.bank === p.palFirst - 1) { p.palFirst--; p.banks.unshift(bank); }
      else die(`--bank ${opt.bank}: the file's banks are ${p.palFirst}-${p.palFirst + p.banks.length - 1}; a new bank must join them`);
    }
  }
  const name = opt.asset || path.basename(input, path.extname(input));
  const sprite = !!opt.sprite, [w, h] = sprite ? opt.sprite : [opt.tile || 8, opt.tile || 8];
  const img = S.newImage(name, { w, h, format, bank: format === S.VFMT_INDEXED8 ? opt.bank : 0 });
  const pieces = S.pictureFrames(pic, w, h, format, bank, { dither: opt.dither, skipEmpty: opt.skipEmpty, max: sprite ? Math.min(opt.frames || 65535, 65535) : 65535 });
  img.frames = sprite ? pieces : [img.frames[0], ...pieces];
  if (!img.frames.length) die('every frame is empty');
  if (opt.dedupe) img.frames = S.dedupeFrames(img.frames).frames;
  if (img.frames.length > S.MAX_FRAMES) die(`${img.frames.length} frames; an image holds 65535 at most`);
  if (opt.origin) [img.ox, img.oy] = opt.origin;
  p.images.push(img);
  const n = img.frames.length;
  const what = `image ${p.images.length - 1} "${S.fitName(name)}": ${n} ${sprite ? 'frame' : 'tile'}${n === 1 ? '' : 's'} of ${w} x ${h}${sprite ? '' : ' (tile 0 empty)'}`;
  const out = opt.output || opt.into || path.join(path.dirname(input), path.basename(input, path.extname(input)) + '.rgfx');
  let bytes;
  try { bytes = S.writeRgfx(p); } catch (e) { die(e.message); }
  fs.writeFileSync(out, bytes);
  console.log(`${out}: ${what}, ${S.FORMAT_NAMES[format]}${bank ? `, bank ${opt.bank}` : ''} (${bytes.length} bytes)`);
}

main(process.argv.slice(2));
