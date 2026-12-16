# The editor's API (version 1)

Made by `scripts/api-doc.mjs` from the tool table in `src/api.js`; do not edit by hand.

Every tool is a method of `document.minoarc.sprites` in the editor page, taking one input object and returning a promise
of a plain JSON object: `await document.minoarc.sprites.addSprite({ width: 32, height: 32 })`, or
`document.minoarc.sprites.call('addSprite', { ... })`. Where the browser has WebMCP, the same tools are registered as
WebMCP tools of the same names, and the local MCP server (`mcp/server.mjs`) offers them to MCP clients such as Claude
Code, with tools for files on disk besides. Bad input is refused with an Error that names the field; a tool that fails
changes nothing.
Every tool that changes the graphics file is one undo step, so Undo in the editor takes it back.

Numbers count from 0. Sizes and coordinates are in pixels, x from the left and y from the top; animation times are
ticks of 1/60 s. Formats are `INDEXED8` (colour numbers 0-255 of a palette bank, 0 transparent), `RGB565` and
`ARGB8888`; their pixels are written `"#rrggbb"`, `"#rrggbbaa"` or `"transparent"`. Files and pictures travel as
base64 or data URLs.

## Tools

- [`getGraphics`](#getgraphics): Describe the graphics file
- [`setGraphicsInfo`](#setgraphicsinfo): Set the graphics file's name and details
- [`newGraphics`](#newgraphics): Start a new graphics file
- [`select`](#select): Select what the editor shows
- [`getPalette`](#getpalette): Read a palette bank
- [`setColours`](#setcolours): Set colours of a palette bank
- [`addBank`](#addbank): Add a palette bank
- [`deleteBank`](#deletebank): Delete a palette bank
- [`setFirstBank`](#setfirstbank): Number the banks from another first bank
- [`addSprite`](#addsprite): Add a sprite
- [`duplicateSprite`](#duplicatesprite): Duplicate a sprite
- [`deleteSprite`](#deletesprite): Delete a sprite
- [`renameSprite`](#renamesprite): Rename a sprite
- [`moveSprite`](#movesprite): Move a sprite in the list
- [`setSprite`](#setsprite): Change a sprite's size, origin, format or bank
- [`addFrame`](#addframe): Add a frame to a sprite
- [`deleteFrame`](#deleteframe): Delete a frame of a sprite
- [`moveFrame`](#moveframe): Move a frame of a sprite
- [`addTileSet`](#addtileset): Add a tile set
- [`duplicateTileSet`](#duplicatetileset): Duplicate a tile set
- [`deleteTileSet`](#deletetileset): Delete a tile set
- [`renameTileSet`](#renametileset): Rename a tile set
- [`moveTileSet`](#movetileset): Move a tile set in the list
- [`setTileSet`](#settileset): Change a tile set's tile size, count, format or bank
- [`dedupeTiles`](#dedupetiles): Leave out repeated tiles
- [`getPixels`](#getpixels): Read pixels
- [`setPixels`](#setpixels): Write pixels
- [`draw`](#draw): Draw shapes
- [`flip`](#flip): Flip a frame or tile
- [`rotate`](#rotate): Turn a frame or tile
- [`shift`](#shift): Shift a frame or tile
- [`addAnimation`](#addanimation): Add an animation
- [`setAnimation`](#setanimation): Change an animation
- [`duplicateAnimation`](#duplicateanimation): Duplicate a animation
- [`deleteAnimation`](#deleteanimation): Delete a animation
- [`renameAnimation`](#renameanimation): Rename a animation
- [`moveAnimation`](#moveanimation): Move a animation in the list
- [`animationAt`](#animationat): Which frame an animation shows at a time
- [`saveRgfx`](#savergfx): The graphics file as .rgfx bytes
- [`openRgfx`](#openrgfx): Open a .rgfx file
- [`importPng`](#importpng): Import a PNG picture
- [`exportPng`](#exportpng): Export a PNG picture
- [`exportBin`](#exportbin): Export raw bytes
- [`renderPng`](#renderpng): Draw a picture to look at
- [`openFile`](#openfile): Open a file
- [`saveFile`](#savefile): Save the graphics file to disk
- [`undo`](#undo): Undo
- [`redo`](#redo): Redo
- [`setTool`](#settool): Pick a drawing tool
- [`setDrawColours`](#setdrawcolours): Set the drawing colours
- [`setView`](#setview): Zoom and grids
- [`showPreview`](#showpreview): Show a picture in a window
- [`captureView`](#captureview): A picture of the editor's canvas
- [`listFiles`](#listfiles): List the graphics files in the project
- [`switchFile`](#switchfile): Work on another graphics file

### getGraphics

**Describe the graphics file.** Reads only.

Returns the graphics file: its name, author, description, licence, version and date; the palette banks; every tile set (format, tile size in pixels, bank, number of tiles), sprite (format, width and height in pixels, bank, number of frames, origin) and animation (sprite, loop, ping-pong, entries of frame and ticks of 1/60 s; a tile animation has tileSet and the animated tile instead of sprite, and entries of tile and ticks); and what the editor has selected. Everything is numbered from 0.

No input: `{}`.

### setGraphicsInfo

**Set the graphics file's name and details.** Changes the graphics file: one undo step.

Sets any of the graphics file's metadata: name (64 bytes of UTF-8 at most), author (128), description (1024), licence (1024, an SPDX identifier such as "CC-BY-4.0" or free text), version (32) and date ("YYYY-MM-DD", "YYYY-MM" or "YYYY"; "" for none). Fields left out stay as they are.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | string | no | The graphics file's name. |
| `author` | string | no | Who made it. |
| `description` | string | no | What it is. |
| `licence` | string | no | Its licence. |
| `version` | string | no | Its version, such as "1.0". |
| `date` | string | no | Its date, "YYYY-MM-DD", "YYYY-MM" or "YYYY"; "" for none. |

### newGraphics

**Start a new graphics file.** Changes the graphics file: one undo step.

Starts a new graphics file: the default palette in bank 0, one tile set of 16 tiles of 8 x 8 pixels and one sprite of 16 x 16 pixels, both INDEXED8. In the page with a project open it is added to the project, the one open before is kept, and the undo history starts afresh; elsewhere it replaces the graphics file and undo brings the old one back.

No input: `{}`.

### select

**Select what the editor shows.** Changes the editor, not the graphics file.

Selects a tile set, sprite or animation in the editor, and the frame, tile, animation entry or palette bank shown. Fields left out stay as they are; changing kind or index starts at frame 0, tile 1 and entry 0. Does not change the graphics file. Returns the selection.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `kind` | `"tileSet"` / `"sprite"` / `"animation"` | no | What to select. |
| `index` | integer 0 to 65535 | no | Its number, from 0. |
| `frame` | integer 0 to 65534 | no | The frame's number in the sprite, from 0. |
| `tile` | integer 0 to 65535 | no | The tile's number in the tile set, from 0 (tile 0 is never drawn by the console). |
| `entry` | integer 0 to 1023 | no | The animation entry, from 0. |
| `bank` | integer 0 to 15 | no | A palette bank number, 0 to 15. |

### getPalette

**Read a palette bank.** Reads only.

Returns the 256 colours of a palette bank as "#rrggbbaa" (alpha ff is opaque), numbered 0 to 255. Colour 0 is never drawn: INDEXED8 pixels of 0 are transparent.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `bank` | integer 0 to 15 | no | The bank, 0 to 15; the selected one if left out. |

### setColours

**Set colours of a palette bank.** Changes the graphics file: one undo step.

Sets colours of a bank from colour number start on, as "#rrggbb" (opaque) or "#rrggbbaa". INDEXED8 pictures that use the bank change colour; their pixels keep their numbers.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `bank` | integer 0 to 15 | yes | A palette bank number, 0 to 15. |
| `start` | integer 0 to 255 | no (0) | The first colour number to set, 0 to 255. |
| `colours` | array of string | yes | The colours, 1 to 256 of them. |

### addBank

**Add a palette bank.** Changes the graphics file: one undo step.

Adds a palette bank after the last one: the default palette (0 transparent, 1-16 greys, 17-232 a 6 x 6 x 6 colour cube, 233-255 extra colours), or a copy of a bank. There are 16 banks (0-15) at most. Returns its number.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `copyOf` | integer 0 to 15 | no | A bank to copy; the default palette if left out. |

### deleteBank

**Delete a palette bank.** Changes the graphics file: one undo step.

Deletes a palette bank. INDEXED8 tile sets and sprites that used it use the first bank instead; the banks after it move down one number, together with the assets that use them.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `bank` | integer 0 to 15 | yes | A palette bank number, 0 to 15. |

### setFirstBank

**Number the banks from another first bank.** Changes the graphics file: one undo step.

Sets the number of the file's first bank (usually 0); the other banks follow it, and the assets that use them move with them. The last bank must stay at 15 or below.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `first` | integer 0 to 15 | yes | The first bank's number, 0 to 15. |

### addSprite

**Add a sprite.** Changes the graphics file: one undo step.

Adds a sprite at the end of the list, with transparent frames, and selects it. Width and height are 1 to 256 pixels. An INDEXED8 sprite draws with a palette bank (the selected one if left out; a graphics file without a palette gets the default bank 0). Returns its number.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | string | no | Its name, 16 bytes of UTF-8 at most; "sprite" (numbered if taken) if left out. |
| `width` | integer 1 to 256 | no (16) | Width in pixels, 1 to 256. |
| `height` | integer 1 to 256 | no (16) | Height in pixels, 1 to 256. |
| `format` | `"INDEXED8"` / `"RGB565"` / `"ARGB8888"` | no ("INDEXED8") | The pixel format: INDEXED8 (a colour number 0-255 a pixel, 0 transparent, drawn with a palette bank), RGB565 (16-bit colour, magenta #ff00ff is transparent) or ARGB8888 (32-bit colour with alpha). |
| `bank` | integer 0 to 15 | no | A palette bank number, 0 to 15. |
| `frames` | integer 1 to 65535 | no (1) | How many frames, 1 to 65535. |
| `originX` | integer -32768 to 32767 | no (0) | The origin (hot spot) from the left edge, in pixels; may lie outside the picture. |
| `originY` | integer -32768 to 32767 | no (0) | The origin from the top edge, in pixels. |

### duplicateSprite

**Duplicate a sprite.** Changes the graphics file: one undo step.

Adds a copy of a sprite at the end of the list and selects it. Returns its number.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sprite` | integer 0 to 65535 | yes | The sprite's number, from 0. |
| `name` | string | no | The copy's name; "<name> copy" if left out. |

### deleteSprite

**Delete a sprite.** Changes the graphics file: one undo step.

Deletes a sprite; the ones after it move down one number. The animations that show it are deleted too; the others keep showing their sprites.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sprite` | integer 0 to 65535 | yes | The sprite's number, from 0. |

### renameSprite

**Rename a sprite.** Changes the graphics file: one undo step.

Gives a sprite a new name (at most 16 bytes of UTF-8).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sprite` | integer 0 to 65535 | yes | The sprite's number, from 0. |
| `name` | string | yes | A name of at most 16 bytes of UTF-8. |

### moveSprite

**Move a sprite in the list.** Changes the graphics file: one undo step.

Moves a sprite to another place in the list; the ones between shift by one. Animations keep showing the same sprites. Returns the new order of numbers.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sprite` | integer 0 to 65535 | yes | The sprite's number, from 0. |
| `to` | integer 0 to 65535 | yes | The number it gets, from 0. |

### setSprite

**Change a sprite's size, origin, format or bank.** Changes the graphics file: one undo step.

Changes any of a sprite's properties. width and height (1-256 pixels) crop or pad every frame at the right and bottom with transparent pixels. originX and originY place the origin (hot spot). format converts every frame (to INDEXED8 by the nearest colours of the bank, optionally dithered). bank gives an INDEXED8 sprite another bank: its pixels keep their colour numbers (so its colours change), or with remap true are matched to the new bank's nearest colours.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sprite` | integer 0 to 65535 | yes | The sprite's number, from 0. |
| `width` | integer 1 to 256 | no | Width in pixels, 1 to 256. |
| `height` | integer 1 to 256 | no | Height in pixels, 1 to 256. |
| `originX` | integer -32768 to 32767 | no | The origin from the left edge, in pixels. |
| `originY` | integer -32768 to 32767 | no | The origin from the top edge, in pixels. |
| `format` | `"INDEXED8"` / `"RGB565"` / `"ARGB8888"` | no | The pixel format: INDEXED8 (a colour number 0-255 a pixel, 0 transparent, drawn with a palette bank), RGB565 (16-bit colour, magenta #ff00ff is transparent) or ARGB8888 (32-bit colour with alpha). |
| `bank` | integer 0 to 15 | no | A palette bank number, 0 to 15. |
| `remap` | boolean | no (false) | With bank: match the pixels to the new bank's colours instead of keeping their numbers. |
| `dither` | boolean | no (false) | Dither (Floyd-Steinberg) when colours are matched to a bank. |

### addFrame

**Add a frame to a sprite.** Changes the graphics file: one undo step.

Inserts a frame into a sprite: transparent, or a copy of one of its frames. Animations keep showing the same pictures (their frame numbers after the new one go up by one). Returns the new frame's number.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sprite` | integer 0 to 65535 | yes | The sprite's number, from 0. |
| `at` | integer 0 to 65534 | no | Where it goes, from 0; at the end if left out. |
| `copyOf` | integer 0 to 65534 | no | A frame to copy; transparent if left out. |

### deleteFrame

**Delete a frame of a sprite.** Changes the graphics file: one undo step.

Deletes a frame; a sprite keeps at least one. Animation entries that showed it are dropped, and the others keep showing the same pictures.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sprite` | integer 0 to 65535 | yes | The sprite's number, from 0. |
| `frame` | integer 0 to 65534 | yes | The frame's number in the sprite, from 0. |

### moveFrame

**Move a frame of a sprite.** Changes the graphics file: one undo step.

Moves a frame to another place in the sprite; animations keep showing the same pictures.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sprite` | integer 0 to 65535 | yes | The sprite's number, from 0. |
| `frame` | integer 0 to 65534 | yes | The frame's number in the sprite, from 0. |
| `to` | integer 0 to 65534 | yes | The number it gets, from 0. |

### addTileSet

**Add a tile set.** Changes the graphics file: one undo step.

Adds a tile set of transparent tiles at the end of the list and selects it. Tiles are 8 x 8 or 16 x 16 pixels; tile 0 is included in the count and never drawn by the console. An INDEXED8 tile set draws with a palette bank (the selected one if left out). Returns its number.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | string | no | Its name; "tiles" (numbered if taken) if left out. |
| `tileSize` | integer 8 to 16 | no (8) | 8 or 16 pixels a side. |
| `tiles` | integer 1 to 65536 | no (16) | How many tiles, tile 0 included, 1 to 65536. |
| `format` | `"INDEXED8"` / `"RGB565"` / `"ARGB8888"` | no ("INDEXED8") | The pixel format: INDEXED8 (a colour number 0-255 a pixel, 0 transparent, drawn with a palette bank), RGB565 (16-bit colour, magenta #ff00ff is transparent) or ARGB8888 (32-bit colour with alpha). |
| `bank` | integer 0 to 15 | no | A palette bank number, 0 to 15. |

### duplicateTileSet

**Duplicate a tile set.** Changes the graphics file: one undo step.

Adds a copy of a tile set at the end of the list and selects it. Returns its number.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tileSet` | integer 0 to 65535 | yes | The tile set's number, from 0. |
| `name` | string | no | The copy's name; "<name> copy" if left out. |

### deleteTileSet

**Delete a tile set.** Changes the graphics file: one undo step.

Deletes a tile set; the ones after it move down one number. Its tile animations are deleted too; the others keep animating their tile sets.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tileSet` | integer 0 to 65535 | yes | The tile set's number, from 0. |

### renameTileSet

**Rename a tile set.** Changes the graphics file: one undo step.

Gives a tile set a new name (at most 16 bytes of UTF-8).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tileSet` | integer 0 to 65535 | yes | The tile set's number, from 0. |
| `name` | string | yes | A name of at most 16 bytes of UTF-8. |

### moveTileSet

**Move a tile set in the list.** Changes the graphics file: one undo step.

Moves a tile set to another place in the list; the ones between shift by one. Tile animations keep animating the same tile sets. Returns the new order of numbers.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tileSet` | integer 0 to 65535 | yes | The tile set's number, from 0. |
| `to` | integer 0 to 65535 | yes | The number it gets, from 0. |

### setTileSet

**Change a tile set's tile size, count, format or bank.** Changes the graphics file: one undo step.

Changes any of a tile set's properties. tiles (1-65536, tile 0 included) adds transparent tiles at the end or removes tiles from the end. tileSize 16 joins the tiles after tile 0 four by four (1-4 become tile 1: top left, top right, bottom left, bottom right); tileSize 8 cuts each into four. Tile animations follow the tiles; their entries of tiles that are gone are dropped. format converts every tile (to INDEXED8 by the nearest colours of the bank, optionally dithered). bank gives an INDEXED8 tile set another bank: pixels keep their colour numbers, or with remap true are matched to its nearest colours.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tileSet` | integer 0 to 65535 | yes | The tile set's number, from 0. |
| `tileSize` | integer 8 to 16 | no | 8 or 16 pixels a side. |
| `tiles` | integer 1 to 65536 | no | How many tiles, tile 0 included, 1 to 65536. |
| `format` | `"INDEXED8"` / `"RGB565"` / `"ARGB8888"` | no | The pixel format: INDEXED8 (a colour number 0-255 a pixel, 0 transparent, drawn with a palette bank), RGB565 (16-bit colour, magenta #ff00ff is transparent) or ARGB8888 (32-bit colour with alpha). |
| `bank` | integer 0 to 15 | no | A palette bank number, 0 to 15. |
| `remap` | boolean | no (false) | With bank: match the pixels to the new bank's colours instead of keeping their numbers. |
| `dither` | boolean | no (false) | Dither (Floyd-Steinberg) when colours are matched to a bank. |

### dedupeTiles

**Leave out repeated tiles.** Changes the graphics file: one undo step.

Leaves out every tile that equals an earlier one; the tiles after them move down, so tile numbers change (tile animations follow). Returns how many were left out and map, the new number of each old tile.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tileSet` | integer 0 to 65535 | yes | The tile set's number, from 0. |

### getPixels

**Read pixels.** Reads only.

Returns the pixels of a sprite frame or a tile, or a rectangle of it, as rows top to bottom, each row left to right. Pixels are colour numbers (INDEXED8) or "#rrggbb" / "#rrggbbaa" / "transparent" (RGB565, ARGB8888). x and y count from the top left, in pixels.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `target` | object | yes | A picture: {"sprite": n, "frame": n} (frame 0 if left out) or {"tileSet": n, "tile": n} (tile 1 if left out). |
| `target.sprite` | integer 0 to 65535 | no | The sprite's number, from 0. |
| `target.frame` | integer 0 to 65534 | no | The frame's number in the sprite, from 0. |
| `target.tileSet` | integer 0 to 65535 | no | The tile set's number, from 0. |
| `target.tile` | integer 0 to 65535 | no | The tile's number in the tile set, from 0 (tile 0 is never drawn by the console). |
| `x` | integer 0 to 255 | no (0) | Left edge of the rectangle, in pixels. |
| `y` | integer 0 to 255 | no (0) | Top edge, in pixels. |
| `width` | integer 1 to 256 | no | Width in pixels; to the right edge if left out. |
| `height` | integer 1 to 256 | no | Height in pixels; to the bottom if left out. |

### setPixels

**Write pixels.** Changes the graphics file: one undo step.

Writes rows of pixels into a sprite frame or a tile, from x, y (top left, in pixels) on: rows top to bottom, each row left to right; null leaves a pixel as it is. Pixels are colour numbers (INDEXED8) or "#rrggbb" / "#rrggbbaa" / "transparent" (RGB565, ARGB8888). An INDEXED8 picture also takes "#rrggbb", matched to the nearest colour of its bank. Rows must fit inside the picture.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `target` | object | yes | A picture: {"sprite": n, "frame": n} (frame 0 if left out) or {"tileSet": n, "tile": n} (tile 1 if left out). |
| `target.sprite` | integer 0 to 65535 | no | The sprite's number, from 0. |
| `target.frame` | integer 0 to 65534 | no | The frame's number in the sprite, from 0. |
| `target.tileSet` | integer 0 to 65535 | no | The tile set's number, from 0. |
| `target.tile` | integer 0 to 65535 | no | The tile's number in the tile set, from 0 (tile 0 is never drawn by the console). |
| `x` | integer 0 to 255 | no (0) | Left edge, in pixels. |
| `y` | integer 0 to 255 | no (0) | Top edge, in pixels. |
| `rows` | array of array of integer or string or null | yes | The rows of pixels. |

### draw

**Draw shapes.** Changes the graphics file: one undo step.

Draws on a sprite frame or a tile with the editor's drawing tools, in order: pixel (x, y), line (x, y to x2, y2), rect and fillRect (corners x, y and x2, y2, both included), ellipse and fillEllipse (inside the box x, y to x2, y2), floodFill (from x, y, the touching pixels of the same colour). Coordinates are pixels from the top left of the picture (the tile for a tile set); what falls outside is left out. Each op has its own colour. Returns how many pixels were set.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `target` | object | yes | A picture: {"sprite": n, "frame": n} (frame 0 if left out) or {"tileSet": n, "tile": n} (tile 1 if left out). |
| `target.sprite` | integer 0 to 65535 | no | The sprite's number, from 0. |
| `target.frame` | integer 0 to 65534 | no | The frame's number in the sprite, from 0. |
| `target.tileSet` | integer 0 to 65535 | no | The tile set's number, from 0. |
| `target.tile` | integer 0 to 65535 | no | The tile's number in the tile set, from 0 (tile 0 is never drawn by the console). |
| `ops` | array of objects | yes | The shapes, drawn in order. |
| `ops[].op` | `"pixel"` / `"line"` / `"rect"` / `"fillRect"` / `"ellipse"` / `"fillEllipse"` / `"floodFill"` | yes | The shape. |
| `ops[].x` | integer -32768 to 32767 | yes | x in pixels. |
| `ops[].y` | integer -32768 to 32767 | yes | y in pixels. |
| `ops[].x2` | integer -32768 to 32767 | no | The other x, in pixels (line, rect, ellipse). |
| `ops[].y2` | integer -32768 to 32767 | no | The other y, in pixels (line, rect, ellipse). |
| `ops[].colour` | integer or string | yes | A colour. INDEXED8: a colour number 0-255 of the bank (0 is transparent), or "#rrggbb" for the nearest colour of the bank. RGB565 and ARGB8888: "#rrggbb" or "#rrggbbaa" (alpha 00-ff; in RGB565 alpha below 80 is transparent). "transparent" in every format. |

### flip

**Flip a frame or tile.** Changes the graphics file: one undo step.

Mirrors a sprite frame or a tile: horizontal swaps left and right, vertical swaps top and bottom.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `target` | object | yes | A picture: {"sprite": n, "frame": n} (frame 0 if left out) or {"tileSet": n, "tile": n} (tile 1 if left out). |
| `target.sprite` | integer 0 to 65535 | no | The sprite's number, from 0. |
| `target.frame` | integer 0 to 65534 | no | The frame's number in the sprite, from 0. |
| `target.tileSet` | integer 0 to 65535 | no | The tile set's number, from 0. |
| `target.tile` | integer 0 to 65535 | no | The tile's number in the tile set, from 0 (tile 0 is never drawn by the console). |
| `direction` | `"horizontal"` / `"vertical"` | yes | Which way. |

### rotate

**Turn a frame or tile.** Changes the graphics file: one undo step.

Turns a square sprite frame or a tile clockwise by quarter turns (1 = 90 degrees, 2 = 180, 3 = 270).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `target` | object | yes | A picture: {"sprite": n, "frame": n} (frame 0 if left out) or {"tileSet": n, "tile": n} (tile 1 if left out). |
| `target.sprite` | integer 0 to 65535 | no | The sprite's number, from 0. |
| `target.frame` | integer 0 to 65534 | no | The frame's number in the sprite, from 0. |
| `target.tileSet` | integer 0 to 65535 | no | The tile set's number, from 0. |
| `target.tile` | integer 0 to 65535 | no | The tile's number in the tile set, from 0 (tile 0 is never drawn by the console). |
| `turns` | integer 1 to 3 | no (1) | Quarter turns clockwise, 1 to 3. |

### shift

**Shift a frame or tile.** Changes the graphics file: one undo step.

Shifts a sprite frame or a tile by dx pixels right (negative: left) and dy pixels down (negative: up); what leaves one edge comes back at the other.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `target` | object | yes | A picture: {"sprite": n, "frame": n} (frame 0 if left out) or {"tileSet": n, "tile": n} (tile 1 if left out). |
| `target.sprite` | integer 0 to 65535 | no | The sprite's number, from 0. |
| `target.frame` | integer 0 to 65534 | no | The frame's number in the sprite, from 0. |
| `target.tileSet` | integer 0 to 65535 | no | The tile set's number, from 0. |
| `target.tile` | integer 0 to 65535 | no | The tile's number in the tile set, from 0 (tile 0 is never drawn by the console). |
| `dx` | integer -256 to 256 | no (0) | Pixels to the right; negative to the left. |
| `dy` | integer -256 to 256 | no (0) | Pixels down; negative up. |

### addAnimation

**Add an animation.** Changes the graphics file: one undo step.

Adds an animation and selects it: of a sprite (sprite), with entries each a frame shown for a number of ticks (1/60 s), played in order, every frame for 8 ticks if entries are left out; or a tile animation (tileSet and tile), where the tile a tile map places shows the entries' tiles in turn, as water or a torch does, by default that tile and the next ones, up to 4, for 8 ticks each. loop plays it again from the start; pingPong plays it back and forth; with neither it stops on its last entry. Returns its number.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | string | no | Its name; "anim" (numbered if taken) if left out. |
| `sprite` | integer 0 to 65535 | no | The sprite's number, from 0. |
| `tileSet` | integer 0 to 65535 | no | A tile animation: the tile set's number, from 0 (instead of sprite). |
| `tile` | integer 1 to 65535 | no | A tile animation: the tile that animates, the one a tile map places, 1 to 65535. |
| `entries` | array of objects | no | The entries in the order they play, 1 to 1024: each shows a frame of the sprite (frame), or for a tile animation a tile of the tile set (tile, 1 on), for a number of ticks (1/60 s). |
| `entries[].frame` | integer 0 to 65534 | no | A sprite's animation: the frame shown, from 0. |
| `entries[].tile` | integer 1 to 65535 | no | A tile animation: the tile shown, 1 to 65535. |
| `entries[].ticks` | integer 1 to 65535 | no (8) | How long it shows, in ticks of 1/60 s, 1 to 65535. |
| `loop` | boolean | no (true) | Play again from the start. |
| `pingPong` | boolean | no (false) | Play back and forth. |

### setAnimation

**Change an animation.** Changes the graphics file: one undo step.

Changes an animation's sprite, entries (frame and ticks of 1/60 s each), loop or pingPong; a tile animation's tileSet, tile (the one that animates) and entries (tile and ticks each). Given another sprite without entries, entries beyond its last frame show its last frame; given another tile set, the tiles must exist in it. An animation of a sprite stays one, and a tile animation stays one.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `animation` | integer 0 to 65535 | yes | The animation's number, from 0. |
| `sprite` | integer 0 to 65535 | no | The sprite's number, from 0. |
| `tileSet` | integer 0 to 65535 | no | A tile animation: the tile set it animates. |
| `tile` | integer 1 to 65535 | no | A tile animation: the tile that animates, 1 to 65535. |
| `entries` | array of objects | no | The entries in the order they play, 1 to 1024: each shows a frame of the sprite (frame), or for a tile animation a tile of the tile set (tile, 1 on), for a number of ticks (1/60 s). |
| `entries[].frame` | integer 0 to 65534 | no | A sprite's animation: the frame shown, from 0. |
| `entries[].tile` | integer 1 to 65535 | no | A tile animation: the tile shown, 1 to 65535. |
| `entries[].ticks` | integer 1 to 65535 | no (8) | How long it shows, in ticks of 1/60 s, 1 to 65535. |
| `loop` | boolean | no | Play again from the start. |
| `pingPong` | boolean | no | Play back and forth. |

### duplicateAnimation

**Duplicate a animation.** Changes the graphics file: one undo step.

Adds a copy of a animation at the end of the list and selects it. Returns its number.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `animation` | integer 0 to 65535 | yes | The animation's number, from 0. |
| `name` | string | no | The copy's name; "<name> copy" if left out. |

### deleteAnimation

**Delete a animation.** Changes the graphics file: one undo step.

Deletes a animation; the ones after it move down one number.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `animation` | integer 0 to 65535 | yes | The animation's number, from 0. |

### renameAnimation

**Rename a animation.** Changes the graphics file: one undo step.

Gives a animation a new name (at most 16 bytes of UTF-8).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `animation` | integer 0 to 65535 | yes | The animation's number, from 0. |
| `name` | string | yes | A name of at most 16 bytes of UTF-8. |

### moveAnimation

**Move a animation in the list.** Changes the graphics file: one undo step.

Moves a animation to another place in the list; the ones between shift by one. Returns the new order of numbers.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `animation` | integer 0 to 65535 | yes | The animation's number, from 0. |
| `to` | integer 0 to 65535 | yes | The number it gets, from 0. |

### animationAt

**Which frame an animation shows at a time.** Reads only.

Returns the entry and frame (for a tile animation: tile) an animation shows a number of ticks (1/60 s) after it starts, as the console plays it, and whether it has stopped (without loop).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `animation` | integer 0 to 65535 | yes | The animation's number, from 0. |
| `tick` | integer 0 to 2147483647 | yes | Ticks of 1/60 s since it started. |

### saveRgfx

**The graphics file as .rgfx bytes.** Reads only.

Returns the graphics file as a .rgfx file, base64-encoded, with its size in bytes. It does not save to disk.

No input: `{}`.

### openRgfx

**Open a .rgfx file.** Changes the graphics file: one undo step.

Opens a .rgfx file given as base64 or a data URL. In the page with a project open it is added to the project as a new graphics file, the one open before is kept, and the undo history starts afresh; elsewhere it replaces the graphics file and undo brings the old one back. Returns the opened graphics file.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `rgfx` | string | yes | The file, base64 or a data URL. |

### importPng

**Import a PNG picture.** Changes the graphics file: one undo step.

Cuts a PNG picture into frames or tiles, left to right then top to bottom, as Import PNG does. into: "newSprite" (frames of frameWidth x frameHeight pixels, or the picture split across x down; a strip of square frames if left out), "newTileSet" (tiles of tileSize), "sprite" (frames at the sprite's own size, added or with replace instead of its frames) or "tileSet" (tiles added, or with replace instead of tiles 1 on). INDEXED8 colours are matched to a bank (colours "bank") or a new bank of the picture's own colours is made (colours "new", new assets only); a palette PNG whose palette is the bank's keeps its colour numbers. skipEmpty leaves out wholly transparent tiles, dedupe repeated ones. Returns what was made.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `png` | string | no | The PNG file, base64 or a data URL; or give path. |
| `path` | string | no | The .png file to read, instead of png. A path inside the MCP server's root folder (MCP server only). |
| `name` | string | no ("picture") | The picture's name, used for a new asset's name. |
| `into` | `"newSprite"` / `"newTileSet"` / `"sprite"` / `"tileSet"` | no ("newSprite") | Where the pieces go. |
| `index` | integer 0 to 65535 | no | The sprite or tile set for into "sprite" or "tileSet"; the selected one if left out. |
| `replace` | boolean | no (false) | Replace the frames (or tiles 1 on) instead of adding. |
| `frameWidth` | integer 1 to 256 | no | New sprite: frame width in pixels, 1 to 256. |
| `frameHeight` | integer 1 to 256 | no | New sprite: frame height in pixels, 1 to 256. |
| `across` | integer 1 to 65535 | no | New sprite: frames across the picture (sets frameWidth). |
| `down` | integer 1 to 65535 | no | New sprite: frames down the picture (sets frameHeight). |
| `tileSize` | integer 8 to 16 | no (8) | New tile set: 8 or 16 pixels a side. |
| `format` | `"INDEXED8"` / `"RGB565"` / `"ARGB8888"` | no | New asset: The pixel format: INDEXED8 (a colour number 0-255 a pixel, 0 transparent, drawn with a palette bank), RGB565 (16-bit colour, magenta #ff00ff is transparent) or ARGB8888 (32-bit colour with alpha). INDEXED8 if left out. |
| `colours` | `"bank"` / `"new"` | no | INDEXED8: "bank" matches the colours to a bank, "new" makes a bank of the picture's colours. |
| `bank` | integer 0 to 15 | no | With colours "bank" for a new asset: the bank; the selected one if left out. |
| `dither` | boolean | no (false) | Dither (Floyd-Steinberg) when colours are matched to a bank. |
| `skipEmpty` | boolean | no (false) | Tile sets: leave out wholly transparent tiles. |
| `dedupe` | boolean | no (false) | Tile sets: leave out repeated tiles afterwards. |

### exportPng

**Export a PNG picture.** Reads only.

Returns a PNG, as Export does: a sprite's frames side by side, or one frame; a tile set as a sheet of 16 tiles a row (tile 0 included), or one tile. An INDEXED8 asset gives a palette PNG of its bank (importing it again keeps the colour numbers); the others RGBA. Returns a data URL with the size in pixels.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sprite` | integer 0 to 65535 | no | The sprite's number, from 0. |
| `frame` | integer 0 to 65534 | no | One frame; all of them if left out. |
| `tileSet` | integer 0 to 65535 | no | The tile set's number, from 0. |
| `tile` | integer 0 to 65535 | no | One tile; the whole sheet if left out. |
| `scale` | integer 1 to 16 | no (1) | Each pixel drawn as scale x scale pixels, 1 to 16. |
| `path` | string | no | A .png file to write it to; it is then not returned. A path inside the MCP server's root folder (MCP server only). |

### exportBin

**Export raw bytes.** Reads only.

Returns the bytes a game copies to video memory, base64-encoded: a tile set's tiles as a TILE chunk holds them (for TileLayer.tiles_offset), a sprite's frames as a SPRT chunk holds them (frame n at n x width x height x bytes per pixel), or palettes: every bank, 256 colours of 4 bytes (ARGB, little endian) each.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `kind` | `"tileSet"` / `"sprite"` / `"palettes"` | yes | What to export. |
| `index` | integer 0 to 65535 | no | The tile set or sprite. |
| `path` | string | no | A .bin file to write them to; they are then not returned. A path inside the MCP server's root folder (MCP server only). |

### renderPng

**Draw a picture to look at.** Reads only.

Returns an RGBA PNG to look at, as the console draws it: a sprite frame (or all its frames side by side), a tile (or the whole tile set as a sheet of 16 tiles a row), or the frame (or tile) an animation shows tick ticks (1/60 s) after it starts. Scaled up scale times; transparent pixels stay transparent, or show background ("#rrggbb"). Returns a data URL with the size in pixels. In the page, showPreview shows the same pictures in a window, to see them in a screenshot.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sprite` | integer 0 to 65535 | no | The sprite's number, from 0. |
| `frame` | integer 0 to 65534 | no | The frame's number in the sprite, from 0. |
| `tileSet` | integer 0 to 65535 | no | The tile set's number, from 0. |
| `tile` | integer 0 to 65535 | no | The tile's number in the tile set, from 0 (tile 0 is never drawn by the console). |
| `animation` | integer 0 to 65535 | no | The animation's number, from 0. |
| `tick` | integer 0 to 2147483647 | no (0) | Animation: ticks of 1/60 s since it started. |
| `scale` | integer 1 to 32 | no (4) | Each pixel drawn as scale x scale pixels, 1 to 32. |
| `background` | string | no | A colour "#rrggbb" behind transparent pixels; none if left out. |

### openFile

**Open a file.** MCP server only (files on disk). Changes the graphics file: one undo step.

Opens a file inside the MCP server's root folder: a .rgfx file replaces the graphics file (undo brings the old one back) and becomes the file saveFile writes to; a .png is imported into the graphics file with the same options as importPng. Returns the graphics file, or what was imported.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | string | yes | The .rgfx or .png file. A path inside the MCP server's root folder (MCP server only). |
| `name` | string | no ("picture") | The picture's name, used for a new asset's name. |
| `into` | `"newSprite"` / `"newTileSet"` / `"sprite"` / `"tileSet"` | no ("newSprite") | Where the pieces go. |
| `index` | integer 0 to 65535 | no | The sprite or tile set for into "sprite" or "tileSet"; the selected one if left out. |
| `replace` | boolean | no (false) | Replace the frames (or tiles 1 on) instead of adding. |
| `frameWidth` | integer 1 to 256 | no | New sprite: frame width in pixels, 1 to 256. |
| `frameHeight` | integer 1 to 256 | no | New sprite: frame height in pixels, 1 to 256. |
| `across` | integer 1 to 65535 | no | New sprite: frames across the picture (sets frameWidth). |
| `down` | integer 1 to 65535 | no | New sprite: frames down the picture (sets frameHeight). |
| `tileSize` | integer 8 to 16 | no (8) | New tile set: 8 or 16 pixels a side. |
| `format` | `"INDEXED8"` / `"RGB565"` / `"ARGB8888"` | no | New asset: The pixel format: INDEXED8 (a colour number 0-255 a pixel, 0 transparent, drawn with a palette bank), RGB565 (16-bit colour, magenta #ff00ff is transparent) or ARGB8888 (32-bit colour with alpha). INDEXED8 if left out. |
| `colours` | `"bank"` / `"new"` | no | INDEXED8: "bank" matches the colours to a bank, "new" makes a bank of the picture's colours. |
| `bank` | integer 0 to 15 | no | With colours "bank" for a new asset: the bank; the selected one if left out. |
| `dither` | boolean | no (false) | Dither (Floyd-Steinberg) when colours are matched to a bank. |
| `skipEmpty` | boolean | no (false) | Tile sets: leave out wholly transparent tiles. |
| `dedupe` | boolean | no (false) | Tile sets: leave out repeated tiles afterwards. |

### saveFile

**Save the graphics file to disk.** MCP server only (files on disk).

Writes the graphics file as a .rgfx file inside the MCP server's root folder: to path, or to the file last opened or saved if path is left out. Only .rgfx files are written, so no other kind of file is overwritten. Returns the path and the size in bytes.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | string | no | The .rgfx file; the one last opened or saved if left out. A path inside the MCP server's root folder (MCP server only). |

### undo

**Undo.** Changes the editor, not the graphics file.

Undoes the last change, whether made in the editor or by a tool. Returns whether there was one to undo.

No input: `{}`.

### redo

**Redo.** Changes the editor, not the graphics file.

Redoes the last change undone. Returns whether there was one to redo.

No input: `{}`.

### setTool

**Pick a drawing tool.** Page only (the editor itself, not the graphics file).

Picks the editor's tool for mouse drawing: pencil, eraser, line, rect, ellipse, fill (flood fill), picker (eyedropper), select, origin (hot spot); filled makes rectangles and ellipses filled.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tool` | `"pencil"` / `"eraser"` / `"line"` / `"rect"` / `"ellipse"` / `"fill"` / `"picker"` / `"select"` / `"origin"` | yes | The tool. |
| `filled` | boolean | no | Rectangles and ellipses filled. |

### setDrawColours

**Set the drawing colours.** Page only (the editor itself, not the graphics file).

Sets the editor's primary (left button) and secondary (right button) colours for the selected asset's format: colour numbers 0-255 for INDEXED8, "#rrggbb" or "#rrggbbaa" for RGB565 and ARGB8888, or "transparent".

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `primary` | integer or string | no | A colour. INDEXED8: a colour number 0-255 of the bank (0 is transparent), or "#rrggbb" for the nearest colour of the bank. RGB565 and ARGB8888: "#rrggbb" or "#rrggbbaa" (alpha 00-ff; in RGB565 alpha below 80 is transparent). "transparent" in every format. |
| `secondary` | integer or string | no | A colour. INDEXED8: a colour number 0-255 of the bank (0 is transparent), or "#rrggbb" for the nearest colour of the bank. RGB565 and ARGB8888: "#rrggbb" or "#rrggbbaa" (alpha 00-ff; in RGB565 alpha below 80 is transparent). "transparent" in every format. |

### setView

**Zoom and grids.** Page only (the editor itself, not the graphics file).

Sets the editor's zoom (screen pixels a picture pixel, 1 to 64; 0 fits the picture to the window), the pixel grid, the tile grid and onion skin (the previous frame shown faintly). Returns the zoom in use and the settings.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `zoom` | integer 0 to 64 | no | Screen pixels a picture pixel, 1 to 64; 0 to fit. |
| `grid` | boolean | no | The pixel grid. |
| `tileGrid` | boolean | no | The tile grid. |
| `onion` | boolean | no | Onion skin. |

### showPreview

**Show a picture in a window.** Page only (the editor itself, not the graphics file).

Shows a picture in a preview window over the editor, for an agent that sees the page only in screenshots (renderPng returns the picture as data, which such an agent cannot look at): a sprite frame, or all its frames side by side; a tile, or the whole tile set as a sheet; or an animation, playing at the console's speed. The window follows changes to the graphics file, can be dragged by its title and is closed with its x or close: true. Returns what it shows and its size in screen pixels.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sprite` | integer 0 to 65535 | no | The sprite's number, from 0. |
| `frame` | integer 0 to 65534 | no | The frame's number in the sprite, from 0. |
| `tileSet` | integer 0 to 65535 | no | The tile set's number, from 0. |
| `tile` | integer 0 to 65535 | no | The tile's number in the tile set, from 0 (tile 0 is never drawn by the console). |
| `animation` | integer 0 to 65535 | no | The animation's number, from 0. |
| `scale` | integer 0 to 32 | no (0) | Each pixel drawn as scale x scale screen pixels, 1 to 32; 0 or left out fits the picture to about 480 x 360. |
| `close` | boolean | no | Close the window instead. |

### captureView

**A picture of the editor's canvas.** Page only (the editor itself, not the graphics file).

Returns what the editor's canvas shows now (the picture at its zoom, with grids and selection) as a PNG data URL, with its size in screen pixels.

No input: `{}`.

### listFiles

**List the graphics files in the project.** Page only (the editor itself, not the graphics file).

The graphics files kept in this browser in the open project, oldest first: id, name, file name, whether changed since last saved to disk, when last changed, and which one is open. newGraphics and openRgfx add a graphics file to the project; switchFile opens another.

No input: `{}`.

### switchFile

**Work on another graphics file.** Page only (the editor itself, not the graphics file).

Opens another graphics file of the project (an id from listFiles), where it was left; the one open now is kept first. The undo history starts afresh.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | string | yes | The graphics file's id, from listFiles. |
