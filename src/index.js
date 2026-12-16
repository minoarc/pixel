// SPDX-License-Identifier: GPL-3.0-only
// Minoarc graphics: the library of the editor (page/index.html) and the
// converters. The chunk container, the console's pixel formats, palettes
// and quantisation, PNG reading and writing, .rgfx files (palettes, tile
// sets, sprites, and animations of sprites and of tiles), pictures and sheets; the editor's functions
// as tools for scripts and AI agents (api.js), and offered through WebMCP.
//
// The modules of src/ as one object: `import SPRITES from` this file (Node),
// or the page's inlined copy (scripts/build.mjs), which sets globalThis.SPRITES.

import { FormatError, bytesText, concatBytes, crc32, readChunks, textBytes, writeChunks } from './container.js';
import { EXTRA_COLOURS, defaultPalette, makePalette, medianCut, nearestIndex, quantize } from './quantize.js';
import { BYTES_PER_PIXEL, FORMAT_NAMES, RGB565_TRANSPARENT, TRANSPARENT, VFMT_ARGB8888, VFMT_INDEXED8, VFMT_RGB565, argbToHex, argbToRgb565, argbToValue, convertPixels, fromArgb, hexToArgb, isTransparent, packPixels, rgb565ToArgb, toArgb, unpackPixels, validFormat, valueToArgb } from './pixels.js';
import { adler32, inflate, zlibInflate } from './inflate.js';
import { deflate, zlibDeflate } from './deflate.js';
import { decodePng, encodePng, isPng } from './png.js';
import { ANIM_LOOP, ANIM_PINGPONG, MAX_ENTRIES, MAX_FRAMES, MAX_SPRITE, MAX_TILES, NAME_BYTES, RGFX_DVER, EDITOR_TAG, animEntryAt, animPath, animPicture, applyOrder, bankColours, checkGraphics, dateText, fitName, isTileAnim, moveOrder, newAnim, newGraphics, newSprite, newTileAnim, newTileSet, paletteBytes, readRgfx, remapFrames, remapSprites, remapTileSets, remapTiles, retileMap, spriteBytes, textDate, tilesetBytes, writeRgfx } from './rgfx.js';
import { allOf, cropBuffer, cutSheet, dedupeTiles, ellipsePoints, flipH, flipV, floodPoints, linePoints, rectPoints, resizeBuffer, rotate90, sameBuffer, sheetOf, shiftWrap } from './draw.js';
import { TILE_SHEET_COLS, convertAsset, frameSheet, pictureFrames, pictureTiles, pictureValues, sheetPng, tileSheet } from './assets.js';
import { API_TOOLS, API_VERSION, base64ToBytes, bytesToBase64, checkInput, colourHex, fixSelection, guessFrame, importPicture, makeApi, memoryHost, parseColour, pixelJson, pixelValue, graphicsSummary, retileSet, toolInfo } from './api.js';
import { mcpContent, registerWebMcp } from './webmcp.js';

const SPRITES = {
  FormatError, bytesText, concatBytes, crc32, readChunks, textBytes, writeChunks,
  EXTRA_COLOURS, defaultPalette, makePalette, medianCut, nearestIndex, quantize,
  BYTES_PER_PIXEL, FORMAT_NAMES, RGB565_TRANSPARENT, TRANSPARENT, VFMT_ARGB8888, VFMT_INDEXED8, VFMT_RGB565, argbToHex, argbToRgb565,
  argbToValue, convertPixels, fromArgb, hexToArgb, isTransparent, packPixels, rgb565ToArgb, toArgb, unpackPixels, validFormat, valueToArgb,
  adler32, inflate, zlibInflate, deflate, zlibDeflate, decodePng, encodePng, isPng,
  ANIM_LOOP, ANIM_PINGPONG, MAX_ENTRIES, MAX_FRAMES, MAX_SPRITE, MAX_TILES, NAME_BYTES, RGFX_DVER, EDITOR_TAG, animEntryAt, animPath, animPicture,
  applyOrder, bankColours, checkGraphics, dateText, fitName, isTileAnim, moveOrder, newAnim, newGraphics, newSprite, newTileAnim, newTileSet, paletteBytes, readRgfx,
  remapFrames, remapSprites, remapTileSets, remapTiles, retileMap, spriteBytes, textDate, tilesetBytes, writeRgfx,
  allOf, cropBuffer, cutSheet, dedupeTiles, ellipsePoints, flipH, flipV, floodPoints, linePoints, rectPoints, resizeBuffer, rotate90,
  sameBuffer, sheetOf, shiftWrap,
  TILE_SHEET_COLS, convertAsset, frameSheet, pictureFrames, pictureTiles, pictureValues, sheetPng, tileSheet,
  API_TOOLS, API_VERSION, base64ToBytes, bytesToBase64, checkInput, colourHex, fixSelection, guessFrame, importPicture, makeApi, memoryHost,
  parseColour, pixelJson, pixelValue, graphicsSummary, retileSet, toolInfo,
  mcpContent, registerWebMcp,
};
export default SPRITES;
