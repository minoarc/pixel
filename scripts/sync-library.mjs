#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Copy the shared Minoarc library files this page uses into lib/:
//
//     node scripts/sync-library.mjs [library dir]     (npm run sync-library)
//
// The shared library folder (default ../library/src, beside this repository) is
// where these files are edited, in its core/ (no browser API) and browser/ parts; lib/ holds byte-for-byte copies so the page
// builds on its own. test/store.test.mjs checks the copies when the
// library folder is there.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const FILES = ['browser/minoarc-store.js', 'browser/minoarc-picker.js', 'core/chunks.mjs', 'core/deflate.mjs', 'core/png.mjs', 'core/webmcp.mjs', 'core/base64.mjs', 'browser/minoarc-files.js', 'core/kinds.mjs', 'browser/minoarc-theme.css', 'core/text.mjs', 'core/tools.mjs', 'core/mcp.mjs', 'node/root-files.mjs'];   // in the library's src/; lib/ keeps them flat
export const libName = (f) => path.basename(f);
export const LIBRARY = path.resolve(ROOT, '..', 'library', 'src');

const direct = (() => { try { return fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (direct) {
  const from = path.resolve(process.argv[2] || LIBRARY);
  fs.mkdirSync(path.join(ROOT, 'lib'), { recursive: true });
  for (const f of FILES) {
    const src = path.join(from, f), dst = path.join(ROOT, 'lib', libName(f));
    if (!fs.existsSync(src)) { console.error(`scripts/sync-library.mjs: ${src} is missing`); process.exit(1); }
    const same = fs.existsSync(dst) && Buffer.compare(fs.readFileSync(src), fs.readFileSync(dst)) === 0;
    if (!same) fs.copyFileSync(src, dst);
    console.log(`lib/${libName(f)}: ${same ? 'already the same' : 'copied'} from ${f}`);
  }
}
