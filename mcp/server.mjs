#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// The studio's tools for MCP clients (Claude Code and others), on graphics
// files on disk:
//
//     node mcp/server.mjs [--root DIR]        (npm run mcp; DIR: the current folder if left out)
//
// The client starts it and talks to it over stdin and stdout: MCP's stdio
// transport, JSON-RPC 2.0 messages one a line. stdout carries nothing else;
// what the server has to say goes to stderr.
//
// The tools are the studio's own (src/api.js), the ones document.minoarc.studio
// and WebMCP offer in the page, on one project held in memory with its undo
// steps, plus openFile and saveFile, and paths for importPng, exportPng and
// exportBin. Files are read and written only inside the root folder
// (mcp/files.mjs). No shell, no network.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import S from '../src/index.js';
import { rootFiles } from './files.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8')).version || '0.0.0';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const log = (...a) => process.stderr.write(`minoarc-studio-mcp: ${a.join(' ')}\n`);

const INSTRUCTIONS = `Minoarc studio: palettes, tile sets, sprites and animations for the Minoarc console, in .rgfx graphics files.
The server holds one project in memory. Start with openFile (a .rgfx file, or a .png to import) or newProject, look with getProject,
change it with the other tools, and write it with saveFile. Every change can be undone with undo.
Numbers count from 0; sizes and coordinates are pixels from the top left; animation times are ticks of 1/60 s.
INDEXED8 pixels are colour numbers 0-255 of a palette bank (0 transparent); RGB565 and ARGB8888 pixels are "#rrggbb", "#rrggbbaa" or "transparent".
Tile 0 of a tile set is never drawn and cannot be changed. renderPng shows a sprite, tile or animation frame as a picture.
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
  const api = S.makeApi(host);
  const table = new Map(S.API_TOOLS.map((t) => [t.name, t]));
  const tools = api.tools.map((t) => {
    const d = table.get(t.name), writes = !!d.writesFiles, readOnly = d.readOnly && !writes;
    return { name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
      annotations: { title: t.title, readOnlyHint: readOnly, destructiveHint: !readOnly && !!(d.destructive || writes), idempotentHint: !!(d.idempotent || d.readOnly), openWorldHint: false } };
  });
  // A tool's result as MCP content: a picture as an image the model sees, the rest as JSON text and structured content.
  const content = (r) => {
    if (typeof r.dataUrl === 'string' && r.dataUrl.startsWith('data:image/png;base64,')) {
      const { dataUrl, ...rest } = r;
      return { content: [{ type: 'image', data: dataUrl.slice('data:image/png;base64,'.length), mimeType: 'image/png' }, { type: 'text', text: JSON.stringify(rest) }], structuredContent: rest };
    }
    return { content: [{ type: 'text', text: JSON.stringify(r) }], structuredContent: r };
  };

  // One JSON-RPC message in, the answer out (null for a notification).
  async function handle(msg) {
    const isObj = msg && typeof msg === 'object' && !Array.isArray(msg);
    const id = isObj && (typeof msg.id === 'string' || typeof msg.id === 'number') ? msg.id : null;
    const reply = (result) => ({ jsonrpc: '2.0', id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
    if (!isObj || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid request: a JSON-RPC 2.0 message with a method is expected.');
    const note = !('id' in msg);
    const params = msg.params ?? {};
    if (note) return null;                       // notifications/initialized, notifications/cancelled, ...: nothing to answer
    if (typeof params !== 'object' || Array.isArray(params)) return fail(-32602, 'params must be an object.');
    switch (msg.method) {
      case 'initialize': {
        const asked = params.protocolVersion;
        return reply({ protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'minoarc-studio', title: 'Minoarc studio', version: VERSION }, instructions: INSTRUCTIONS });
      }
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools });
      case 'tools/call': {
        if (typeof params.name !== 'string') return fail(-32602, 'tools/call needs params.name, the tool\'s name.');
        if (!table.has(params.name) || !tools.some((t) => t.name === params.name)) return fail(-32602, `There is no tool "${params.name}".`);
        if (params.arguments !== undefined && (typeof params.arguments !== 'object' || params.arguments === null || Array.isArray(params.arguments)))
          return fail(-32602, 'params.arguments must be an object.');
        try { return reply(content(await api.call(params.name, params.arguments ?? {}))); } catch (e) {
          return reply({ content: [{ type: 'text', text: e && e.message ? e.message : String(e) }], isError: true });
        }
      }
      default: return fail(-32601, `Method not found: ${msg.method}.`);
    }
  }
  return { handle, tools, host };
}

// ---------------------------------------------------------------- stdio

function serve(rootDir) {
  let server;
  try { server = makeServer(rootDir); } catch (e) { log(`cannot use the root folder ${rootDir}: ${e.message}`); process.exit(1); }
  log(`serving ${server.tools.length} tools; files inside ${server.host.files.root}`);
  const send = (m) => { if (m) process.stdout.write(JSON.stringify(m) + '\n'); };
  let queue = Promise.resolve(), buffer = '';
  const take = (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: a line is not JSON.' } }); return; }
    queue = queue.then(async () => {
      if (Array.isArray(msg)) {                  // a batch (protocol 2025-03-26)
        if (!msg.length) return send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request: an empty batch.' } });
        const out = (await Promise.all(msg.map((m) => server.handle(m)))).filter(Boolean);
        if (out.length) process.stdout.write(JSON.stringify(out) + '\n');
      } else send(await server.handle(msg));
    }).catch((e) => log('internal error:', e && e.stack || e));
  };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) { take(buffer.slice(0, i).replace(/\r$/, '')); buffer = buffer.slice(i + 1); }
  });
  process.stdin.on('end', () => { take(buffer); queue.then(() => process.exit(0)); });
}

const direct = (() => { try { return fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (direct) serve(args(process.argv.slice(2)));
