// SPDX-License-Identifier: GPL-3.0-only
// Tests for the editor's API (src/api.js) and its WebMCP registration
// (src/webmcp.js), run by `npm test`, with Node, on a graphics file in memory:
//   1. the tool table: names, titles, descriptions, schemas;
//   2. input checks: required fields, types, ranges, choices, unknown fields;
//   3. every tool at least once, with what it should do and bad input refused;
//   4. undo and redo of API calls; a failed call changes nothing; undo steps
//      never see later changes;
//   5. WebMCP in its three shapes (and none), with fakes: registration,
//      a call through each, errors, unregistering;
//   6. docs/api.md and the README's tool list in step with the table; the
//      page's copy of the library has the API.

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';
import S from '../src/index.js';
import { bundle } from '../scripts/build.mjs';
import { API_MD, README, apiDoc, readmeWith } from '../scripts/api-doc.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0, failed = 0;
const check = (ok, what) => { checks++; if (!ok) { failed++; console.log('FAIL', what); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function refuses(promise, words, what) {
  try { await promise; check(false, `${what}: not refused`); } catch (e) {
    const ok = e instanceof Error && words.every((w) => e.message.includes(w));
    check(ok, `${what}: ${e.message}`);
  }
}
const fresh = () => { const host = S.memoryHost(); return { host, m: S.makeApi(host) }; };
// Plain JSON all the way down: no typed arrays, no undefined, no functions.
const plain = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v) || (Array.isArray(v) && v.every(plain))
  || (Object.getPrototypeOf(v) === Object.prototype && Object.values(v).every(plain));
const used = new Set();
// Every call goes through here, so the test can tell that each tool ran.
function track(m) {
  return new Proxy(m, { get(t, k) {
    if (typeof k === 'string' && t.tools.some((x) => x.name === k)) return async (input) => { used.add(k); const r = await t[k](input); check(plain(r), `${k} returns plain JSON`); return r; };
    return t[k];
  } });
}

// A strip of four 16 x 16 frames, each a filled square of its own colour on transparent.
const COLOURS = [0xFFFF0000, 0xFF00FF00, 0xFF0000FF, 0xFFFFFF00];
function stripPng(n = 4, size = 16) {
  const w = n * size, argb = new Uint32Array(w * size);
  for (let f = 0; f < n; f++) for (let y = 2; y < size - 2; y++) for (let x = 2; x < size - 2; x++) argb[y * w + f * size + x] = COLOURS[f % COLOURS.length];
  return S.encodePng({ width: w, height: size, argb });
}
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

// ---------------------------------------------------------------- 1. the tool table

{
  const names = S.API_TOOLS.map((t) => t.name);
  check(new Set(names).size === names.length, 'tool names are unique');
  check(names.length >= 40, `at least 40 tools (${names.length})`);
  for (const t of S.API_TOOLS) {
    check(/^[a-z][A-Za-z0-9]*$/.test(t.name), `${t.name}: camelCase ASCII`);
    check(typeof t.title === 'string' && t.title.length > 2 && typeof t.description === 'string' && t.description.length > 20, `${t.name}: title and description`);
    check(typeof t.readOnly === 'boolean', `${t.name}: readOnly`);
    check(t.inputSchema.type === 'object' && t.inputSchema.additionalProperties === false && Array.isArray(t.inputSchema.required), `${t.name}: input schema is a closed object`);
    check(t.page ? !t.run : typeof t.run === 'function', `${t.name}: run, unless a page tool`);
    for (const [k, s] of Object.entries(t.inputSchema.properties)) check(typeof s.description === 'string' && s.description.length > 3, `${t.name}.${k}: described`);
  }
  const { m } = fresh();
  check(m.version === S.API_VERSION && m.app === 'sprites', 'version and app');
  check(m.tools.length === S.API_TOOLS.filter((t) => !t.page && !t.files).length, 'without the page or files, their tools are left out');
  check(!m.tools.find((t) => t.name === 'exportPng').inputSchema.properties.path && !JSON.stringify(m.tools).includes('fileOnly'), 'without files, no path fields');
  check(m.tools.every((t) => typeof m[t.name] === 'function' && same(Object.keys(t), ['name', 'title', 'description', 'inputSchema', 'readOnly'])), 'one method a tool; tools list name, title, description, schema, readOnly');
  const withPage = S.makeApi(S.memoryHost(), { setTool: () => ({ tool: 'x' }), setView: () => ({}), setDrawColours: () => ({}), captureView: () => ({ dataUrl: '' }), showPreview: () => ({}),
    listFiles: () => ({ project: null, files: [] }), switchFile: () => ({}) });
  check(withPage.tools.length === S.API_TOOLS.filter((t) => !t.files).length, 'with the page, every tool but the file tools');
  check(same(await withPage.setTool({ tool: 'line' }), { tool: 'x' }), 'a page tool runs what the page gives');
  await refuses(withPage.setTool({ tool: 'brush' }), ['input.tool', '"pencil"'], 'page tools have their input checked too');
  await refuses(m.call('noSuchTool', {}), ['There is no tool "noSuchTool"', 'getGraphics'], 'an unknown tool');
}

// ---------------------------------------------------------------- 2. input checks

{
  const schema = S.API_TOOLS.find((t) => t.name === 'draw').inputSchema;
  const ok = S.checkInput(schema, { target: { sprite: 0 }, ops: [{ op: 'pixel', x: 1, y: 2, colour: 3 }] });
  check(ok.ops[0].colour === 3 && ok.target.sprite === 0, 'good input passes');
  const bad = [
    [{}, 'input.target is required'],
    [{ target: { sprite: 0 } }, 'input.ops is required'],
    [{ target: 'sprite', ops: [] }, 'input.target must be an object'],
    [{ target: { sprite: -1 }, ops: [{ op: 'pixel', x: 0, y: 0, colour: 1 }] }, 'input.target.sprite must be from 0 to 65535'],
    [{ target: { sprite: 1.5 }, ops: [{ op: 'pixel', x: 0, y: 0, colour: 1 }] }, 'must be a whole number'],
    [{ target: { sprite: 0 }, ops: [] }, 'input.ops needs at least 1 item'],
    [{ target: { sprite: 0 }, ops: [{ op: 'circle', x: 0, y: 0, colour: 1 }] }, 'input.ops[0].op must be one of'],
    [{ target: { sprite: 0 }, ops: [{ op: 'pixel', x: 0, y: 0 }] }, 'input.ops[0].colour is required'],
    [{ target: { sprite: 0 }, ops: [{ op: 'pixel', x: 0, y: 0, colour: true }] }, 'input.ops[0].colour must be a whole number or a string'],
    [{ target: { sprite: 0 }, ops: [{ op: 'pixel', x: 0, y: 0, colour: 1, size: 3 }] }, 'input.ops[0] has no field "size"'],
  ];
  for (const [input, words] of bad) {
    try { S.checkInput(schema, input); check(false, `refused: ${words}`); } catch (e) { check(e.message.includes(words), `"${e.message}" says ${words}`); }
  }
  const add = S.checkInput(S.API_TOOLS.find((t) => t.name === 'addSprite').inputSchema, {});
  check(add.width === 16 && add.height === 16 && add.format === 'INDEXED8' && add.frames === 1, 'defaults are filled in');
  const { m } = fresh();
  await refuses(m.call('getGraphics', 'all'), ['input must be an object'], 'input that is not an object');
  check(same(await m.call('getGraphics'), await m.getGraphics({})), 'no input is {}');
}

// ---------------------------------------------------------------- 3. every tool

// The graphics file and its details.
{
  const { host, m: m0 } = fresh(), m = track(m0);
  const p0 = await m.getGraphics({});
  check(p0.name === 'Untitled' && p0.firstBank === 0 && same(p0.banks, [{ bank: 0, usedBy: 2 }]), 'getGraphics: a new graphics file');
  check(same(p0.tileSets, [{ index: 0, name: 'tiles', format: 'INDEXED8', tileSize: 8, bank: 0, tiles: 16 }]), 'getGraphics: its tile set');
  check(same(p0.sprites, [{ index: 0, name: 'sprite', format: 'INDEXED8', width: 16, height: 16, bank: 0, frames: 1, originX: 0, originY: 0 }]), 'getGraphics: its sprite');
  check(same(p0.selection, { kind: 'sprite', index: 0, frame: 0, tile: 1, entry: 0, bank: 0 }), 'getGraphics: the selection');
  const info = await m.setGraphicsInfo({ name: 'Hero graphics', author: 'Someone', description: 'A test', licence: 'CC-BY-4.0', version: '1.2', date: '2026-12-15' });
  check(info.name === 'Hero graphics' && info.author === 'Someone' && info.licence === 'CC-BY-4.0' && info.version === '1.2' && info.date === '2026-12-15', 'setGraphicsInfo sets every field');
  await m.setGraphicsInfo({ date: '' });
  check((await m.getGraphics()).date === '' && host.graphics().date === null, 'setGraphicsInfo: "" clears the date');
  await refuses(m.setGraphicsInfo({ date: '15.12.2026' }), ['date', 'YYYY-MM-DD'], 'setGraphicsInfo: a bad date');
  await refuses(m.setGraphicsInfo({ name: 'é'.repeat(33) }), ['name is 66 bytes', '64 at most'], 'setGraphicsInfo: a name too long in bytes');
  await refuses(m.setGraphicsInfo({ name: '' }), ['name must not be empty'], 'setGraphicsInfo: an empty name');
  await m.undo({}); await m.undo({});
  check(host.graphics().name === 'Untitled', 'undo takes setGraphicsInfo back');
  await m.addSprite({});
  const np = await m.newGraphics({});
  check(np.sprites.length === 1 && np.name === 'Untitled', 'newGraphics');
  await m.undo();
  check(host.graphics().sprites.length === 2, 'undo brings the old graphics file back');

  await m.addTileSet({});
  const s1 = await m.select({ kind: 'sprite', index: 1 });
  check(s1.selection.kind === 'sprite' && s1.selection.index === 1, 'select a sprite');
  check((await m.select({ kind: 'tileSet', index: 1, tile: 5 })).selection.tile === 5, 'select a tile set and a tile');
  check((await m.select({ bank: 0 })).selection.kind === 'tileSet', 'select a bank alone keeps the rest');
  await refuses(m.select({ kind: 'sprite', index: 9 }), ['There is no sprite 9', '0 to 1'], 'select: a missing sprite');
  await refuses(m.select({ kind: 'sprite', index: 0, tile: 2 }), ['tile goes with kind "tileSet"'], 'select: tile with a sprite');
  await refuses(m.select({ kind: 'sprite', index: 0, frame: 4 }), ['frames 0 to 0'], 'select: a missing frame');
}

// Palettes.
{
  const { host, m: m0 } = fresh(), m = track(m0);
  const pal = await m.getPalette({ bank: 0 });
  check(pal.colours.length === 256 && pal.colours[0] === '#00000000' && /^#[0-9a-f]{8}$/.test(pal.colours[17]), 'getPalette: 256 colours as #rrggbbaa');
  const before = host.graphics().banks[0];
  await m.setColours({ bank: 0, start: 1, colours: ['#112233', '#44556680'] });
  check(same((await m.getPalette({})).colours.slice(1, 3), ['#112233ff', '#44556680']), 'setColours: opaque and with alpha');
  check(before[1] !== 0xFF112233 && host.graphics().banks[0] !== before, 'setColours puts a new bank in place (the undo step keeps the old)');
  await refuses(m.setColours({ bank: 0, start: 255, colours: ['#000000', '#000000'] }), ['runs past colour 255'], 'setColours: past 255');
  await refuses(m.setColours({ bank: 0, colours: ['red'] }), ['colours[0]', 'is not a colour'], 'setColours: not a colour');
  await refuses(m.setColours({ bank: 3, colours: ['#000000'] }), ['There is no bank 3', 'banks are 0 to 0'], 'setColours: a missing bank');
  const b1 = await m.addBank({ copyOf: 0 });
  check(b1.bank === 1 && (await m.getPalette({ bank: 1 })).colours[1] === '#112233ff', 'addBank copyOf');
  check((await m.addBank({})).bank === 2 && (await m.getPalette({ bank: 2 })).colours[1] === (await m.getPalette({ bank: 0 })).colours[1] === false, 'addBank: the default palette');
  const sp = await m.addSprite({ bank: 2 });
  const del = await m.deleteBank({ bank: 1 });
  check(del.deleted === 1 && del.banks === 2 && host.graphics().sprites[sp.index].bank === 1, 'deleteBank: later banks move down with their users');
  await m.deleteBank({ bank: 1 });
  check(host.graphics().sprites[sp.index].bank === 0, 'deleteBank: its users take the first bank');
  const f = await m.setFirstBank({ first: 4 });
  check(f.firstBank === 4 && host.graphics().sprites[0].bank === 4 && host.selection().bank === 4, 'setFirstBank moves the assets and the selection');
  await refuses(m.setFirstBank({ first: 16 }), ['input.first must be from 0 to 15'], 'setFirstBank: out of range');
  await m.setFirstBank({ first: 15 });
  await refuses(m.addBank({}), ['16 banks (0-15) at most'], 'addBank: no room');
}

// Sprites and frames.
{
  const { host, m: m0 } = fresh(), m = track(m0);
  const hero = await m.addSprite({ name: 'hero', width: 8, height: 4, frames: 2, originX: 4, originY: 3 });
  check(hero.index === 1 && host.selection().index === 1, 'addSprite selects it');
  check(same((await m.getGraphics()).sprites[1], { index: 1, name: 'hero', format: 'INDEXED8', width: 8, height: 4, bank: 0, frames: 2, originX: 4, originY: 3 }), 'addSprite: what was asked');
  const argb = await m.addSprite({ format: 'ARGB8888' });
  check(host.graphics().sprites[argb.index].format === S.VFMT_ARGB8888 && host.graphics().sprites[argb.index].name === 'sprite 2', 'addSprite: ARGB8888, numbered name');
  await refuses(m.addSprite({ format: 'ARGB8888', bank: 0 }), ['bank is for INDEXED8'], 'addSprite: a bank for a direct format');
  await refuses(m.addSprite({ name: 'a name far too long' }), ['input.name is 19 characters long; 16 at most'], 'addSprite: a long name');
  await refuses(m.addSprite({ name: 'é'.repeat(9) }), ['longer than 16 bytes of UTF-8'], 'addSprite: a name too long in bytes');
  await refuses(m.addSprite({ bank: 7 }), ['There is no bank 7'], 'addSprite: a missing bank');
  await m.draw({ target: { sprite: 1, frame: 0 }, ops: [{ op: 'pixel', x: 0, y: 0, colour: 20 }] });
  const dup = await m.duplicateSprite({ sprite: 1 });
  check(dup.name === 'hero copy' && host.graphics().sprites[dup.index].frames[0][0] === 20, 'duplicateSprite');
  await m.draw({ target: { sprite: dup.index }, ops: [{ op: 'pixel', x: 0, y: 0, colour: 21 }] });
  check(host.graphics().sprites[1].frames[0][0] === 20, 'a copy is drawn on without touching the original');
  check((await m.renameSprite({ sprite: dup.index, name: 'villain' })).name === 'villain', 'renameSprite');
  await refuses(m.renameSprite({ sprite: 0, name: 'x'.repeat(17) }), ['input.name is 17 characters long'], 'renameSprite: too long');
  await m.addAnimation({ sprite: 1 });
  await m.moveSprite({ sprite: 1, to: 3 });
  check(host.graphics().sprites[3].name === 'hero' && host.graphics().anims[0].sprite === 3, 'moveSprite: the animation follows');
  await refuses(m.moveSprite({ sprite: 1, to: 4 }), ['"to" must be 0 to 3'], 'moveSprite: past the end');
  const ds = await m.deleteSprite({ sprite: 3 });
  check(ds.deletedAnimations === 1 && host.graphics().anims.length === 0 && host.graphics().sprites.length === 3, 'deleteSprite takes its animations');
  await m.undo();
  check(host.graphics().sprites[3].name === 'hero' && host.graphics().anims.length === 1, 'undo brings the sprite and its animation back');

  // setSprite
  await m.setSprite({ sprite: 3, width: 10, height: 2, originX: -1, originY: 9 });
  const s = host.graphics().sprites[3];
  check(s.w === 10 && s.h === 2 && s.ox === -1 && s.oy === 9 && s.frames[0].length === 20 && s.frames[0][0] === 20 && s.frames[0][9] === 0, 'setSprite: size crops and pads, origin');
  const c20 = host.graphics().banks[0][20];
  await m.setSprite({ sprite: 3, format: 'ARGB8888' });
  check(host.graphics().sprites[3].format === S.VFMT_ARGB8888 && host.graphics().sprites[3].frames[0][0] === c20, 'setSprite: format converts the colours');
  await m.setSprite({ sprite: 3, format: 'INDEXED8' });
  check(host.graphics().sprites[3].frames[0][0] === 20, 'setSprite: and back to the same colour numbers');
  await m.addBank({});
  await m.setColours({ bank: 1, start: 0, colours: Array(256).fill('#808080') });
  await m.setColours({ bank: 1, start: 99, colours: [S.colourHex(c20)] });
  await m.setSprite({ sprite: 3, bank: 1 });
  check(host.graphics().sprites[3].bank === 1 && host.graphics().sprites[3].frames[0][0] === 20, 'setSprite: bank keeps the colour numbers');
  await m.undo();
  await m.setSprite({ sprite: 3, bank: 1, remap: true });
  check(host.graphics().sprites[3].frames[0][0] === 99, 'setSprite: bank with remap matches the colours');
  await refuses(m.setSprite({ sprite: host.graphics().sprites.findIndex((x) => x.format === S.VFMT_ARGB8888), bank: 1 }), ['bank is for INDEXED8 only'], 'setSprite: a bank for ARGB8888');
  await refuses(m.setSprite({ sprite: 3, width: 0 }), ['input.width must be from 1 to 256'], 'setSprite: width 0');

  // frames
  await m.setAnimation({ animation: 0, entries: [{ frame: 0, ticks: 5 }, { frame: 1, ticks: 6 }] });
  const af = await m.addFrame({ sprite: 3, at: 1, copyOf: 0 });
  check(af.frame === 1 && af.frames === 3 && host.graphics().sprites[3].frames[1][0] === 99, 'addFrame: a copy, in place');
  check(same(host.graphics().anims[0].entries.map((e) => e.frame), [0, 2]), 'addFrame: the animation keeps its pictures');
  check((await m.addFrame({ sprite: 3 })).frame === 3, 'addFrame at the end');
  await refuses(m.addFrame({ sprite: 3, copyOf: 9 }), ['no frame 9'], 'addFrame: copy of a missing frame');
  await refuses(m.addFrame({ sprite: 3, at: 9 }), ['at must be 0 to 4'], 'addFrame: past the end');
  await m.moveFrame({ sprite: 3, frame: 2, to: 0 });
  check(same(host.graphics().anims[0].entries.map((e) => e.frame), [1, 0]), 'moveFrame: the animation follows');
  await m.deleteFrame({ sprite: 3, frame: 0 });
  check(host.graphics().sprites[3].frames.length === 3 && same(host.graphics().anims[0].entries.map((e) => e.frame), [0]), 'deleteFrame drops its entries');
  await refuses(m.deleteFrame({ sprite: 0, frame: 0 }), ['keeps at least one frame'], 'deleteFrame: the last frame');
  await refuses(m.moveFrame({ sprite: 3, frame: 0, to: 3 }), ['to must be 0 to 2'], 'moveFrame: past the end');
}

// Tile sets.
{
  const { host, m: m0 } = fresh(), m = track(m0);
  const t = await m.addTileSet({ name: 'ground', tileSize: 8, tiles: 5 });
  check(t.index === 1 && host.graphics().tilesets[1].tiles.length === 5 && host.selection().kind === 'tileSet', 'addTileSet');
  await refuses(m.addTileSet({ tileSize: 12 }), ['tileSize must be 8 or 16'], 'addTileSet: tile size 12');
  for (let k = 1; k <= 4; k++) await m.draw({ target: { tileSet: 1, tile: k }, ops: [{ op: 'fillRect', x: 0, y: 0, x2: 7, y2: 7, colour: k * 10 }] });
  await m.setTileSet({ tileSet: 1, tileSize: 16 });
  const big = host.graphics().tilesets[1];
  check(big.size === 16 && big.tiles.length === 2 && big.tiles[1][0] === 10 && big.tiles[1][8] === 20 && big.tiles[1][8 * 16] === 30 && big.tiles[1][8 * 16 + 8] === 40, 'setTileSet: 8 to 16 joins four by four');
  await m.setTileSet({ tileSet: 1, tileSize: 8 });
  check(same(host.graphics().tilesets[1].tiles.slice(1).map((x) => x[0]), [10, 20, 30, 40]), 'setTileSet: 16 to 8 cuts them again');
  await m.setTileSet({ tileSet: 1, tiles: 8 });
  check(host.graphics().tilesets[1].tiles.length === 8, 'setTileSet: more tiles');
  await m.setTileSet({ tileSet: 1, tiles: 3 });
  check(host.graphics().tilesets[1].tiles.length === 3, 'setTileSet: fewer tiles');
  await m.setTileSet({ tileSet: 1, format: 'RGB565' });
  check(host.graphics().tilesets[1].format === S.VFMT_RGB565 && host.graphics().tilesets[1].tiles[0][0] === S.RGB565_TRANSPARENT, 'setTileSet: format');
  await m.undo();
  const d = await m.duplicateTileSet({ tileSet: 1, name: 'ground 2' });
  check(d.index === 2 && host.graphics().tilesets[2].name === 'ground 2', 'duplicateTileSet with a name');
  await m.setPixels({ target: { tileSet: 2, tile: 2 }, rows: [[10]] });
  await m.setTileSet({ tileSet: 2, tiles: 6 });
  const dd = await m.dedupeTiles({ tileSet: 2 });
  check(dd.removed === 2 && dd.tiles === 4 && same(dd.map, [0, 1, 2, 3, 3, 3]), 'dedupeTiles: removed and the map of old to new numbers');
  check((await m.renameTileSet({ tileSet: 2, name: 'sky' })).name === 'sky', 'renameTileSet');
  await m.moveTileSet({ tileSet: 2, to: 0 });
  check(host.graphics().tilesets[0].name === 'sky', 'moveTileSet');
  await m.deleteTileSet({ tileSet: 0 });
  check(host.graphics().tilesets.length === 2 && host.graphics().tilesets[1].name === 'ground', 'deleteTileSet');
  await refuses(m.deleteTileSet({ tileSet: 5 }), ['There is no tile set 5', 'tile sets are 0 to 1'], 'deleteTileSet: a missing one');
}

// Pixels and drawing.
{
  const { host, m: m0 } = fresh(), m = track(m0);
  const T0 = { sprite: 0, frame: 0 };
  await m.setPixels({ target: T0, x: 1, y: 1, rows: [[1, 2, null], [3, '#ffffff', 'transparent']] });
  const g = await m.getPixels({ target: T0, x: 0, y: 0, width: 4, height: 3 });
  check(same(g.rows, [[0, 0, 0, 0], [0, 1, 2, 0], [0, 3, 16, 0]]) && g.format === 'INDEXED8' && g.bank === 0, 'setPixels and getPixels; "#ffffff" is the bank\'s white (16)');
  check((await m.getPixels({ target: T0 })).rows.length === 16, 'getPixels: the whole frame');
  await refuses(m.getPixels({ target: T0, x: 10, width: 8 }), ['not inside the 16 x 16 picture'], 'getPixels: outside');
  await refuses(m.setPixels({ target: T0, x: 15, rows: [[1, 1]] }), ['rows[0] runs outside'], 'setPixels: outside');
  await refuses(m.setPixels({ target: { tileSet: 0, tile: 0 }, rows: [[1]] }), ['Tile 0 is never drawn'], 'setPixels: tile 0');
  await refuses(m.getPixels({ target: {} }), ['either "sprite"', '"tileSet"'], 'a target of nothing');
  await refuses(m.getPixels({ target: { sprite: 0, tileSet: 0 } }), ['either "sprite"'], 'a target of both');
  await refuses(m.getPixels({ target: { sprite: 0, tile: 1 } }), ['"tile" goes with "tileSet"'], 'a sprite with a tile');
  check((await m.getPixels({ target: { tileSet: 0, tile: 0 } })).rows.length === 8, 'tile 0 can be read');
  const r565 = await m.addSprite({ width: 2, height: 1, format: 'RGB565' });
  await m.setPixels({ target: { sprite: r565.index }, rows: [['#ff0000', 'transparent']] });
  check(same((await m.getPixels({ target: { sprite: r565.index } })).rows, [['#ff0000', 'transparent']]), 'RGB565 pixels as "#rrggbb" and "transparent"');
  await refuses(m.setPixels({ target: { sprite: r565.index }, rows: [[5]] }), ['takes colours as "#rrggbb"'], 'a number for RGB565');
  const a8 = await m.addSprite({ width: 1, height: 1, format: 'ARGB8888' });
  await m.setPixels({ target: { sprite: a8.index }, rows: [['#12345680']] });
  check(same((await m.getPixels({ target: { sprite: a8.index } })).rows, [['#12345680']]), 'ARGB8888 keeps alpha');

  const D = { sprite: 0 };
  const count = async (ops) => (await m.draw({ target: D, ops })).pixels;
  await m.setPixels({ target: D, rows: Array.from({ length: 16 }, () => Array(16).fill(0)) });
  check(await count([{ op: 'pixel', x: 0, y: 0, colour: 5 }, { op: 'pixel', x: -1, y: 99, colour: 5 }]) === 1, 'draw pixel; outside left out');
  check(await count([{ op: 'line', x: 0, y: 2, x2: 9, y2: 2, colour: 6 }]) === 10, 'draw line');
  check(await count([{ op: 'rect', x: 0, y: 4, x2: 3, y2: 7, colour: 7 }]) === 12, 'draw rect');
  check(await count([{ op: 'fillRect', x: 5, y: 4, x2: 8, y2: 7, colour: 8 }]) === 16, 'draw fillRect');
  const e = await count([{ op: 'ellipse', x: 0, y: 9, x2: 6, y2: 15, colour: 9 }]), fe = await count([{ op: 'fillEllipse', x: 8, y: 9, x2: 14, y2: 15, colour: 10 }]);
  check(e > 10 && fe > e, `draw ellipse (${e}) and fillEllipse (${fe})`);
  check(await count([{ op: 'floodFill', x: 1, y: 5, colour: 11 }]) === 4, 'draw floodFill inside the rectangle');
  const px = (await m.getPixels({ target: D })).rows;
  check(px[0][0] === 5 && px[2][9] === 6 && px[4][0] === 7 && px[5][1] === 11 && px[7][8] === 8, 'drawn where asked');
  await refuses(m.draw({ target: D, ops: [{ op: 'line', x: 0, y: 0, colour: 1 }] }), ['ops[0]: line needs x2 and y2'], 'draw: a line without its end');
  const n0 = host.undoSteps;
  await refuses(m.draw({ target: D, ops: [{ op: 'pixel', x: 3, y: 3, colour: 1 }, { op: 'pixel', x: 3, y: 3, colour: 'blue' }] }), ['ops[1].colour', 'is not a colour'], 'draw: a bad colour in the second op');
  check((await m.getPixels({ target: D, x: 3, y: 3, width: 1, height: 1 })).rows[0][0] === 0 && host.undoSteps === n0, 'a failed call changes nothing and leaves no undo step');

  await m.setPixels({ target: D, rows: [[1, 2]] });
  await m.flip({ target: D, direction: 'horizontal' });
  check(same((await m.getPixels({ target: D, x: 14, width: 2, height: 1 })).rows[0], [2, 1]), 'flip horizontal');
  await m.flip({ target: D, direction: 'vertical' });
  check(same((await m.getPixels({ target: D, x: 14, y: 15, width: 2, height: 1 })).rows[0], [2, 1]), 'flip vertical');
  await m.rotate({ target: D, turns: 2 });
  check(same((await m.getPixels({ target: D, width: 2, height: 1 })).rows[0], [1, 2]), 'rotate twice is a half turn');
  await m.rotate({ target: D });
  check(same((await m.getPixels({ target: D, x: 15, width: 1, height: 2 })).rows.map((r) => r[0]), [1, 2]), 'rotate a quarter clockwise');
  await m.shift({ target: D, dx: 1, dy: -1 });
  check(same((await m.getPixels({ target: D, x: 0, y: 15, width: 1, height: 1 })).rows[0], [1]), 'shift wraps round');
  await refuses(m.rotate({ target: { sprite: r565.index } }), ['2 x 1', 'only a square picture turns'], 'rotate: not square');
  await refuses(m.flip({ target: { tileSet: 0, tile: 0 }, direction: 'vertical' }), ['Tile 0'], 'flip: tile 0');
}

// Animations.
{
  const { host, m: m0 } = fresh(), m = track(m0);
  await m.addFrame({ sprite: 0 }); await m.addFrame({ sprite: 0 });
  const a = await m.addAnimation({ sprite: 0 });
  check(a.index === 0 && a.name === 'anim' && a.ticks === 24 && same(host.graphics().anims[0].entries, [{ frame: 0, ticks: 8 }, { frame: 1, ticks: 8 }, { frame: 2, ticks: 8 }]), 'addAnimation: every frame for 8 ticks');
  const b = await m.addAnimation({ name: 'blink', sprite: 0, entries: [{ frame: 2, ticks: 3 }, { frame: 0 }], loop: false, pingPong: true });
  check(b.name === 'blink' && host.graphics().anims[1].flags === S.ANIM_PINGPONG && host.graphics().anims[1].entries[1].ticks === 8, 'addAnimation: entries, flags, default ticks');
  await refuses(m.addAnimation({ sprite: 0, entries: [{ frame: 3 }] }), ['entries[0].frame is 3', 'frames 0 to 2'], 'addAnimation: a missing frame');
  await refuses(m.addAnimation({ sprite: 0, entries: [{ frame: 0, ticks: 0 }] }), ['ticks must be from 1 to 65535'], 'addAnimation: 0 ticks');
  await refuses(m.addAnimation({ sprite: 0, entries: [] }), ['entries needs at least 1 item'], 'addAnimation: no entries');
  const at = await m.animationAt({ animation: 0, tick: 9 });
  check(same(at, { entry: 1, frame: 1, stopped: false }), 'animationAt: tick 9 is entry 1');
  check((await m.animationAt({ animation: 0, tick: 24 })).entry === 0, 'animationAt: loops');
  const set = await m.setAnimation({ animation: 0, loop: false, entries: [{ frame: 1, ticks: 2 }] });
  check(set.loop === false && set.ticks === 2 && (await m.animationAt({ animation: 0, tick: 5 })).stopped, 'setAnimation and a stopped animation');
  await m.addSprite({ frames: 1 });
  await m.setAnimation({ animation: 0, sprite: 1 });
  check(host.graphics().anims[0].sprite === 1 && host.graphics().anims[0].entries[0].frame === 0, 'setAnimation: another sprite keeps entries in its frames');
  const d = await m.duplicateAnimation({ animation: 1 });
  check(d.name === 'blink copy', 'duplicateAnimation');
  await m.renameAnimation({ animation: 2, name: 'wink' });
  await m.moveAnimation({ animation: 2, to: 0 });
  check(same(host.graphics().anims.map((x) => x.name), ['wink', 'anim', 'blink']), 'renameAnimation and moveAnimation');
  await m.deleteAnimation({ animation: 0 });
  check(host.graphics().anims.length === 2, 'deleteAnimation');
  await refuses(m.animationAt({ animation: 4, tick: 0 }), ['There is no animation 4'], 'animationAt: a missing animation');
}

// Tile animations.
{
  const { host, m: m0 } = fresh(), m = track(m0);
  await m.addTileSet({ name: 'water', tiles: 8 });                  // tile set 1, tiles 0-7
  for (let k = 1; k < 8; k++) await m.draw({ target: { tileSet: 1, tile: k }, ops: [{ op: 'pixel', x: 0, y: 0, colour: k }] });
  const a = await m.addAnimation({ tileSet: 1, tile: 2 });
  const g = () => host.graphics();
  check(a.index === 0 && same(g().anims[0], { name: 'anim', tileSet: 1, tile: 2, flags: S.ANIM_LOOP, entries: [2, 3, 4, 5].map((tile) => ({ tile, ticks: 8 })) }),
    'addAnimation: a tile animation of the tile and the next 3, 8 ticks each');
  check(same(host.selection().kind, 'animation'), 'addAnimation selects the tile animation');
  const b = await m.addAnimation({ name: 'torch', tileSet: 1, tile: 7, entries: [{ tile: 7, ticks: 3 }, { tile: 1 }], pingPong: true, loop: false });
  check(b.ticks === 14 && g().anims[1].flags === S.ANIM_PINGPONG, 'addAnimation: a tile animation with entries');
  check(same((await m.addAnimation({ tileSet: 1, tile: 6 })), { index: 2, name: 'anim 2', ticks: 16 }), 'addAnimation: near the end, fewer tiles');
  await refuses(m.addAnimation({ tileSet: 1 }), ['tile is required'], 'addAnimation: tileSet without tile');
  await refuses(m.addAnimation({ tileSet: 1, tile: 8 }), ['tile is 8', 'tiles 1 to 7'], 'addAnimation: a missing tile');
  await refuses(m.addAnimation({ tileSet: 0, tile: 0 }), ['input.tile must be from 1'], 'addAnimation: tile 0');
  await refuses(m.addAnimation({ tileSet: 1, tile: 2, entries: [{ frame: 1 }] }), ['entries[0] has "frame"'], 'addAnimation: frames in a tile animation');
  await refuses(m.addAnimation({ tileSet: 1, tile: 2, entries: [{ ticks: 2 }] }), ['entries[0].tile is required'], 'addAnimation: an entry without a tile');
  await refuses(m.addAnimation({ sprite: 0, entries: [{ tile: 1 }] }), ['entries[0] has "tile"'], 'addAnimation: tiles in an animation of a sprite');
  await refuses(m.addAnimation({ sprite: 0, tileSet: 1, tile: 2 }), ['either sprite'], 'addAnimation: both sprite and tileSet');
  await refuses(m.addAnimation({}), ['either sprite'], 'addAnimation: neither');
  await refuses(m.addAnimation({ sprite: 0, tile: 2 }), ['tile goes with tileSet'], 'addAnimation: a sprite with tile');
  const summary = (await m.getGraphics()).animations[0];
  check(summary.tileSet === 1 && summary.tile === 2 && !('sprite' in summary) && same(summary.entries[0], { tile: 2, ticks: 8 }), 'getGraphics: a tile animation\'s tile set, tile and entries');
  check(same(await m.animationAt({ animation: 0, tick: 17 }), { entry: 2, tile: 4, stopped: false }), 'animationAt: the tile shown');
  const r = await m.renderPng({ animation: 0, tick: 9, scale: 1 });
  check(r.entry === 1 && r.tile === 3 && r.width === 8 && !('frame' in r), 'renderPng: a tile animation at a tick');
  const set = await m.setAnimation({ animation: 0, tile: 3, entries: [{ tile: 3, ticks: 2 }, { tile: 6, ticks: 2 }] });
  check(set.tile === 3 && set.ticks === 4, 'setAnimation: a tile animation\'s tile and entries');
  await refuses(m.setAnimation({ animation: 0, sprite: 0 }), ['is a tile animation'], 'setAnimation: a sprite for a tile animation');
  await refuses(m.setAnimation({ animation: 0, tileSet: 1, tile: 9 }), ['tile is 9', 'tiles 1 to 7'], 'setAnimation: a missing tile');
  await m.addAnimation({ sprite: 0 });                              // animation 3, of a sprite
  await refuses(m.setAnimation({ animation: 3, tileSet: 1 }), ['shows a sprite'], 'setAnimation: a tile set for an animation of a sprite');
  // The tile set changes and the tile animations follow.
  await m.dedupeTiles({ tileSet: 1 });                              // nothing repeats: no change
  check(g().anims[0].tile === 3, 'dedupeTiles: nothing repeated, nothing changed');
  await m.draw({ target: { tileSet: 1, tile: 2 }, ops: [{ op: 'pixel', x: 0, y: 0, colour: 1 }] });   // tile 2 now repeats tile 1
  const dd = await m.dedupeTiles({ tileSet: 1 });
  check(dd.removed === 1 && g().anims[0].tile === 2 && same(g().anims[0].entries.map((e) => e.tile), [2, 5]), 'dedupeTiles: tile animations follow the new numbers');
  await m.setTileSet({ tileSet: 1, tiles: 5 });                     // tiles 0-4
  check(same(g().anims[0].entries.map((e) => e.tile), [2]) && g().anims.filter((x) => x.tileSet === 1).length === 2, 'setTileSet: fewer tiles drop entries and animations of tiles that are gone');
  await m.moveTileSet({ tileSet: 1, to: 0 });
  check(g().anims[0].tileSet === 0 && g().anims.find((x) => x.sprite !== undefined).sprite === 0, 'moveTileSet: tile animations follow');
  await m.setTileSet({ tileSet: 0, tileSize: 16 });
  check(g().anims[0].tile === 1 && g().anims[0].entries[0].tile === 1, 'setTileSet: tileSize 16, tile numbers joined');
  const del = await m.deleteTileSet({ tileSet: 0 });
  check(del.deletedAnimations === 2 && g().anims.length === 1 && g().anims[0].sprite === 0, 'deleteTileSet takes its tile animations');
  await m.undo({});
  check(g().anims.length === 3, 'undo brings the tile set and its tile animations back');
  const saved = await m.saveRgfx({});
  const back = S.readRgfx(S.base64ToBytes(saved.base64));
  check(same(back.anims, g().anims), 'saveRgfx: tile animations round trip');
  const { host: h2, m: m2 } = fresh();
  await m2.openRgfx({ rgfx: saved.base64 });
  await m2.select({ kind: 'animation', index: 0 });
  check(h2.selection().kind === 'animation' && h2.selection().index === 0, 'select: a tile animation');
  // importPng into the tile set with dedupe keeps tile animations right.
  const { host: h3, m: m3 } = fresh();
  await m3.draw({ target: { tileSet: 0, tile: 3 }, ops: [{ op: 'pixel', x: 0, y: 0, colour: 9 }] });
  await m3.addAnimation({ tileSet: 0, tile: 3, entries: [{ tile: 3 }, { tile: 15 }] });
  const png = (await m3.exportPng({ tileSet: 0, tile: 3 })).dataUrl;
  await m3.importPng({ png, into: 'tileSet', index: 0, dedupe: true });
  check(same(h3.graphics().anims[0].entries.map((e) => e.tile), [2, 1]) && h3.graphics().anims[0].tile === 2, 'importPng with dedupe: tile animations follow');
}

// Files, pictures, raw bytes.
{
  const { host, m: m0 } = fresh(), m = track(m0);
  await m.setGraphicsInfo({ name: 'Round trip' });
  await m.draw({ target: { sprite: 0 }, ops: [{ op: 'fillEllipse', x: 2, y: 2, x2: 13, y2: 13, colour: 40 }] });
  await m.addAnimation({ sprite: 0 });
  const saved = await m.saveRgfx({});
  check(saved.name === 'Round_trip.rgfx' && saved.bytes === Buffer.from(saved.base64, 'base64').length, 'saveRgfx: base64 and size');
  const want = await m.getGraphics();
  await m.newGraphics();
  const opened = await m.openRgfx({ rgfx: 'data:application/octet-stream;base64,' + saved.base64 });
  check(same({ ...opened, selection: 0 }, { ...want, selection: 0 }), 'openRgfx of saveRgfx gives the same graphics file (data URL taken)');
  check(same((await m.getPixels({ target: { sprite: 0 } })).rows[7], [0, 0, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 0, 0]), 'and the same pixels');
  await refuses(m.openRgfx({ rgfx: 'not base64!' }), ['rgfx is not valid base64'], 'openRgfx: not base64');
  await refuses(m.openRgfx({ rgfx: b64(stripPng()) }), ['RGFX'], 'openRgfx: not a graphics file');
  const damaged = Buffer.from(saved.base64, 'base64'); damaged[40] ^= 1;
  await refuses(m.openRgfx({ rgfx: b64(damaged) }), ['CRC'], 'openRgfx: a damaged file');

  // importPng
  const strip = b64(stripPng());
  const i1 = await m.importPng({ png: strip, name: 'walk.png' });
  check(i1.kind === 'sprite' && i1.added === 4 && i1.name === 'walk' && i1.width === 64 && host.selection().index === i1.index, 'importPng: a strip into a new sprite of square frames');
  const s1 = host.graphics().sprites[i1.index];
  check(s1.w === 16 && s1.h === 16 && s1.frames.length === 4 && i1.bank === 0 && !i1.newBank, 'importPng: 16 x 16 frames matched to the bank');
  check(S.valueToArgb(S.VFMT_INDEXED8, s1.frames[2][8 * 16 + 8], host.graphics().banks[0]) === 0xFF0000FF && s1.frames[2][0] === 0, 'importPng: the colours and the transparency');
  const i2 = await m.importPng({ png: strip, across: 2, down: 1, format: 'ARGB8888' });
  check(host.graphics().sprites[i2.index].w === 32 && i2.added === 2 && host.graphics().sprites[i2.index].frames[1][8 * 32 + 8] === 0xFF0000FF, 'importPng: across and down, ARGB8888');
  const i3 = await m.importPng({ png: strip, into: 'newTileSet', tileSize: 8, skipEmpty: true, dedupe: true, colours: 'new' });
  const t3 = host.graphics().tilesets[i3.index];
  check(i3.kind === 'tileSet' && i3.added === 16 && i3.newBank && t3.bank === i3.bank && t3.tiles.length === 17, `importPng: a tile set with a new bank (${t3.tiles.length} tiles)`);
  const i4 = await m.importPng({ png: strip, into: 'sprite', index: i1.index });
  check(i4.index === i1.index && host.graphics().sprites[i1.index].frames.length === 8, 'importPng: frames added to a sprite');
  await m.importPng({ png: strip, into: 'sprite', index: i1.index, replace: true });
  check(host.graphics().sprites[i1.index].frames.length === 4, 'importPng: replace');
  await m.importPng({ png: strip, into: 'tileSet', index: 0, replace: true });
  check(host.graphics().tilesets[0].tiles.length === 17, 'importPng: tiles 1 on replaced');
  await refuses(m.importPng({ png: strip, into: 'sprite', index: i1.index, frameWidth: 8 }), ['frameWidth is for into "newSprite"'], 'importPng: a frame size for an existing sprite');
  await refuses(m.importPng({ png: strip, into: 'sprite', index: 0, format: 'RGB565' }), ['format must be left out'], 'importPng: another format for an existing sprite');
  await refuses(m.importPng({ png: strip, into: 'sprite', index: 0, colours: 'new' }), ['only for a new sprite or tile set'], 'importPng: a new bank for an existing sprite');
  await refuses(m.importPng({ png: b64(new Uint8Array([1, 2, 3])) }), ['PNG'], 'importPng: not a PNG');
  await refuses(m.importPng({ png: strip, frameWidth: 300 }), ['input.frameWidth must be from 1 to 256'], 'importPng: frames too wide');

  // exportPng: a palette PNG of the bank, which imports back to the same colour numbers
  const e1 = await m.exportPng({ sprite: i1.index });
  const pic = S.decodePng(S.base64ToBytes(e1.dataUrl));
  check(e1.width === 64 && e1.height === 16 && pic.palette && same(Array.from(pic.indices.slice(8 * 64, 8 * 64 + 64)), Array.from(S.frameSheet(host.graphics().sprites[i1.index]).buf.slice(8 * 64, 8 * 64 + 64))), 'exportPng: a palette PNG of the frames');
  const e2 = await m.exportPng({ sprite: i1.index, frame: 1, scale: 3 });
  check(e2.width === 48 && e2.height === 48, 'exportPng: one frame, scaled');
  const e3 = await m.exportPng({ tileSet: 0 });
  check(e3.width === 128 && e3.height === 16, 'exportPng: a tile sheet, 16 tiles a row');
  check((await m.exportPng({ tileSet: 0, tile: 3 })).width === 8, 'exportPng: one tile');
  await refuses(m.exportPng({}), ['Give one of'], 'exportPng: nothing');
  await refuses(m.exportPng({ sprite: 0, tile: 1 }), ['"tile" goes with "tileSet"'], 'exportPng: a tile of a sprite');
  // exportBin
  const tb = await m.exportBin({ kind: 'tileSet', index: 0 });
  check(tb.bytes === 17 * 64 && Buffer.from(tb.base64, 'base64').length === tb.bytes, 'exportBin: a tile set, a byte a pixel');
  check((await m.exportBin({ kind: 'sprite', index: i2.index })).bytes === 2 * 32 * 16 * 4, 'exportBin: an ARGB8888 sprite');
  check((await m.exportBin({ kind: 'palettes' })).bytes === host.graphics().banks.length * 1024, 'exportBin: the palettes');
  await refuses(m.exportBin({ kind: 'sprite' }), ['index is required'], 'exportBin: no index');
  // renderPng
  const r1 = await m.renderPng({ sprite: i1.index, frame: 3, scale: 2, background: '#000000' });
  const rp = S.decodePng(S.base64ToBytes(r1.dataUrl));
  check(r1.width === 32 && rp.argb[0] === 0xFF000000 && rp.argb[16 * 32 + 16] === 0xFFFFFF00, 'renderPng: scaled, background behind transparent pixels');
  const r2 = await m.renderPng({ animation: 0, tick: 0, scale: 1 });
  check(r2.entry === 0 && r2.frame === 0 && S.decodePng(S.base64ToBytes(r2.dataUrl)).argb[0] === 0, 'renderPng: an animation at a tick; transparent stays transparent');
  check((await m.renderPng({ tileSet: 0 })).width === 512, 'renderPng: a whole tile set');
  await refuses(m.renderPng({ sprite: 0, scale: 33 }), ['input.scale must be from 1 to 32'], 'renderPng: too big a scale');
  await refuses(m.renderPng({ sprite: 0, background: 'black' }), ['background', 'is not a colour'], 'renderPng: a bad background');
}

// ---------------------------------------------------------------- 4. undo and redo

{
  const { host, m: m0 } = fresh(), m = track(m0);
  check((await m.undo({})).done === false && (await m.redo({})).done === false, 'nothing to undo or redo');
  const frame0 = host.graphics().sprites[0].frames[0];
  await m.draw({ target: { sprite: 0 }, ops: [{ op: 'fillRect', x: 0, y: 0, x2: 15, y2: 15, colour: 50 }] });
  check(frame0.every((v) => v === 0), 'the frame before the call is not changed in place');
  await m.addFrame({ sprite: 0, copyOf: 0 });
  check(host.graphics().sprites[0].frames.length === 2, 'two calls');
  check((await m.undo()).done && host.graphics().sprites[0].frames.length === 1 && host.graphics().sprites[0].frames[0][0] === 50, 'undo one call');
  await m.undo();
  check(host.graphics().sprites[0].frames[0][0] === 0, 'undo the draw');
  await m.redo(); await m.redo();
  check(host.graphics().sprites[0].frames.length === 2 && host.graphics().sprites[0].frames[1][0] === 50, 'redo both');
  await m.getGraphics(); await m.getPixels({ target: { sprite: 0 } }); await m.select({ kind: 'tileSet', index: 0 });
  check(host.undoSteps === 2, 'reading and selecting make no undo steps');
  // change() for the page's own changes (the Import dialog)
  const pic = S.decodePng(stripPng());
  const r = m0.change(() => S.importPicture(host.graphics(), pic, { into: 'sprite', index: null, frameWidth: 16, frameHeight: 16, format: S.VFMT_INDEXED8, colours: 'bank', bank: 0, name: 'x.png' }));
  check(r.added === 4 && host.undoSteps === 3, 'change(): importPicture as one undo step');
  try { m0.change(() => { host.graphics().name = 'half done'; throw new Error('stop'); }); } catch { /* expected */ }
  check(host.graphics().name === 'Untitled' && host.undoSteps === 3, 'change(): a failure is rolled back');
  await m.undo();
  await refuses(m.addFrame({ sprite: 9 }), ['There is no sprite 9'], 'a failing call after an undo');
  check((await m.redo()).done && host.undoSteps === 3, 'a failed call leaves the redo steps');
  check(same(S.guessFrame(64, 16), [16, 16]) && same(S.guessFrame(16, 64), [16, 16]) && same(S.guessFrame(40, 30), [40, 30]) && same(S.guessFrame(512, 300), [256, 150]), 'guessFrame');
}

{
  const notUsed = S.API_TOOLS.filter((t) => !t.page && !t.files && !used.has(t.name)).map((t) => t.name);
  check(!notUsed.length, `every tool was called (not: ${notUsed.join(', ')})`);
}

// ---------------------------------------------------------------- 5. WebMCP, in each shape

{
  const { m } = fresh();
  // (a) window.toolManager
  {
    const reg = [];
    let waited = null;
    const tm = { registerTool: (tool, opts) => { reg.push({ tool, opts }); return Promise.resolve(); }, waitForToolsUntil: (p) => { waited = p; } };
    const w = S.registerWebMcp(m, { window: { toolManager: tm, modelContext: { registerTool: () => check(false, 'toolManager comes first') } }, navigator: {}, document: {} });
    await w.ready;
    check(w.form === 'toolManager' && w.tools === m.tools.length && reg.length === m.tools.length, 'toolManager: every tool registered');
    check(waited instanceof Promise, 'toolManager: waitForToolsUntil given the registration');
    const gp = reg.find((x) => x.tool.name === 'getGraphics').tool, ad = reg.find((x) => x.tool.name === 'addSprite').tool;
    const nl = gp.naturalLanguageProperties;
    check(nl.title === 'Describe the graphics file' && nl.inputSchema.type === 'object' && same(nl.outputSchema, { type: 'object' }) && nl.annotations.readOnlyHint === true && ad.naturalLanguageProperties.annotations.readOnlyHint === false, 'toolManager: title, schemas, readOnlyHint');
    const r = await ad.execute({ width: 8, height: 8 }, { signal: new AbortController().signal });
    check(r.index === 1 && (await m.getGraphics()).sprites.length === 2, 'toolManager: a call changes the graphics file');
    const bad = await ad.execute({ width: 999 }, {});
    check(same(bad, { error: 'input.width must be from 1 to 256, not 999.' }), 'toolManager: an error as { error }');
    check(reg.every((x) => x.opts.signal && !x.opts.signal.aborted), 'toolManager: a signal each, not aborted');
    w.unregister();
    check(reg.every((x) => x.opts.signal.aborted), 'toolManager: unregister aborts the signal');
  }
  // (b) modelContext.registerTool, on navigator, else document, else window
  for (const where of ['navigator', 'document', 'window']) {
    const reg = [], gone = [];
    const mc = { registerTool: (t) => { reg.push(t); }, unregisterTool: (n) => gone.push(n), provideContext: () => check(false, 'registerTool comes before provideContext') };
    const scope = { window: {}, navigator: {}, document: {} };
    scope[where].modelContext = mc;
    const w = S.registerWebMcp(m, scope);
    check(w.form === 'registerTool' && reg.length === m.tools.length, `registerTool on ${where}: every tool`);
    const t = reg.find((x) => x.name === 'getPalette');
    check(t.title === 'Read a palette bank' && t.inputSchema.properties.bank && t.annotations.readOnlyHint === true && !('naturalLanguageProperties' in t), `registerTool on ${where}: the tool's fields`);
    const r = await t.execute({ bank: 0 });
    check(r.content[0].type === 'text' && JSON.parse(r.content[0].text).colours.length === 256 && r.structuredContent.colours.length === 256 && !r.isError, `registerTool on ${where}: the result as text content`);
    const pic = await reg.find((x) => x.name === 'renderPng').execute({ sprite: 0, scale: 2 });
    check(pic.content[0].type === 'image' && S.decodePng(S.base64ToBytes(pic.content[0].data)).width === 32 && !JSON.stringify(pic).includes('data:image'), `registerTool on ${where}: a picture as an image item`);
    const e = await t.execute({ bank: 9 });
    check(e.isError === true && e.content[0].text.startsWith('There is no bank 9'), `registerTool on ${where}: an error with isError`);
    w.unregister();
    check(gone.length === m.tools.length, `registerTool on ${where}: unregister by name`);
  }
  // (c) modelContext.provideContext
  {
    let given = null, cleared = false;
    const w = S.registerWebMcp(m, { window: {}, navigator: { modelContext: { provideContext: (c) => { given = c; }, clearContext: () => { cleared = true; } } }, document: {} });
    check(w.form === 'provideContext' && given.tools.length === m.tools.length, 'provideContext: every tool at once');
    const t = given.tools.find((x) => x.name === 'renderPng');
    const r = await t.execute({ sprite: 0, scale: 1 });
    const png = S.decodePng(S.base64ToBytes(r.content[0].data || ''));
    check(r.content[0].type === 'image' && r.content[0].mimeType === 'image/png' && png.width === 16 && png.height === 16, 'provideContext: a picture as an image item');
    check(r.content[1].type === 'text' && same(JSON.parse(r.content[1].text), { width: 16, height: 16 }) && !('dataUrl' in r.structuredContent), 'provideContext: the picture\'s size as text, without the data URL');
    const e = await t.execute({ sprite: 0, scale: 0 });
    check(e.isError && e.content[0].text.includes('input.scale'), 'provideContext: an error');
    const u = await given.tools.find((x) => x.name === 'undo').execute({});
    check(JSON.parse(u.content[0].text).done === true, 'provideContext: undo through WebMCP');
    w.unregister();
    check(cleared, 'provideContext: unregister clears the context');
  }
  // none
  const w = S.registerWebMcp(m, { window: {}, navigator: {}, document: {} });
  check(w.form === null && w.tools === 0, 'without WebMCP nothing is registered');
}

// ---------------------------------------------------------------- 6. documentation and the page's copy

{
  check(fs.readFileSync(API_MD, 'utf8') === apiDoc(), 'docs/api.md is up to date (node scripts/api-doc.mjs)');
  const readme = fs.readFileSync(README, 'utf8');
  check(readme === readmeWith(readme), 'the README\'s tool list is up to date (node scripts/api-doc.mjs)');
  for (const t of S.API_TOOLS) check(apiDoc().includes(`### ${t.name}\n`), `docs/api.md describes ${t.name}`);
  const box = { TextDecoder, TextEncoder };
  box.globalThis = box;
  vm.runInNewContext(bundle(), box);
  const PS = box.SPRITES, pm = PS.makeApi(PS.memoryHost());
  check(PS.API_TOOLS.length === S.API_TOOLS.length && typeof PS.registerWebMcp === 'function', 'the page\'s copy has the API and WebMCP');
  await pm.setGraphicsInfo({ name: 'In the page' });
  check((await pm.addSprite({ width: 4, height: 4 })).index === 1 && (await pm.getGraphics()).name === 'In the page', 'the page\'s copy runs the tools');
}

console.log(`${checks - failed}/${checks} API checks passed`);
if (failed) process.exit(1);
