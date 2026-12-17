#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Build the editor as one self-contained page that opens straight from disk
// (where browsers load no module files) or from any static host:
//
//     node scripts/build.mjs [out dir]        (npm run build)
//
// dist/index.html is page/index.html with the graphics library, the shared
// project store (lib/minoarc-store.js, a copy kept by scripts/sync-library.mjs),
// the project picker and the disk helpers (lib/minoarc-picker.js,
// lib/minoarc-files.js) and the editor (page/app.js) inlined; docs/api.md and the README's tool list are
// written from the tool table (scripts/api-doc.mjs).
// The library is src/, ES modules, with lib/*.mjs from minoarc/library:
// bundle() (lib/build-tools.mjs) joins them, in the order index.js imports them, into one script
// that sets globalThis.PIXELS. The modules keep to a form this can join without
// a bundler: one-line `import { ... } from './x.js'` (or '../lib/x.mjs'; a lib
// file may import a lib file beside it, './y.mjs', when index.js imports that
// one too), and `export` only in front of top-level declarations (names
// unique across them).

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { API_MD, README, apiDoc, readmeWith } from './api-doc.mjs';
import { MINOARC_FAVICON, MINOARC_LOGO_SVG } from '../lib/brand.mjs';
import { bundle as joinModules, fillPage } from '../lib/build-tools.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));   // scripts/ is one below the root

// src/ (and lib/*.mjs) as one classic script (lib/build-tools.mjs).
export const bundle = () => joinModules(ROOT, 'PIXELS');
const page = (file, fills) => fillPage(ROOT, file, fills);

// The whole page, as dist/index.html holds it.
export const pageHtml = () => page('page/index.html', [['/*PIXELS_JS*/', bundle()],
  ['<!--MINOARC_FAVICON-->', MINOARC_FAVICON, 'html'], ['<!--MINOARC_LOGO-->', MINOARC_LOGO_SVG, 'html'],
  ['/*MINOARC_STORE*/', fs.readFileSync(path.join(ROOT, 'lib', 'minoarc-store.js'), 'utf8')],
  ['/*MINOARC_PICKER*/', fs.readFileSync(path.join(ROOT, 'lib', 'minoarc-picker.js'), 'utf8')],
  ['/*MINOARC_FILES*/', fs.readFileSync(path.join(ROOT, 'lib', 'minoarc-files.js'), 'utf8')],
  ['/*MINOARC_PAGE*/', fs.readFileSync(path.join(ROOT, 'lib', 'minoarc-page.js'), 'utf8')],
  ['/*MINOARC_THEME*/', fs.readFileSync(path.join(ROOT, 'lib', 'minoarc-theme.css'), 'utf8')],
  ['/*APP_JS*/', fs.readFileSync(path.join(ROOT, 'page', 'app.js'), 'utf8')]]);

function main() {
  const out = process.argv[2] || path.join(ROOT, 'dist');
  const html = pageHtml();
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'index.html'), html);
  // docs/api.md and the README's tool list, from the same tool table
  fs.mkdirSync(path.dirname(API_MD), { recursive: true });
  fs.writeFileSync(API_MD, apiDoc());
  fs.writeFileSync(README, readmeWith(fs.readFileSync(README, 'utf8')));
  console.log(`${path.join(out, 'index.html')}: ${Buffer.byteLength(html)} bytes`);
}

const direct = (() => { try { return fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (direct) {
  try { main(); } catch (e) { console.error('scripts/build.mjs: ' + e.message); process.exit(1); }
}
