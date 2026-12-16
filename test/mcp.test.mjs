// SPDX-License-Identifier: GPL-3.0-only
// Tests for the MCP server (mcp/server.mjs), run by `npm test`: the server
// is started as an MCP client starts it, on a root folder made for the test,
// and spoken to over stdin and stdout:
//   1. initialize (protocol versions), ping, tools/list with annotations;
//   2. tools/call: an image drawn, a picture as image content, a file saved,
//      opened and imported, exports to files, undo, tool errors;
//   3. paths: outside the root, through links, wrong extensions, refused;
//   4. protocol errors: unknown method, bad params, a line that is not JSON;
//   5. stdout holds nothing but JSON-RPC 2.0 messages.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import S from '../src/index.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0, failed = 0;
const check = (ok, what) => { checks++; if (!ok) { failed++; console.log('FAIL', what); } };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'minoarc-mcp-'));
const root = path.join(tmp, 'root'), outside = path.join(tmp, 'outside');
fs.mkdirSync(path.join(root, 'sub'), { recursive: true }); fs.mkdirSync(outside);
fs.writeFileSync(path.join(outside, 'secret.rgfx'), S.writeRgfx(S.newGraphics()));
fs.writeFileSync(path.join(root, 'notes.txt'), 'keep me');
fs.symlinkSync(path.join(outside, 'secret.rgfx'), path.join(root, 'link.rgfx'));
fs.symlinkSync(outside, path.join(root, 'out'));
fs.symlinkSync(path.join(root, 'notes.txt'), path.join(root, 'notes.rgfx'));

const server = spawn(process.execPath, [path.join(ROOT, 'mcp', 'server.mjs'), '--root', root], { stdio: ['pipe', 'pipe', 'pipe'] });
const lines = [], waiting = new Map();
let out = '', err = '';
server.stderr.on('data', (d) => { err += d; });
server.stdout.on('data', (d) => {
  out += d;
  let i;
  while ((i = out.indexOf('\n')) >= 0) {
    const line = out.slice(0, i); out = out.slice(i + 1);
    lines.push(line);
    let m; try { m = JSON.parse(line); } catch { continue; }
    const w = waiting.get(m.id);
    if (w) { waiting.delete(m.id); w(m); }
  }
});
let next = 1;
const send = (text, id) => new Promise((resolve) => { waiting.set(id, resolve); server.stdin.write(text + '\n'); });
const rpc = (method, params) => { const id = next++; return send(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params !== undefined && { params }) }), id); };
const call = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;
const data = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);

try {
  // ---- 1. the handshake and the tool list
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const ir = init.result;
  check(ir.protocolVersion === '2025-06-18' && ir.capabilities.tools.listChanged === false && ir.serverInfo.name === 'minoarc-sprites', 'initialize: the client\'s protocol version, tools, server name');
  check(ir.serverInfo.version === JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version && /saveFile/.test(ir.instructions), 'initialize: version from package.json, instructions');
  check((await rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion === '2025-11-25', 'initialize: an unknown version gets the latest');
  check((await rpc('initialize', { protocolVersion: '2025-03-26' })).result.protocolVersion === '2025-03-26', 'initialize: 2025-03-26 accepted');
  server.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  check(JSON.stringify((await rpc('ping')).result) === '{}', 'ping');
  const tools = (await rpc('tools/list', {})).result.tools, by = new Map(tools.map((t) => [t.name, t]));
  const want = S.API_TOOLS.filter((t) => !t.page).map((t) => t.name);
  check(tools.length === want.length && want.every((n) => by.has(n)), `tools/list: the editor's tools and the file tools (${tools.length})`);
  check(!by.has('captureView') && by.has('openFile') && by.has('saveFile'), 'tools/list: no page tools; openFile and saveFile');
  check(by.get('getGraphics').annotations.readOnlyHint === true && by.get('deleteImage').annotations.destructiveHint === true && by.get('addImage').annotations.destructiveHint === false, 'annotations: readOnlyHint, destructiveHint');
  check(by.get('renameImage').annotations.idempotentHint === true && by.get('addImage').annotations.idempotentHint === false, 'annotations: idempotentHint');
  check(by.get('exportPng').annotations.readOnlyHint === false && by.get('exportPng').inputSchema.properties.path && by.get('saveFile').annotations.destructiveHint === true, 'tools that write files are not read-only; path fields');
  check(tools.every((t) => t.title && t.description && t.inputSchema.type === 'object' && !JSON.stringify(t.inputSchema).includes('fileOnly')), 'every tool: title, description, schema');

  // ---- 2. tools/call
  const add = await call('addImage', { name: 'hero', width: 8, height: 8 });
  check(!add.isError && add.structuredContent.index === 2 && data(add).index === 2, 'addImage: structuredContent and text');
  await call('draw', { target: { image: 2 }, ops: [{ op: 'fillRect', x: 1, y: 1, x2: 6, y2: 6, colour: '#ff0000' }] });
  const pic = await call('renderPng', { image: 2, scale: 2 });
  const img = pic.content.find((c) => c.type === 'image');
  const png = img && S.decodePng(Uint8Array.from(Buffer.from(img.data, 'base64')));
  check(img && img.mimeType === 'image/png' && png.width === 16 && png.argb[2 * 16 + 2] >>> 24 === 255 && pic.structuredContent.width === 16 && !('dataUrl' in pic.structuredContent), 'renderPng: an image content item the model sees');
  const saved = await call('saveFile', { path: 'sub/hero.rgfx' });
  check(saved.structuredContent.path === 'sub/hero.rgfx' && S.readRgfx(fs.readFileSync(path.join(root, 'sub', 'hero.rgfx'))).images[2].name === 'hero', 'saveFile: a .rgfx file in the root');
  await call('newGraphics', {});
  check((await call('saveFile', {})).isError, 'saveFile: after newGraphics a path is needed');
  const opened = await call('openFile', { path: 'sub/hero.rgfx' });
  check(!opened.isError && opened.structuredContent.images.length === 3 && opened.structuredContent.path === 'sub/hero.rgfx', 'openFile: a .rgfx file');
  await call('renameImage', { image: 2, name: 'heroine' });
  check(data(await call('saveFile', {})).path === 'sub/hero.rgfx' && S.readRgfx(fs.readFileSync(path.join(root, 'sub', 'hero.rgfx'))).images[2].name === 'heroine', 'saveFile: back to the opened file');
  const ex = await call('exportPng', { image: 2, path: 'hero.png', scale: 2 });
  check(!ex.isError && fs.existsSync(path.join(root, 'hero.png')) && !ex.content.some((c) => c.type === 'image') && S.decodePng(fs.readFileSync(path.join(root, 'hero.png'))).width === 16, 'exportPng: to a file');
  const im = await call('importPng', { path: 'hero.png', into: 'newImage' });
  check(!im.isError && im.structuredContent.name === 'hero' && im.structuredContent.width === 16, 'importPng: from a file, named after it');
  const op = await call('openFile', { path: 'hero.png', into: 'newImage', frameWidth: 8, frameHeight: 8, emptyFirst: true });
  check(!op.isError && op.structuredContent.added === 4 && (await call('getGraphics', {})).structuredContent.images[4].frames === 5, 'openFile: a .png imported with importPng\'s options');
  const bin = await call('exportBin', { kind: 'image', index: 2, path: 'hero.bin' });
  check(bin.structuredContent.bytes === 64 && fs.statSync(path.join(root, 'hero.bin')).size === 64, 'exportBin: to a file');
  const b64 = await call('exportPng', { image: 2 });
  check(b64.content[0].type === 'image', 'exportPng without a path: an image');
  check(data(await call('undo', {})).done && (await call('getGraphics', {})).structuredContent.images.length === 4, 'undo in the server\'s memory');
  const bad = await call('addImage', { width: 0 });
  check(bad.isError === true && bad.content[0].text === 'input.width must be from 1 to 256, not 0.', 'a tool error: isError with the message');

  // ---- 3. paths
  const refused = async (args, tool, words, what) => {
    const r = await call(tool, args);
    check(r.isError === true && words.every((w) => r.content[0].text.includes(w)), `${what}: ${r.content[0].text}`);
  };
  await refused({ path: '../outside/secret.rgfx' }, 'openFile', ['outside the root folder'], 'a path out of the root');
  await refused({ path: path.join(outside, 'secret.rgfx') }, 'openFile', ['outside the root folder'], 'an absolute path elsewhere');
  await refused({ path: 'link.rgfx' }, 'openFile', ['leads outside the root folder'], 'a link out of the root');
  await refused({ path: 'out/new.rgfx' }, 'saveFile', ['leads outside the root folder'], 'writing through a linked folder');
  await refused({ path: 'notes.rgfx' }, 'saveFile', ['notes.txt', 'not a .rgfx'], 'a .rgfx link to another kind of file');
  check(fs.readFileSync(path.join(root, 'notes.txt'), 'utf8') === 'keep me', 'and that file is untouched');
  await refused({ path: 'notes.txt' }, 'saveFile', ['writes .rgfx files only'], 'saving over a .txt file');
  await refused({ image: 2, path: 'hero.rgfx' }, 'exportPng', ['writes .png files only'], 'exportPng to another extension');
  await refused({ path: 'missing.rgfx' }, 'openFile', ['does not exist'], 'a missing file');
  await refused({ path: 'no/such/dir/x.rgfx' }, 'saveFile', ['folder', 'does not exist'], 'a missing folder');
  check(!fs.existsSync(path.join(outside, 'new.rgfx')), 'nothing was written outside the root');

  // ---- 4. protocol errors
  check((await rpc('resources/list', {})).error.code === -32601, 'an unknown method: -32601');
  check((await rpc('tools/call', { name: 'noSuchTool', arguments: {} })).error.code === -32602, 'an unknown tool: -32602');
  check((await rpc('tools/call', { arguments: {} })).error.code === -32602, 'tools/call without a name: -32602');
  check((await rpc('tools/call', { name: 'getGraphics', arguments: [1] })).error.code === -32602, 'arguments not an object: -32602');
  const parse = await send('{"jsonrpc":"2.0","id":', null);
  check(parse.error.code === -32700 && parse.id === null, 'a line that is not JSON: -32700');
  const batch = await new Promise((resolve) => {
    const before = lines.length;
    server.stdin.write(JSON.stringify([{ jsonrpc: '2.0', id: 'a', method: 'ping' }, { jsonrpc: '2.0', id: 'b', method: 'ping' }]) + '\n');
    const t = setInterval(() => { if (lines.length > before) { clearInterval(t); resolve(JSON.parse(lines[before])); } }, 10);
  });
  check(Array.isArray(batch) && batch.length === 2 && batch[1].id === 'b', 'a batch (2025-03-26) is answered as one');
} finally {
  server.stdin.end();
  await new Promise((r) => server.on('exit', r));
}

// ---- 5. stdout: only JSON-RPC
const valid = (m) => m && m.jsonrpc === '2.0' && 'id' in m && ('result' in m) !== ('error' in m);
check(lines.length > 30 && lines.every((l) => { try { const m = JSON.parse(l); return Array.isArray(m) ? m.every(valid) : valid(m); } catch { return false; } }), `stdout holds only JSON-RPC 2.0 messages (${lines.length} lines)`);
check(err.includes('serving') && !err.includes('internal error'), 'logs go to stderr');
fs.rmSync(tmp, { recursive: true, force: true });

console.log(`${checks - failed}/${checks} MCP checks passed`);
if (failed) process.exit(1);
