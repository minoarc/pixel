// SPDX-License-Identifier: GPL-3.0-only
// Files for the MCP server, kept inside one root folder.
//
// Every path is taken relative to the root and refused if it leaves the
// root, before and after symbolic links are resolved (realpath), or if its
// extension is not the one the tool reads or writes (.rgfx, .png, .bin) - so
// no other kind of file is ever written over. Files above 64 MB are not read.
// Nothing here runs a shell or uses the network.

import fs from 'fs';
import path from 'path';

export const MAX_READ = 64 * 1024 * 1024;

export function rootFiles(rootDir, { maxRead = MAX_READ } = {}) {
  const root = fs.realpathSync(path.resolve(rootDir));
  if (!fs.statSync(root).isDirectory()) throw new Error(`${rootDir} is not a folder.`);
  const inside = (p) => p === root || p.startsWith(root + path.sep);
  const shown = (real) => path.relative(root, real).split(path.sep).join('/');

  // The real path of a file inside the root, for reading (it must exist) or writing (its folder must).
  function resolve(p, exts, write) {
    if (typeof p !== 'string' || !p.trim() || p.includes('\0')) throw new Error('path must be a file path.');
    const full = path.resolve(root, p);
    if (!exts.includes(path.extname(full).toLowerCase())) throw new Error(`${p}: this tool ${write ? 'writes' : 'reads'} ${exts.join(' or ')} files only.`);
    if (!inside(full)) throw new Error(`${p} is outside the root folder; paths must stay inside ${root}.`);
    let exists = true;
    try { fs.lstatSync(full); } catch { exists = false; }
    let real;
    if (exists) {
      try { real = fs.realpathSync(full); } catch { throw new Error(`${p} is a link that leads nowhere.`); }
    } else {
      if (!write) throw new Error(`${p} does not exist.`);
      let dir;
      try { dir = fs.realpathSync(path.dirname(full)); } catch { throw new Error(`The folder of ${p} does not exist.`); }
      real = path.join(dir, path.basename(full));
    }
    if (!inside(real)) throw new Error(`${p} leads outside the root folder (through a link); paths must stay inside ${root}.`);
    if (!exts.includes(path.extname(real).toLowerCase())) throw new Error(`${p} leads to ${shown(real)}, which is not a ${exts.join(' or ')} file.`);
    if (exists && !fs.statSync(real).isFile()) throw new Error(`${p} is not a file.`);
    return real;
  }

  return {
    root,
    opened: null,
    read(p, exts) {
      const real = resolve(p, exts, false), size = fs.statSync(real).size;
      if (size > maxRead) throw new Error(`${p} is ${size} bytes; files above ${maxRead} bytes are not read.`);
      return { bytes: new Uint8Array(fs.readFileSync(real)), path: shown(real) };
    },
    write(p, bytes, ext) {
      const real = resolve(p, [ext], true);
      fs.writeFileSync(real, bytes);
      return { path: shown(real), bytes: bytes.length };
    },
  };
}
