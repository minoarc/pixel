# Minoarc studio

A sprite and tile editor for Minoarc graphics (`.rgfx`) that runs in the
browser: draw palettes, tile sets, sprites and their animations, open and
save graphics files, and import and export PNG pictures. Files are read in
the browser and never uploaded.

**Live:** https://minoarc.com/studio/

## The project

A Node project with no dependencies (Node 24.22.1 or later):

| Path | What it is |
| --- | --- |
| `page/` | the page (`index.html`) and the editor (`app.js`) |
| `src/` | the graphics library, ES modules: the chunk container (`container.js`), palettes and quantisation (`quantize.js`), the console's pixel formats (`pixels.js`), deflate decompression and compression (`inflate.js`, `deflate.js`), PNG reading and writing (`png.js`), `.rgfx` files (`rgfx.js`), drawing and sheets (`draw.js`), pictures to assets and back (`assets.js`); `index.js` gathers them as one object |
| `converters/` | `png2rgfx.js` and `rgfx2png.js`: PNG pictures to graphics files and back from the command line, on the same library |
| `scripts/build.mjs` | builds `dist/index.html`: the page with the library (its modules joined into one script) and the editor inlined |
| `scripts/serve.mjs` | serves `dist/` on `127.0.0.1` to try the page over http |
| `test/` | the tests |
| `.github/workflows/pages.yml` | tests every push and pull request; on `main`, builds the page and publishes it to GitHub Pages |

```sh
npm test                                          # the tests
npm run build                                     # dist/index.html, which opens straight from disk
npm run serve                                     # http://127.0.0.1:8000/
npm run png2rgfx -- tiles.png --tile 8            # a PNG to a tile set (tiles.rgfx)
npm run png2rgfx -- hero.png --sprite 16x24 --origin 8,23 -o hero.rgfx   # a sprite sheet to a sprite
npm run rgfx2png -- hero.rgfx --raw               # its pictures as PNG, and the raw bytes
```

The library's modules keep to a form `scripts/build.mjs` joins without a bundler:
one-line `import { ... } from './x.js'`, `export` only in front of
top-level declarations, and top-level names unique across `src/`.

## The file format

`.rgfx` is the Minoarc graphics format, specified in the minoarc/minoarc
repository's `docs/graphics-format.md`, with its chunks (`PALT`, `TILE`,
`SPRT`, `ANIM`) in `docs/file-chunks.md` and the container in
`docs/container-format.md`. Everything is stored exactly as the video
driver reads it: a game copies a `TILE` chunk's pixels to video memory for
a layer's `tiles_offset`, a `SPRT` chunk's for `Sprite.image_offset`, and
the `PALT` colours to the frame's palette banks.

- **Pixel formats** are the console's: INDEXED8 (one byte, index 0
  transparent, colours from 16 palette banks of 256 ARGB8888), RGB565
  (little-endian uint16, magenta `0xF81F` transparent) and ARGB8888
  (little-endian `0xAARRGGBB`, alpha 0 transparent).
- **`xSTD`** is the studio's private chunk (in the Minoarc chunk container,
  tags starting with `x` are private, and readers skip them): the editor's
  state as JSON, the selected asset, tool, zoom, grids and colours, so a
  project opens as it was left.
- Reading checks every rule of the format: the header, every chunk's
  length, padding and CRC, the required `NAME` and `DVER` (1; another
  value is refused as an unsupported version, not as damage), the order of
  metadata, palettes and the rest, chunks that may not repeat, every
  field's range, exact lengths, and that every animation names a sprite
  and frames the file has.

## The studio

- **Project:** New, Open (`.rgfx`, or a PNG to import), Save and Save as
  (back to the file through the File System Access API where the browser
  has it, a download elsewhere), and the file's name, author, licence,
  date, version and notes. The last project is kept in the browser, so a
  reload loses nothing; New starts over.
- **Assets:** lists of palette banks, tile sets, sprites and animations to
  add, duplicate, delete, rename and reorder; reordering or deleting
  sprites and frames keeps the animations showing the same pictures.
- **Drawing:** a zoomable canvas with pixel and tile grids; pencil, eraser,
  line, rectangle and ellipse (outlined or filled), flood fill, eyedropper,
  a rectangular selection to move, copy, cut and paste (between tiles,
  frames and assets, colours converted), flips, quarter turns and shifts
  with wrap-around, and undo and redo of every change. The left mouse
  button draws in the primary colour, the right in the secondary.
- **Tile sets** of 8 × 8 or 16 × 16 tiles are shown as a sheet; tile 0 is
  stored but never drawn by the console, so it is shown hatched and is not
  drawable. The tile count can change, and duplicate tiles can be left out.
- **Sprites** up to 256 × 256 with a strip of frames, an onion skin of the
  previous frame, and an origin (hot spot) set with its tool.
- **Animations:** entries of a frame and a number of ticks (1/60 s), loop
  and ping-pong, and a preview that plays at the console's speed.
- **Colours:** the palette of a bank as 16 × 16 swatches with a colour
  editor (hex, RGB, alpha); RGB565 and ARGB8888 assets get a direct colour
  (RGB565 snapped to 5-6-5). Changing an asset's format converts its
  pixels, quantised to a bank (optionally dithered) for INDEXED8.
- **Import and export:** a PNG cut into tiles or frames, into the selected
  asset or a new one, matched to a bank or with a new bank of its own
  colours; sheets as PNG (INDEXED8 as palette PNGs, so they import back to
  the same colour numbers), and the raw bytes of a tile set, a sprite or
  the palettes.

Keys and the rest: F1 in the studio.

## Converters

`converters/png2rgfx.js` turns a PNG into a tile set (`--tile 8` or `16`;
tile 0 left empty, then the picture's tiles left to right and top to
bottom; `--dedupe`, `--skip-empty`) or a sprite of frames cut from a sheet
(`--sprite WxH`, `--frames N`, `--origin X,Y`), in any format (`--format
indexed|rgb565|argb`). INDEXED8 gets a bank of the picture's colours
(`--bank N`, median cut above 255 colours); with `--into FILE.rgfx` the
asset is added to that file and matched to its bank (`--dither` for
Floyd-Steinberg).

`converters/rgfx2png.js` writes a file's tile sets and sprites as PNG
sheets (`--cols N`), with `--raw` also their bytes and the palettes, and
`--list` prints what the file holds.

## Tests

`npm test` checks the library: a project with every chunk kind and every
pixel format is written, read back the same and written again byte for byte
the same, its chunks in order and laid out field by field as the format
says; damaged files are refused for their reason (header, CRC, cut off,
lengths, ranges, order, repeats, missing chunks, animations of missing
sprites or frames) and a `DVER` of 2 as unsupported. The pixel formats
convert both ways for every RGB565 value; quantising, dithering and median
cut give what they should. PNGs made in the test with Node's zlib, in
every colour type and bit depth, every row filter, interlaced and with
transparency, read back pixel for pixel; written PNGs read back and their
data reads in Node's zlib. Drawing, sheets, duplicate tiles, animation
timing and the remapping of animations are checked, and so are both
converters end to end, and the page's joined copy of the library.

## Publishing

Every push to `main` runs the tests, builds `dist/` and deploys it to GitHub
Pages (`.github/workflows/pages.yml`). Pull requests run the tests only.

## Licences

- **The studio, the library, the converters and the tests:** GPL-3.0-only
  (`LICENSE`).
