#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// The editor's tools for MCP clients (Claude Code and others), on graphics
// files on disk:
//
//     node mcp/server.mjs [--root DIR]        (npm run mcp; DIR: the current folder if left out)
//
// The client starts it and talks to it over stdin and stdout: MCP's stdio
// transport, JSON-RPC 2.0 messages one a line. stdout carries nothing else;
// what the server has to say goes to stderr.
//
// The tools are the editor's own (src/api.js), the ones document.minoarc.pixels
// and WebMCP offer in the page, on one graphics file held in memory with its undo
// steps, plus openFile and saveFile, and paths for importPng, exportPng and
// exportBin. Files are read and written only inside the root folder
// (lib/root-files.mjs). The protocol is lib/mcp.mjs. No shell, no network.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import S from '../src/index.js';
import { makeMcpHandler, serveMcpLines } from '../lib/mcp.mjs';
import { rootFiles } from '../lib/root-files.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8')).version || '0.0.0';
const log = (...a) => process.stderr.write(`minoarc-pixels-mcp: ${a.join(' ')}\n`);

const INSTRUCTIONS = `Minoarc Pixels: palettes, images and animations for the Minoarc console, in .rgfx graphics files.
The server holds one graphics file in memory. Start with openFile (a .rgfx file, or a .png to import) or newGraphics, look with getGraphics,
change it with the other tools, and write it with saveFile. Every change can be undone with undo.
Numbers count from 0; sizes and coordinates are pixels from the top left; animation times are ticks of 1/60 s.
INDEXED8 pixels are colour numbers 0-255 of a palette bank (0 transparent); RGB565 and ARGB8888 pixels are "#rrggbb", "#rrggbbaa" or "transparent".
An image is a game's sprite or, when it is 8 x 8 or 16 x 16, its tiles (frame n is tile n; tile 0 is the empty tile). renderPng shows an image frame, a sheet of frames or an animation frame as a picture.
Paths are relative to the server's root folder and must stay inside it; only .rgfx, .png and .bin files are read or written.`;

// ---------------------------------------------------------------- the arguments

function args(argv) {
  let root = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1] !== undefined) root = argv[++i];
    else if (argv[i].startsWith('--root=')) root = argv[i].slice(7);
    else if (argv[i] === '--help' || argv[i] === '-h') {
      process.stderr.write('usage: node mcp/server.mjs [--root DIR]\nAn MCP server (stdio) for Minoarc graphics files inside DIR (the current folder if left out).\n');
      process.exit(0);
    } else { log(`unknown argument ${argv[i]}; usage: node mcp/server.mjs [--root DIR]`); process.exit(2); }
  }
  return root;
}

// ---------------------------------------------------------------- the tools

export function makeServer(rootDir) {
  const host = S.memoryHost();
  host.files = rootFiles(rootDir);
  host.files.opened = null;
  const api = S.makeApi(host);
  const table = new Map(S.API_TOOLS.map((t) => [t.name, t]));
  // The table says more than readOnly: which tools write files, which destroy, which can be repeated.
  const annotations = (t) => {
    const d = table.get(t.name), writes = !!d.writesFiles, readOnly = d.readOnly && !writes;
    return { title: t.title, readOnlyHint: readOnly, destructiveHint: !readOnly && !!(d.destructive || writes), idempotentHint: !!(d.idempotent || d.readOnly), openWorldHint: false };
  };
  const handle = makeMcpHandler({ api, name: 'minoarc-pixels', title: 'Minoarc Pixels', version: VERSION, instructions: INSTRUCTIONS, annotations });
  return { handle, tools: handle.tools, host };
}

// ---------------------------------------------------------------- stdio

function serve(rootDir) {
  let server;
  try { server = makeServer(rootDir); } catch (e) { log(`cannot use the root folder ${rootDir}: ${e.message}`); process.exit(1); }
  log(`serving ${server.tools.length} tools; files inside ${server.host.files.root}`);
  serveMcpLines(server.handle, { input: process.stdin, write: (t) => process.stdout.write(t), log, onEnd: () => process.exit(0) });
}

const direct = (() => { try { return fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (direct) serve(args(process.argv.slice(2)));
