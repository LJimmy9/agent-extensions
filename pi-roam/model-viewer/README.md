# Model viewer

Opens 3D models in Pi's File pane, where pictures and PDFs open already.

| Format | |
| --- | --- |
| `.glb` | The best choice: everything is in one file. Draco, Meshopt and KTX2 compression work. |
| `.gltf` | Shapes and pictures inside the file are shown. What lies in other files is left out and named. |
| `.usdz` | Same: what is in the package is shown. |
| `.stl`, `.ply` | Shape, and a PLY's colours or points. |
| `.obj` | The shape, in grey: its materials are always in another file, which is named. |

A `.blend` file can't be shown. Export it from Blender as `.glb`.

## Look around

| | Mouse | Touch | Keys |
| --- | --- | --- | --- |
| Turn | drag | one finger | arrows |
| Zoom | wheel | two fingers | `+` `-` |
| Move | right button, or Shift and drag | two fingers | |
| First view | the button at the bottom right | same | `0` |

Models with animations have **Play**, and a menu if there are several. The line below the model says how many triangles it has and how wide, high and deep it is as it stands. STL, OBJ and PLY files name no unit, so theirs says "units".

The light is always the same neutral one; lamps in the file are off.

## In a list

Another plugin can show the viewer in a list, as a list of changed files does. There it is a 300 px high box that scrolls with the list. Press the model to turn it; press elsewhere or Esc to scroll again. Browsers allow only a few 3D pictures at a time, so with more than six open, the one untouched for longest becomes a still picture until you press it.

## Limits

- Files up to 256 MB. Phones may give up on smaller ones that unpack to a lot of memory.
- The viewer reads only the file you opened, never the files beside it or anything on the web.
- A USDZ that says no unit is taken as metres.

## How it works

1. `web.tsx` registers `ModelViewer` with Pi's File pane (`fileViewer`).
2. `engine.ts` loads the 3D engine (three.js) when the first model opens. Until then the plugin costs a page a few kilobytes.
3. `engine/` is that engine's source: `read.ts` reads the formats, `view.ts` draws. It draws only when something changes.
4. `built/` is the engine bundled, with the decoders, and is committed: Pi installs no development packages with a plugin and allows its page no scripts from elsewhere.
5. `server.ts` lets the page run WebAssembly (`'wasm-unsafe-eval'`), which the decoders are. Pi's terminal does the same.
6. `live.ts` keeps the number of models drawn at once inside a list small.

### For another plugin

Take the viewer from Pi's registry `FileViewers` by extension and mount its `component` with a `file` that stays the same object. Outside the File pane it is the box above, as wide as its parent. The CSS variable `--model-viewer-height` on any ancestor sets another height. It handles scrolling itself, so add no overlay and no `touch-action`.

## Work on it

```sh
npm run build         # after a change in engine/, or of three's version
npm run check         # types, format, built/ up to date, Pi's own check
npm test
CHROMIUM_BIN=/path/to/chromium PI_ROAM_BROWSER_TESTS=1 npm run test:browser
```

The browser needs WebGL; without a graphics card, Chromium's `--use-angle=swiftshader --enable-unsafe-swiftshader`.

`test/models.ts` makes the test models. The four in `test/fixtures/` are its box packed with gltf-transform (Draco, Meshopt) and ktx2-encoder (KTX2).

## Licence

[MIT](LICENSE). three.js and the decoders in `built/` have licences of their own: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
