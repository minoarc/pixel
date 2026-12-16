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
// bundle() joins them, in the order index.js imports them, into one script
// that sets globalThis.PIXELS. The modules keep to a form this can join without
// a bundler: one-line `import { ... } from './x.js'` (or '../lib/x.mjs'; a lib
// file may import a lib file beside it, './y.mjs', when index.js imports that
// one too), and `export` only in front of top-level declarations (names
// unique across them).

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { API_MD, README, apiDoc, readmeWith } from './api-doc.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));   // scripts/ is one below the root
const SRC = path.join(ROOT, 'src');
const IMPORT = /^import \{[^}]*\} from '(\.\/[\w-]+\.js|\.\.\/lib\/[\w-]+\.mjs)';$/;
const LIB_IMPORT = /^import \{[^}]*\} from '\.\/([\w-]+\.mjs)';$/;     // in lib/: a lib file beside it

// src/ (and lib/*.mjs) as one classic script: the modules in the order index.js imports them, then index.js.
export function bundle() {
  const index = fs.readFileSync(path.join(SRC, 'index.js'), 'utf8');
  const order = [...index.matchAll(/^import \{[^}]*\} from '(\.\/[\w-]+\.js|\.\.\/lib\/[\w-]+\.mjs)';$/gm)]
    .map((m) => m[1].startsWith('./') ? 'src/' + m[1].slice(2) : m[1].slice(3)).concat('src/index.js');
  const parts = order.map((name) => {
    const text = fs.readFileSync(path.join(ROOT, name), 'utf8');
    const joined = (l) => IMPORT.test(l) || (name.startsWith('lib/') && LIB_IMPORT.test(l));
    for (const line of text.split('\n')) {
      const sib = name.startsWith('lib/') && line.match(LIB_IMPORT);
      if (sib && !order.includes('lib/' + sib[1])) throw new Error(`${name} imports lib/${sib[1]}, which src/index.js must import too`);
      if (/^\s*(import|export)\b/.test(line) && !joined(line) &&
          !/^export (function|const|let|class) /.test(line) && line !== 'export default PIXELS;')
        throw new Error(`${name}: "${line.trim()}" is not a form scripts/build.mjs can join`);
    }
    const body = text.split('\n')
      .filter((l) => !joined(l) && l !== 'export default PIXELS;')
      .map((l) => l.replace(/^export (function|const|let|class) /, '$1 '))
      .join('\n');
    return `// ---- ${name}\n${body}`;
  });
  return `(function () {\n'use strict';\n${parts.join('\n')}\nglobalThis.PIXELS = PIXELS;\n})();\n`;
}

// The page with its placeholders filled; </ is written <\/ so nothing ends the script early.
function page(file, fills) {
  let html = fs.readFileSync(path.join(ROOT, file), 'utf8');
  for (const [marker, value] of fills) {
    if (html.split(marker).length !== 2) throw new Error(`${file} must hold ${marker} once`);
    html = html.replace(marker, () => value.replace(/<\//g, '<\\/'));
  }
  return html;
}

// The whole page, as dist/index.html holds it.
export const pageHtml = () => page('page/index.html', [['/*PIXELS_JS*/', bundle()],
  ['/*MINOARC_STORE*/', fs.readFileSync(path.join(ROOT, 'lib', 'minoarc-store.js'), 'utf8')],
  ['/*MINOARC_PICKER*/', fs.readFileSync(path.join(ROOT, 'lib', 'minoarc-picker.js'), 'utf8')],
  ['/*MINOARC_FILES*/', fs.readFileSync(path.join(ROOT, 'lib', 'minoarc-files.js'), 'utf8')],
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
