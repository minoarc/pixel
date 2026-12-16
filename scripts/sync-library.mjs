#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Copy the shared Minoarc library files this page uses into lib/:
//
//     node scripts/sync-library.mjs [library dir]     (npm run sync-library)
//
// The shared library folder (default ../library/src, beside this repository) is
// where these files are edited; lib/ holds byte-for-byte copies so the page
// builds on its own. test/store.test.mjs checks the copies when the
// library folder is there.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const FILES = ['minoarc-store.js', 'minoarc-picker.js', 'chunks.mjs', 'deflate.mjs', 'png.mjs', 'webmcp.mjs', 'base64.mjs', 'minoarc-files.js', 'kinds.mjs', 'minoarc-theme.css', 'text.mjs'];
export const LIBRARY = path.resolve(ROOT, '..', 'library', 'src');

const direct = (() => { try { return fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (direct) {
  const from = path.resolve(process.argv[2] || LIBRARY);
  fs.mkdirSync(path.join(ROOT, 'lib'), { recursive: true });
  for (const f of FILES) {
    const src = path.join(from, f), dst = path.join(ROOT, 'lib', f);
    if (!fs.existsSync(src)) { console.error(`scripts/sync-library.mjs: ${src} is missing`); process.exit(1); }
    const same = fs.existsSync(dst) && Buffer.compare(fs.readFileSync(src), fs.readFileSync(dst)) === 0;
    if (!same) fs.copyFileSync(src, dst);
    console.log(`lib/${f}: ${same ? 'already the same' : 'copied'}`);
  }
}
