#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// docs/api.md and the tool list in README.md, made from the tool table
// (src/api.js, API_TOOLS), so they never drift from it:
//
//     node scripts/api-doc.mjs            write them
//     node scripts/api-doc.mjs --check    exit 1 if either is out of date
//
// npm run build writes them; npm test checks them.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { API_TOOLS, API_VERSION } from '../src/api.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const API_MD = path.join(ROOT, 'docs', 'api.md');
export const README = path.join(ROOT, 'README.md');
const START = '<!-- tools: made by scripts/api-doc.mjs -->', END = '<!-- /tools -->';

const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
function typeText(s) {
  if (s.enum) return s.enum.map((v) => `\`${JSON.stringify(v)}\``).join(' / ');
  const t = [].concat(s.type || 'any').join(' or ');
  if (t === 'array' && s.items) return `array of ${s.items.type === 'object' ? 'objects' : typeText(s.items)}`;
  if (s.minimum !== undefined) return `${t} ${s.minimum} to ${s.maximum}`;
  return t;
}
function fields(schema, prefix = '') {
  const rows = [];
  for (const [k, s] of Object.entries(schema.properties || {})) {
    const req = (schema.required || []).includes(k) ? 'yes' : s.default !== undefined ? `no (${JSON.stringify(s.default)})` : 'no';
    rows.push(`| \`${prefix}${k}\` | ${cell(typeText(s))} | ${req} | ${cell(s.description || '')} |`);
    if (s.type === 'object' && s.properties) rows.push(...fields(s, `${prefix}${k}.`));
    if (s.type === 'array' && s.items && s.items.type === 'object') rows.push(...fields(s.items, `${prefix}${k}[].`));
  }
  return rows;
}
const kindText = (t) => (t.page ? 'Page only (the editor itself, not the graphics file).' : t.files ? 'MCP server only (files on disk).' + (t.readOnly ? '' : ' Changes the graphics file: one undo step.') : t.readOnly ? 'Reads only.' : t.bare ? 'Changes the editor, not the graphics file.' : 'Changes the graphics file: one undo step.');

export function apiDoc() {
  const out = [`# The editor's API (version ${API_VERSION})`, '',
    'Made by `scripts/api-doc.mjs` from the tool table in `src/api.js`; do not edit by hand.', '',
    'Every tool is a method of `document.minoarc.sprites` in the editor page, taking one input object and returning a promise',
    'of a plain JSON object: `await document.minoarc.sprites.addSprite({ width: 32, height: 32 })`, or',
    '`document.minoarc.sprites.call(\'addSprite\', { ... })`. Where the browser has WebMCP, the same tools are registered as',
    'WebMCP tools of the same names, and the local MCP server (`mcp/server.mjs`) offers them to MCP clients such as Claude',
    'Code, with tools for files on disk besides. Bad input is refused with an Error that names the field; a tool that fails',
    'changes nothing.',
    'Every tool that changes the graphics file is one undo step, so Undo in the editor takes it back.', '',
    'Numbers count from 0. Sizes and coordinates are in pixels, x from the left and y from the top; animation times are',
    'ticks of 1/60 s. Formats are `INDEXED8` (colour numbers 0-255 of a palette bank, 0 transparent), `RGB565` and',
    '`ARGB8888`; their pixels are written `"#rrggbb"`, `"#rrggbbaa"` or `"transparent"`. Files and pictures travel as',
    'base64 or data URLs.', '', '## Tools', ''];
  for (const t of API_TOOLS) out.push(`- [\`${t.name}\`](#${t.name.toLowerCase()}): ${t.title}`);
  for (const t of API_TOOLS) {
    out.push('', `### ${t.name}`, '', `**${t.title}.** ${kindText(t)}`, '', t.description, '');
    const rows = fields(t.inputSchema);
    if (rows.length) out.push('| Field | Type | Required | Description |', '| --- | --- | --- | --- |', ...rows);
    else out.push('No input: `{}`.');
  }
  return out.join('\n') + '\n';
}

export const readmeTools = () => API_TOOLS.map((t) => `- \`${t.name}\`: ${t.title}${t.page ? ' (page only)' : t.files ? ' (MCP server only)' : ''}`).join('\n');
export function readmeWith(text) {
  const a = text.indexOf(START), b = text.indexOf(END);
  if (a < 0 || b < a) throw new Error(`README.md must hold ${START} ... ${END}`);
  return text.slice(0, a + START.length) + '\n' + readmeTools() + '\n' + text.slice(b);
}

function main() {
  const check = process.argv.includes('--check');
  const want = [[API_MD, apiDoc()], [README, readmeWith(fs.readFileSync(README, 'utf8'))]];
  let stale = 0;
  for (const [file, text] of want) {
    const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (have === text) continue;
    if (check) { console.log(`${path.relative(ROOT, file)} is out of date: run node scripts/api-doc.mjs`); stale++; }
    else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); console.log(`wrote ${path.relative(ROOT, file)}`); }
  }
  if (stale) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
