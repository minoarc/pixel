// SPDX-License-Identifier: GPL-3.0-only
// Minoarc graphics: the library of the editor (page/index.html) and the
// converters. The chunk container, the console's pixel formats, palettes
// and quantisation, PNG reading and writing, .rgfx files (palettes, images
// used as sprites or tiles, and their animations), pictures and sheets; the editor's functions
// as tools for scripts and AI agents (api.js), and offered through WebMCP.
//
// The modules of src/ as one object: `import PIXELS from` this file (Node),
// or the page's inlined copy (scripts/build.mjs), which sets globalThis.PIXELS.

import { FormatError, bytesText, concatBytes, crc32, readChunks, textBytes, writeChunks } from '../lib/chunks.mjs';
import { EXTRA_COLOURS, defaultPalette, makePalette, medianCut, nearestIndex, quantize } from './quantize.js';
import { BYTES_PER_PIXEL, FORMAT_NAMES, RGB565_TRANSPARENT, TRANSPARENT, VFMT_ARGB8888, VFMT_INDEXED8, VFMT_RGB565, argbToHex, argbToRgb565, argbToValue, convertPixels, fromArgb, hexToArgb, isTransparent, packPixels, rgb565ToArgb, toArgb, unpackPixels, validFormat, valueToArgb } from './pixels.js';
import { adler32, deflate, inflate, zlibDeflate, zlibInflate } from '../lib/deflate.mjs';
import { decodePng, encodePng, isPng } from '../lib/png.mjs';
import { base64ToBytes, bytesToBase64 } from '../lib/base64.mjs';
import { KINDS, appUrl, fileAddress, kindOfFileName, readAddress } from '../lib/kinds.mjs';
import { escapeHtml, formatAgo, formatDate, formatSize, plural } from '../lib/text.mjs';
import { ANIM_LOOP, ANIM_PINGPONG, MAX_ENTRIES, MAX_FRAMES, MAX_SIZE, NAME_BYTES, RGFX_DVER, EDITOR_TAG, IMAGE_TAG, animEntryAt, animPath, animPicture, applyOrder, bankColours, checkGraphics, dateText, fitName, imageBytes, insertMap, moveOrder, newAnim, newGraphics, newImage, orderMap, paletteBytes, readRgfx, remapFrames, remapImages, retileMap, textDate, tileSizeOf, writeRgfx } from './rgfx.js';
import { allOf, cropBuffer, cutSheet, dedupeFrames, ellipsePoints, flipH, flipV, floodPoints, linePoints, rectPoints, resizeBuffer, rotate90, sameBuffer, sheetOf, shiftWrap } from './draw.js';
import { SHEET_COLS, convertImage, frameSheet, pictureFrames, pictureValues, sheetPng } from './assets.js';
import { checkInput, makeToolApi, plainJson, schema, toolInfo } from '../lib/tools.mjs';
import { API_TOOLS, API_VERSION, colourHex, fixSelection, guessFrame, importPicture, makeApi, memoryHost, parseColour, pixelJson, pixelValue, graphicsSummary, retileImage } from './api.js';
import { mcpContent, registerWebMcp } from '../lib/webmcp.mjs';

const PIXELS = {
  FormatError, bytesText, concatBytes, crc32, readChunks, textBytes, writeChunks,
  EXTRA_COLOURS, defaultPalette, makePalette, medianCut, nearestIndex, quantize,
  BYTES_PER_PIXEL, FORMAT_NAMES, RGB565_TRANSPARENT, TRANSPARENT, VFMT_ARGB8888, VFMT_INDEXED8, VFMT_RGB565, argbToHex, argbToRgb565,
  argbToValue, convertPixels, fromArgb, hexToArgb, isTransparent, packPixels, rgb565ToArgb, toArgb, unpackPixels, validFormat, valueToArgb,
  adler32, inflate, zlibInflate, deflate, zlibDeflate, decodePng, encodePng, isPng,
  ANIM_LOOP, ANIM_PINGPONG, MAX_ENTRIES, MAX_FRAMES, MAX_SIZE, NAME_BYTES, RGFX_DVER, EDITOR_TAG, IMAGE_TAG, animEntryAt, animPath, animPicture,
  applyOrder, bankColours, checkGraphics, dateText, fitName, imageBytes, insertMap, moveOrder, newAnim, newGraphics, newImage, orderMap, paletteBytes, readRgfx,
  remapFrames, remapImages, retileMap, textDate, tileSizeOf, writeRgfx,
  allOf, cropBuffer, cutSheet, dedupeFrames, ellipsePoints, flipH, flipV, floodPoints, linePoints, rectPoints, resizeBuffer, rotate90,
  sameBuffer, sheetOf, shiftWrap,
  SHEET_COLS, convertImage, frameSheet, pictureFrames, pictureValues, sheetPng,
  KINDS, appUrl, fileAddress, kindOfFileName, readAddress,
  escapeHtml, formatAgo, formatDate, formatSize, plural,
  makeToolApi, plainJson, schema,
  API_TOOLS, API_VERSION, base64ToBytes, bytesToBase64, checkInput, colourHex, fixSelection, guessFrame, importPicture, makeApi, memoryHost,
  parseColour, pixelJson, pixelValue, graphicsSummary, retileImage, toolInfo,
  mcpContent, registerWebMcp,
};
export default PIXELS;
