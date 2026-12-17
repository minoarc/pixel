# Minoarc Pixels

A sprite and tile editor for Minoarc graphics (`.rgfx`) that runs in the
browser: draw palettes, images (a game's sprites or tiles) and their
animations, open and
save graphics files, and import and export PNG pictures. Files are read in
the browser and never uploaded.

**Live:** https://minoarc.com/pixels/

## The code

A Node package with no dependencies (Node 24.22.1 or later):

| Path | What it is |
| --- | --- |
| `page/` | the page (`index.html`) and the editor (`app.js`) |
| `src/` | the graphics library, ES modules: the chunk container (`lib/chunks.mjs`, from minoarc/library), palettes and quantisation (`quantize.js`), the console's pixel formats (`pixels.js`), deflate decompression and compression (`lib/deflate.mjs`, from minoarc/library), PNG reading and writing (`lib/png.mjs`, from minoarc/library), `.rgfx` files (`rgfx.js`), drawing and sheets (`draw.js`), pictures to assets and back (`assets.js`), the tools for scripts and agents (`api.js`) and their WebMCP registration (`lib/webmcp.mjs`, from minoarc/library); `index.js` gathers them as one object |
| `converters/` | `png2rgfx.js` and `rgfx2png.js`: PNG pictures to graphics files and back from the command line, on the same library |
| `scripts/build.mjs` | builds `dist/index.html`: the page with the library (its modules joined into one script) and the editor inlined |
| `mcp/` | the MCP server (`server.mjs`), on `lib/mcp.mjs` (the protocol) and `lib/root-files.mjs` (files inside the root folder) |
| `scripts/api-doc.mjs` | writes `docs/api.md` and the tool list in this README from the tool table |
| `docs/api.md` | every tool of the API, with its input fields |
| `scripts/serve.mjs` | serves `dist/` on `127.0.0.1` to try the page over http |
| `lib/minoarc-store.js` | the shared project store, a byte-for-byte copy from minoarc/library (its `browser/` part; the `.mjs` files below come from its `core/` part, which runs without a browser): `npm run sync-library` (`scripts/sync-library.mjs`) refreshes it, and a test fails when the copy drifts; never edit it here |
| `lib/chunks.mjs` | the Minoarc chunk container, CRC-32 and UTF-8 helpers, an ES module copied from minoarc/library the same way; `src/` imports it; never edit it here |
| `lib/deflate.mjs` | deflate, zlib and gzip, an ES module copied from minoarc/library the same way; `src/` imports it; never edit it here |
| `lib/png.mjs` | PNG reading and writing, an ES module copied from minoarc/library the same way; it imports `chunks.mjs` and `deflate.mjs` beside it; never edit it here |
| `lib/webmcp.mjs` | the WebMCP registration and `mcpContent` (a tool's result as MCP content, for the page and `mcp/server.mjs`), an ES module copied from minoarc/library the same way; never edit it here |
| `lib/base64.mjs` | bytes to base64 and back (also from a data URL), an ES module copied from minoarc/library the same way; never edit it here |
| `lib/minoarc-files.js` | saving, opening and dropped files for the page (the browser's dialogs, else a download or the file input), a classic script copied from minoarc/library the same way and inlined by the build; never edit it here |
| `lib/kinds.mjs` | the file kinds and their apps, and the page's address (`?project=…&graphics=…`), an ES module copied from minoarc/library the same way; never edit it here |
| `lib/text.mjs` | HTML escaping, counted nouns, sizes and dates, an ES module copied from minoarc/library the same way; never edit it here |
| `lib/tools.mjs` | the tool table core: schema builders, the input check and the call wrapper that `src/api.js` builds the API on; an ES module copied from minoarc/library the same way; never edit it here |
| `lib/mcp.mjs` | the MCP protocol handler and stdio transport the server runs; an ES module copied from minoarc/library the same way; never edit it here |
| `lib/root-files.mjs` | the server's files, kept inside the root folder: paths out of it, also through links, are refused, and nothing is written through a link (Node only); copied from minoarc/library's `node/` the same way; never edit it here |
| `lib/build-tools.mjs`, `lib/serve.mjs` | the build steps (joining the modules, filling the page, keeping `lib/` in step) and the local web server that `scripts/build.mjs`, `scripts/sync-library.mjs` and `scripts/serve.mjs` run; copied from minoarc/library's `node/` the same way; never edit them here |
| `lib/minoarc-theme.css` | the shared Minoarc look (palette in dark and light, header, buttons, dialogs, footer), which the build inlines before the page's own CSS; copied from minoarc/library the same way; never edit it here |
| `lib/minoarc-picker.js` | the shared project picker the page shows with no project in the address, copied from minoarc/library the same way; never edit it here |
| `test/` | the tests |
| `.github/workflows/pages.yml` | tests every push and pull request; on `main`, builds the page and publishes it to GitHub Pages |

```sh
npm test                                          # the tests
npm run build                                     # dist/index.html, which opens straight from disk
npm run serve                                     # http://127.0.0.1:8000/
npm run png2rgfx -- tiles.png --tile 8            # a PNG to an image of 8 x 8 tiles (tiles.rgfx)
npm run png2rgfx -- hero.png --sprite 16x24 --origin 8,23 -o hero.rgfx   # a sprite sheet to an image of frames
npm run rgfx2png -- hero.rgfx --raw               # its pictures as PNG, and the raw bytes
```

The library's modules keep to a form `scripts/build.mjs` joins without a bundler:
one-line `import { ... } from './x.js'`, `export` only in front of
top-level declarations, and top-level names unique across `src/`.

## The file format

`.rgfx` is the Minoarc graphics format, specified in the minoarc/minoarc
repository's `docs/graphics-format.md`, with its chunks in
`docs/file-chunks.md` and the container in `docs/container-format.md`.

The editor writes `DVER` 2, where sprites and tiles are one kind of asset:
an **image** (`PIXL` chunk) of one or more frames of the same size, format
and bank, with an origin. Whether an image is a sprite or a tile set is the
game's choice when it loads it: an 8 × 8 or 16 × 16 image can be used as
tiles, frame n being tile n (tile 0 is the empty tile a tile map shows as
nothing). A `PIXL` chunk is laid out as version 1's `SPRT` was: a 16-byte
name, width and height (uint16), format and bank (uint8), the frame count
(uint16), the origin (int16 x, y), then the frames' pixels. An `ANIM`
chunk is a 16-byte name, the image (uint16), flags (uint8: 1 loop,
2 ping-pong), a zero byte, the entry count (uint16), the tile it animates
(uint16, 0 for none), then entries of a frame and ticks (uint16 each). An
animation with a tile is a tile animation, as water or a torch: wherever a
tile map places that tile, the game shows each entry's frame in turn by
copying its pixels over the tile's in video memory.

Version 1 files (separate `TILE` and `SPRT` chunks) still open: a tile set
becomes an image of its tiles, a sprite an image of its frames, and the
file is saved as version 2. Everything is stored exactly as the video
driver reads it: a game copies an image's pixels to video memory for a
layer's `tiles_offset` or a `Sprite.image_offset`, and the `PALT` colours
to the frame's palette banks.

- **Pixel formats** are the console's: INDEXED8 (one byte, index 0
  transparent, colours from 16 palette banks of 256 ARGB8888), RGB565
  (little-endian uint16, magenta `0xF81F` transparent) and ARGB8888
  (little-endian `0xAARRGGBB`, alpha 0 transparent).
- **`xSTD`** is the editor's private chunk (in the Minoarc chunk container,
  tags starting with `x` are private, and readers skip them): the editor's
  state as JSON, the selected asset, tool, zoom, grids and colours, so a
  graphics file opens as it was left.
- Reading checks every rule of the format: the header, every chunk's
  length, padding and CRC, the required `NAME` and `DVER` (1 or 2; another
  value is refused as an unsupported version, not as damage), the order of
  metadata, palettes and the rest, chunks that may not repeat, every
  field's range, exact lengths, and that every animation names an image,
  frames and a tile the file has.

## The editor

- **Graphics:** New, Open (`.rgfx`, or a PNG to import), Save and Save as
  (back to the file through the File System Access API where the browser
  has it, a download elsewhere), and the file's name, author, licence,
  date, version and notes.
- **Projects:** graphics files are kept in the browser, in projects of the
  shared Minoarc store that Voices and the studio project manager
  (https://minoarc.com/studio/) use too, as `docs/projects.md` of
  minoarc/library describes. Without a project in the address the page
  asks for one: pick a project kept in this browser, or make a new one. The
  address holds the project and the graphics file
  (`?project=…&graphics=…`), so a reload, a bookmark or a second tab lands
  in the same place. The dropdown beside the Graphics header switches
  between the project's graphics files or makes a new one, and Delete
  removes the open one. New and Open add a graphics file to the project and
  keep the one open before. A graphics file changed in another tab is not
  saved over until you choose which version to keep. Renaming, deleting,
  exporting and importing whole projects belong to the studio.
- **Assets:** lists of palette banks, images and animations to add,
  duplicate, delete, rename and reorder; reordering or deleting images and
  frames keeps the animations showing the same pictures.
- **Drawing:** a zoomable canvas with pixel and tile grids; pencil, eraser,
  line, rectangle and ellipse (outlined or filled), flood fill, eyedropper,
  a rectangular selection to move, copy, cut and paste (between frames and
  images, colours converted), flips, quarter turns and shifts
  with wrap-around, and undo and redo of every change. The left mouse
  button draws in the primary colour, the right in the secondary.
- **Images** up to 256 × 256 with up to 65535 frames: one frame at a time
  with a strip of frames, an onion skin of the previous frame and an origin
  (hot spot) set with its tool, or all frames as a **sheet** of 16 a row
  (`S`), the usual tile sheet for an image of 8 × 8 or 16 × 16 tiles, where
  frame n is tile n and frame 0 the empty tile. Such an image can change tile
  size, and duplicate frames can be left out.
- **Animations:** entries of a frame and a number of ticks (1/60 s), loop
  and ping-pong, and a preview that plays at the console's speed. An
  animation can animate a tile, as water or a torch does (Add animation
  with a sheet shown makes one of the current frame): wherever a tile map
  places that tile, the game shows each entry's frame in turn, by copying
  its pixels over the tile's in video memory. Reordering, deleting,
  joining or deduplicating frames keeps it showing the same frames.
- **Colours:** the palette of a bank as 16 × 16 swatches with a colour
  editor (hex, RGB, alpha); RGB565 and ARGB8888 images get a direct colour
  (RGB565 snapped to 5-6-5). Changing an image's format converts its
  pixels, quantised to a bank (optionally dithered) for INDEXED8.
- **Import and export:** a PNG cut into frames (for tiles, frame 0 left
  empty; empty and repeated frames left out if you like), into the
  selected image or a new one, matched to a bank or with a new bank of its own
  colours; sheets as PNG (INDEXED8 as palette PNGs, so they import back to
  the same colour numbers), and the raw bytes of an image or the palettes.

Keys and the rest: F1 in the editor.

## Scripting and AI agents

Everything the editor does is also a function: the page sets
`document.minoarc.pixels`, an object with one method a tool.
`document.minoarc` is shared by the Minoarc pages (Voices adds its
own, `document.minoarc.voices`): the editor makes it only if it is missing and never replaces it. Each takes one input
object and returns a promise of plain JSON; bad input is refused with an
Error that names the field, and a call that fails changes nothing. Every
call that changes the graphics file is one undo step, saved in the browser and
drawn at once, so Undo in the editor takes it back. In a project, `newGraphics`
and `openRgfx` add a graphics file to the project instead of replacing one;
`listFiles` and `switchFile` list the project's graphics files and open
another.

```js
const m = document.minoarc.pixels;            // { version, app: 'pixels', tools, call, webmcp, ...one method a tool }
const { index } = await m.addImage({ name: 'hero', width: 32, height: 32 });
await m.draw({ target: { image: index, frame: 0 }, ops: [
  { op: 'fillEllipse', x: 8, y: 2, x2: 23, y2: 17, colour: '#ffcc99' },
  { op: 'fillRect', x: 10, y: 18, x2: 21, y2: 29, colour: 30 } ] });
await m.addFrame({ image: index, copyOf: 0 });
await m.addAnimation({ image: index, entries: [{ frame: 0, ticks: 10 }, { frame: 1, ticks: 10 }] });
const { dataUrl } = await m.renderPng({ animation: 0, tick: 12, scale: 8 });
const { base64 } = await m.saveRgfx();       // the .rgfx file
```

An agent that sees the page only in screenshots cannot look at the data URL
`renderPng` returns; `showPreview` shows the same pictures (a frame, a
sheet of frames, or an animation playing) in a window over the editor that follows
the graphics file, can be dragged by its title and is closed with its ×.

`m.tools` lists each tool's name, title, description, JSON Schema of its
input and whether it only reads; `m.call(name, input)` calls one by name.
Numbers count from 0; sizes and coordinates are pixels, times ticks of
1/60 s. [`docs/api.md`](docs/api.md) describes every tool and field; it is
made from the tool table in `src/api.js` by `scripts/api-doc.mjs`, which
also writes the list below (`npm run build` writes both, `npm test` checks
them). In Node, `makeApi(memoryHost(graphics))` from `src/index.js` runs the
same tools on a graphics file in memory.

<!-- tools: made by scripts/api-doc.mjs -->
- `getGraphics`: Describe the graphics file
- `setGraphicsInfo`: Set the graphics file's name and details
- `newGraphics`: Start a new graphics file
- `select`: Select what the editor shows
- `getPalette`: Read a palette bank
- `setColours`: Set colours of a palette bank
- `addBank`: Add a palette bank
- `deleteBank`: Delete a palette bank
- `setFirstBank`: Number the banks from another first bank
- `addImage`: Add an image
- `duplicateImage`: Duplicate a image
- `deleteImage`: Delete a image
- `renameImage`: Rename a image
- `moveImage`: Move a image in the list
- `setImage`: Change an image's size, frames, origin, format or bank
- `addFrame`: Add a frame to an image
- `deleteFrame`: Delete a frame of an image
- `moveFrame`: Move a frame of an image
- `dedupeFrames`: Leave out repeated frames
- `getPixels`: Read pixels
- `setPixels`: Write pixels
- `draw`: Draw shapes
- `flip`: Flip a frame
- `rotate`: Turn a frame
- `shift`: Shift a frame
- `addAnimation`: Add an animation
- `setAnimation`: Change an animation
- `duplicateAnimation`: Duplicate a animation
- `deleteAnimation`: Delete a animation
- `renameAnimation`: Rename a animation
- `moveAnimation`: Move a animation in the list
- `animationAt`: Which frame an animation shows at a time
- `saveRgfx`: The graphics file as .rgfx bytes
- `openRgfx`: Open a .rgfx file
- `importPng`: Import a PNG picture
- `exportPng`: Export a PNG picture
- `exportBin`: Export raw bytes
- `renderPng`: Draw a picture to look at
- `openFile`: Open a file (MCP server only)
- `saveFile`: Save the graphics file to disk (MCP server only)
- `undo`: Undo
- `redo`: Redo
- `setTool`: Pick a drawing tool (page only)
- `setDrawColours`: Set the drawing colours (page only)
- `setView`: Zoom and grids (page only)
- `showPreview`: Show a picture in a window (page only)
- `captureView`: A picture of the editor's canvas (page only)
- `listFiles`: List the graphics files in the project (page only)
- `switchFile`: Work on another graphics file (page only)
<!-- /tools -->

**WebMCP.** Where the browser has WebMCP, the page registers the same tools
as WebMCP tools of the same names, so an AI agent in the browser can use the
editor. In the `registerTool` and `provideContext` forms a result is MCP
content, and a picture (`renderPng`, `exportPng`, `captureView`) comes as an
image item rather than a data URL in text, so the agent can look at what it
drew. The status bar shows "WebMCP: N tools registered (form)" at its
right end, and `document.minoarc.pixels.webmcp` tells which form was found. WebMCP is in an origin
trial in Chrome 149 and Edge 150; to try it locally, enable
`chrome://flags/#enable-webmcp-testing` (in Edge, `edge://flags`). The page
takes the API in whichever of its shapes the browser has: `window.toolManager`,
`modelContext.registerTool` or `modelContext.provideContext` (on
`navigator`, `document` or `window`). Without WebMCP nothing changes.

## Use with Claude Code

`mcp/server.mjs` is a local MCP server for graphics files on disk: the same
tools, from the same table, for Claude Code and other MCP clients. It holds
one graphics file in memory (undo and redo work as in the page) and adds
`openFile` (a `.rgfx` file, or a `.png` imported with `importPng`'s
options), `saveFile` (to the opened file, or a new path), and paths for
`importPng`, `exportPng` and `exportBin`. `renderPng` returns the picture as
an image, so the model sees what it drew. It needs Node 24.22.1 or later
(the package's `engines`; older versions are not tested) and nothing else:
no packages to install. The client starts it:

```sh
claude mcp add minoarc-pixels -- node /path/to/pixels/mcp/server.mjs --root /path/to/your/graphics
```

Other MCP clients take the same command in their configuration:

```json
{
  "mcpServers": {
    "minoarc-pixels": {
      "command": "node",
      "args": ["/path/to/pixels/mcp/server.mjs", "--root", "/path/to/your/graphics"]
    }
  }
}
```

It speaks MCP over stdio (JSON-RPC 2.0, one message a line; protocol
versions 2025-11-25, 2025-06-18 and 2025-03-26) and logs only to stderr, so
start it with `node` as above rather than `npm run mcp`, whose banner would
go to stdout. Then ask for things like "open sprites/hero.rgfx, add a
frame where the hero waves, show me the animation and save it".

**What it may touch.** Every path is taken relative to the root folder
(`--root`, the current folder if left out) and refused if it leaves the
root, before or after symbolic links are resolved; a tool reads and writes
only its own kind of file (`.rgfx`, `.png`, `.bin`), so it never writes over
a file of another kind, even through a link with a matching name. Files
above 64 MB are not read. The server runs no shell and uses no network.

## Converters

`converters/png2rgfx.js` turns a PNG into an image: of tiles (`--tile 8`
or `16`; frame 0 left empty, then the picture's tiles left to right and
top to bottom) or of frames cut from a sheet (`--sprite WxH`, `--frames N`,
`--origin X,Y`), with `--dedupe` and `--skip-empty` for both, in any format (`--format
indexed|rgb565|argb`). INDEXED8 gets a bank of the picture's colours
(`--bank N`, median cut above 255 colours); with `--into FILE.rgfx` the
asset is added to that file and matched to its bank (`--dither` for
Floyd-Steinberg).

`converters/rgfx2png.js` writes a file's images as PNG
sheets (`--cols N`), with `--raw` also their bytes and the palettes, and
`--list` prints what the file holds.

## Tests

`npm test` checks the library: a graphics file with every chunk kind and every
pixel format is written, read back the same and written again byte for byte
the same, its chunks in order and laid out field by field as the format
says; damaged files are refused for their reason (header, CRC, cut off,
lengths, ranges, order, repeats, missing chunks, animations of missing
images, frames or tiles) and a `DVER` of 3 as unsupported; version 1 files
written chunk by chunk in the test open as images. The pixel formats
convert both ways for every RGB565 value; quantising, dithering and median
cut give what they should. PNGs made in the test with Node's zlib, in
every colour type and bit depth, every row filter, interlaced and with
transparency, read back pixel for pixel; written PNGs read back and their
data reads in Node's zlib. Drawing, sheets, duplicate frames, animation
timing and the remapping of animations are checked, and so are both
converters end to end, and the page's joined copy of the library.

`test/api.test.mjs` calls every tool of the API on a graphics file in memory,
with bad input of every kind refused by name; undo and redo of API calls,
and a failed call changing nothing; WebMCP registration in each of its
three shapes (and none) through fakes, with calls and errors through each;
and `docs/api.md` and the tool list above in step with the tool table.
`test/mcp.test.mjs` starts the MCP server on a folder made for the test and
speaks to it as a client: the handshake and protocol versions, the tool list
and its annotations, tools that draw, render (an image item), save, open,
import and export files, paths out of the root, through links and with the
wrong extension refused, protocol errors, and stdout holding nothing but
JSON-RPC messages.

## Publishing

Every push to `main` runs the tests, builds `dist/` and deploys it to GitHub
Pages (`.github/workflows/pages.yml`). Pull requests run the tests only.

## Licences

- **The editor, the library, the converters and the tests:** GPL-3.0-only
  (`LICENSE`).
