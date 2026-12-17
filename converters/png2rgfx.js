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
import { parseArgs, TEXT_OPTIONS } from '../lib/cli.mjs';

const USAGE = 'usage: node converters/png2rgfx.js picture.png [-o out.rgfx] [--tile 8|16 | --sprite WxH]\n' +
  '       [--format indexed|rgb565|argb] [--bank N] [--dither] [--name TEXT] [--asset NAME] [--into FILE.rgfx]\n' +
  '       [--frames N] [--origin X,Y] [--dedupe] [--skip-empty] [--auth TEXT] [--licn TEXT] [--desc TEXT]';
const FORMATS = { indexed: S.VFMT_INDEXED8, rgb565: S.VFMT_RGB565, argb: S.VFMT_ARGB8888 };

function die(msg) { console.error('png2rgfx: ' + msg); process.exit(1); }

function main(argv) {
  const fail = (msg) => { throw new Error(msg); };
  const args = parseArgs(argv, { usage: USAGE, defaults: { format: 'indexed', bank: 0 }, options: {
    ...TEXT_OPTIONS, '--asset': 'text', '--into': 'text',
    '--dither': 'flag', '--dedupe': 'flag', '--skip-empty': 'flag',
    '--tile': (v) => (+v === 8 || +v === 16 ? +v : fail('--tile: 8 or 16')),
    '--sprite': (v) => {
      const m = /^(\d+)x(\d+)$/i.exec(v);
      if (!m || +m[1] < 1 || +m[1] > 256 || +m[2] < 1 || +m[2] > 256) fail('--sprite: WxH, each 1-256');
      return [+m[1], +m[2]];
    },
    '--format': (v) => (v in FORMATS ? v : fail('--format: indexed, rgb565 or argb')),
    '--bank': (v) => (Number.isInteger(+v) && +v >= 0 && +v < 16 ? +v : fail('--bank: 0-15')),
    '--frames': (v) => (+v >= 1 ? +v : fail('--frames: 1 or more')),
    '--origin': (v) => {
      const m = /^(-?\d+),(-?\d+)$/.exec(v);
      if (!m) fail('--origin: X,Y');
      return [+m[1], +m[2]];
    },
  } });
  if (args.help) { console.log(USAGE); return; }
  const { input, opt } = args;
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

try { main(process.argv.slice(2)); } catch (e) { die(e.message); }
