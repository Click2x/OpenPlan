# OpenPlan

Local-first home layout studio. Your own agent turns sketches, photos and measurements into a checked floor plan, fits furniture one piece at a time, and builds a 3D model on your machine. No server, no account, no CDN.

```bash
npm install
npm run dev                      # http://127.0.0.1:5173, serves homes/sample
HS_HOME=homes/mine npm run dev   # your own home folder (needs a home.json)
npm run build                    # builds the viewer bundle + the app
npm test                         # 64 tests: geometry, assembly solver, fit checks, verbs, every exporter
```

## How it fits together
- `homes/<name>/home.json` is the only source of truth. Measurements carry a source and a confidence. Coordinates are derived, never stored.
- `src/core` (pure TypeScript, no I/O) holds the schema, geometry, validation, fit engine and assembly solver. The CLI, MCP server and browser all import it.
- Agent API = two registries. **Verbs** (`src/core/verbs.ts`, pure) are the only way `home.json` changes. **Tools** (`src/node/tools.ts`: `show`, `read_home`, `undo`, `render_view`, `export`) do files and rendering. The CLI (`hs <name> '<json>'`), MCP (`npm run mcp`) and the web app (`/api/verb`, `/api/tool`) serve both. `hs schema` writes the JSON Schema for the home and for every verb's and tool's arguments.
- Layers: `src/core` (zod only) → `src/render` (three + core) and `src/export` (core) → `src/node` (files, headless browser) → `src/cli`, `src/mcp`, `src/web` (this UI). `tests/boundaries.test.ts` enforces it.
- The web app edits through those verbs, saves through a localhost API (127.0.0.1, per-session token, same-origin), and live-reloads when the agent changes the file.
- `.history/` keeps the last 50 versions, so `hs undo` and Ctrl+Z work.
- `playbook/INTAKE.md` is the process your agent follows.

## What works
- Rooms as polygons from edge lengths and turns (L-shapes, notches), with closure check, suspect-edge hint and listing-area cross-check.
- Doors with hinge, swing and radius; windows with sill; heaters/outlets as obstacles.
- Multi-room assembly from shared doors: enumerates mirror options, scores hinge/swing/compass/overlap, asks a left/right check, never confirms silently.
- 2D fitter on a 0.5 in grid: drag (including into another room: it stays exactly where dropped), rotate, flip, composite pieces, footprint variants. Red = overlap / heater / out of room. Amber = blocks a swing, covers an outlet, or won't fit through the door.
- Walkway width between doors, door-passage check along the route from the front door, unverified-edge uncertainty on verdicts.
- Whiteboard: circle or note on the plan; anchored to the things inside; agent reads and resolves them.
- 3D dollhouse + first-person walkthrough with wall/furniture collision.
- **Exports** (one registry in `src/export/index.ts`; CLI `hs export list`, the **Export** button, and any agent all use it). Everything is made locally and is sanitised by default: no photos, no whiteboard notes, no address, and no furniture unless asked.
  - Pages: listing sheet (realtors), move plan with will-it-fit verdicts and per-room tick lists (movers). HTML, PDF (`--pdf` or the print dialog).
  - Drawings: SVG/PNG plan (marketing, web, designers), layered DXF (CAD, contractors, permits).
  - 3D: GLB/glTF, OBJ+MTL, USDZ (Apple AR Quick Look) and IFC4 (BIM: storey, spaces with floor areas, walls with real door/window voids), all from the same model the viewer shows.
  - Shareable viewer: one HTML file anyone can open offline to orbit the model or walk through it (`hs export viewer-html`).
  - Data: CSV for rooms, doors and windows, furniture inventory, open measurements; full JSON (backup, agents) and shareable JSON.
  - Add a format by adding one entry to `EXPORTERS`.
- Input handling: lengths accept `10'6"`, `3.2m`, `320cm`, `12 3/8`. A written label that disagrees with the number gets flagged, and a closure error suggests the likely misread digit (1 vs 7).
- Fit helpers: `add_preset` (typical furniture sizes, low confidence), `suggest_placement` (clear spots, best first; UI key `S`), accessible standard (36 in routes), "would fit with the door leaf off".
- Display: feet/inches or metric (`M` key, or `patch display`). Plan SVG can print to scale (`hs export plan-svg --scale 48`). Box labels export for movers.
- Scale calibration for captures with no real units (video/photogrammetry): `calibrate_scale` cross-checks 2+ reference lengths and says which to re-measure or re-film. The reconstruction step itself is NOT built.
- `hs schema` writes `schema/home.schema.json` (JSON Schema of `home.json`) for other tools and agents.
- UI keys: `?` list, `D` duplicate, `S` find a spot, `M` units, `R`/`F` rotate/flip.
- **Products**: `add_product` stores where a piece is sold, every listed dimension with its source and the text as written, and one box per part with its own height (a daybed is a 20.5 in frame and a 37.5 in headboard). Listing numbers count as 80% certain; sizes the listing does not give must be marked derived or estimated and show up as questions. Photos go in with `import_image` (or drop them on the app); they are stored in `assets/` by content hash and stay on your computer. The fit check now knows heights: a part rising above a window sill is amber, anything taller than the ceiling is red, and door passage uses the tallest part.
- **Layouts**: save several furniture arrangements in one home (`save_layout`, `use_layout`, or the Layout menu in the app) and compare them with `compare_layouts`: fit status, tightest clearance, walkways, floor used and what is still unverified, per layout. The demo home has three for Junie's room: loft, daybed + 50.6 in toy cabinet, daybed + 74.3 in bookshelf.
- **Products from a listing**: `fetch_product {url}` reads one store page you name (Amazon is refused: send screenshots instead); `place_item {item, room, wall:"N"}` puts a piece against a wall without coordinates. The agent's steps are in `playbook/PRODUCT.md`.
- **Product photos in 3D**: import a product photo, then `cutout_image` removes a white background and the photo stands in the room at the listed width and height, casting a shadow shaped like the product. A photo that is not straight-on shows as a card above the piece instead. Photos stay in your home folder (`assets/`, not committed) and appear only in your own renders and comparison sheets.
- **Comparison sheet**: `hs export comparison-sheet out.html` (add `--pdf` or `--png`) puts every saved layout side by side: verdict, a doorway render, the room plan, tightest clearance and walkways, each piece's listing numbers with where they came from, and what is still unverified. Product photos you imported appear on the cards (cropped as `set_product_image` recorded). The sheet is for your household: product images belong to their retailers.
- **Views**: camera presets resolved from the plan (`doorway:<room>`, `corner:<room>`, `top:<room>`, `iso:<room>`, `elevation:<room>/<edge>`), saved views (`add_view`), and `resolve_view` to see where a camera stands and what it sees without rendering.
- `render_view` draws PNGs so the agent can check its own work: presets `orbit`, `top`, `plan`, or `eye` with `x`, `y`, `yaw` (degrees, 0 = north). Pass `views: [...]` to batch. It uses a small snapshot page in headless Chromium (Playwright's browser, or your installed Chrome / Edge); no dev server. Over MCP the images come back attached. `hs render plan|3d|top` is a shorthand.

## Before the Box: the free Claude kit (rough test version)
`kit/before-the-box/` is a Claude skill that answers "will this fit?" from two photos and three tape measurements, before anything is ordered. Claude reads the listing and photos; the same engine as the app does the math (`src/kit`), bundled into one file that needs only Node. `npm run build:kit` writes `dist/kit/before-the-box.zip`, ready for Claude's "Upload skill". It handles rectangular rooms, and it doesn't check turns in hallways, on stairs or in elevators. The allowance for sizes guessed from photos (10%, at least 3 in) is an assumption until real rooms are scored with its "photo test".

## Known limits (MVP)
- Sketch and photo reading is the agent's job (via verbs). The app does no image processing.
- Fit checks are 2D. Door passage ignores tilting and corner turns, so it is conservative.
- One storey. No stairs, curved walls or ceiling slopes.
- IFC and USDZ are checked structurally (references resolve, attribute counts match the IFC4 schema, zip alignment, USDA balance) but have not been opened in Revit/ArchiCAD or on an iPhone. DXF, OBJ and GLB likewise: GLB loads in three.js; the rest are untested in outside apps.
- No importers yet (RoomPlan, Polycam). `hs add_items '@file.json'` merges someone's furniture file.
- PNG and PDF in the browser go through canvas and the print dialog; headless Chromium gives true files via the CLI.

## Run it on Windows: `test.bat`
Double-click `test.bat` (or run it in a terminal). It installs Node 20+ (via winget) if missing, runs `npm install`, installs Claude Code, writes `.mcp.json` so Claude Code can drive the app, starts the app on http://127.0.0.1:5173 and opens it.
Options: `test.bat homes\mine`, `/noclaude`, `/tests`. Not yet tested on a real Windows machine.

## No local agent? Paste-in mode
Click **Add with AI**: copy the instructions into any chat assistant (with your photos and sketches), paste its reply back, Apply. Same checks as the verbs. CLI equivalents: `hs prompt`, `hs batch reply.json`.

## Wall dimensions form
Click **Wall dimensions**: every wall of every room in one form, with a small diagram showing which wall is e1, e2... Type what the tape says (inches, or 9'11", or 15 3/4); each room shows live whether it closes. Empty boxes keep the current number.

## Arrange rooms
Press `A`: drag a room, `R` turns it, `F` mirrors it, arrows nudge. Verbs: `place_room`, `move_room`, `rotate_room`, `flip_room {keepPose}`.
