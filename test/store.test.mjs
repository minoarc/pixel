// SPDX-License-Identifier: GPL-3.0-only
// Tests for the shared project store, run by `npm test`, with Node:
//   1. lib/ holds byte-for-byte copies of the shared library's files, when
//      the library folder (../library/src, its core/ and browser/) is there; CI has no such folder,
//      so there this check is skipped and says so;
//   2. the store copy loads as a classic script and offers what the page uses;
//   3. the built page holds the store and the project picker, ahead of the editor.

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { FILES, LIBRARY } = await import('../scripts/sync-library.mjs');
const { compareLibrary } = await import('../lib/build-tools.mjs');
let checks = 0, failed = 0;
function check(ok, what) { checks++; if (!ok) { failed++; console.error('FAIL ' + what); } }

// ---------------------------------------------------------------- 1. the copies
if (fs.existsSync(LIBRARY)) {
  for (const r of compareLibrary(ROOT, LIBRARY, FILES))
    check(r.same, r.stray ? `${r.lib} is not one of the library files in scripts/sync-library.mjs` : `${r.lib} is the shared library's ${r.file} byte for byte (npm run sync-library)`);
} else console.log(`skipped: the shared library is not at ${LIBRARY}, so lib/ is not compared with it`);

// ---------------------------------------------------------------- 2. the store loads
{
  const box = { crypto: globalThis.crypto };
  box.globalThis = box;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'lib', 'minoarc-store.js'), 'utf8'), box);
  const M = box.MinoarcStore;
  check(!!M, 'the store sets globalThis.MinoarcStore');
  for (const k of ['open', 'newId', 'persist', 'listen', 'tell', 'listProjects', 'getProject', 'newProject',
    'listFiles', 'getFile', 'putFile', 'deleteFile', 'countFiles'])
    check(M && typeof M[k] === 'function', `the store has ${k}`);
  check(M && M.DB_NAME === 'minoarc' && M.DB_VERSION === 1, 'the store opens the database minoarc, version 1');
}

// ---------------------------------------------------------------- 2b. the picker loads
{
  const box = {};
  box.globalThis = box;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'lib', 'minoarc-picker.js'), 'utf8'), box);
  const P = box.MinoarcPicker;
  check(!!P && typeof P.ask === 'function' && typeof P.texts === 'function', 'the picker sets globalThis.MinoarcPicker with ask and texts');
  const t = P && P.texts({ projects: [{ id: 'a', name: 'A', updated: 0 }], counts: [{ graphics: 2 }], kind: 'graphics', one: 'graphics file', many: 'graphics files', date: () => 'd' });
  check(t && t.items[0].meta === '2 graphics files · d', 'the picker counts graphics files');
}

// ---------------------------------------------------------------- 2c. the disk helpers load
{
  const box = {};
  box.globalThis = box;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'lib', 'minoarc-files.js'), 'utf8'), box);
  const F = box.MinoarcFiles;
  check(!!F && ['save', 'open', 'download', 'onDrop'].every((k) => typeof F[k] === 'function'), 'the disk helpers set globalThis.MinoarcFiles with save, open, download and onDrop');
}

// ---------------------------------------------------------------- 3. the build
{
  const { pageHtml } = await import('../scripts/build.mjs');
  const html = pageHtml();
  const store = html.indexOf('globalThis.MinoarcStore = {'), app = html.indexOf('const M = MinoarcStore');
  check(store > 0, 'the built page holds the store');
  check(app > store, 'the store comes before the editor in the built page');
  const picker = html.indexOf('globalThis.MinoarcPicker = {');
  check(picker > store && app > picker, 'the project picker comes after the store and before the editor in the built page');
  const files = html.indexOf('globalThis.MinoarcFiles = {');
  check(files > 0 && app > files, 'the disk helpers (MinoarcFiles) come before the editor in the built page');
  const theme = html.indexOf('The Minoarc look that every page shares'), own = html.indexOf('<style>', theme);
  check(!html.includes('/*MINOARC_THEME*/') && theme > 0 && own > theme, 'the shared theme (lib/minoarc-theme.css) is inlined before the page\'s own style');
}

console.log(`${checks - failed}/${checks} store checks passed`);
if (failed) process.exit(1);
