# Plan: "Will this product fit, and how will it look?"

Status: plan only, nothing implemented. Owner: Bryant.

## 1. Goal and the case that drives it

A user points their AI (Claude Code over MCP, or any chat AI through the paste-in batch box) at a product listing and gets back: a checked fit verdict, a 2D plan with the product in place, eye-level 3D views, and a one-page comparison sheet, all showing the retailer's product photos.

Reference case, done by hand on 2026-12: Amazon dinosaur twin daybed (80 x 43 overall, 75 x 39 mattress, 37.5 headboard, 20.5 sides) against the existing loft bed in one bedroom, two orientations. The hand process and what each step tells us to build:

| Hand step (scratchpad) | What was wrong with it | Replaced by |
|---|---|---|
| Two fake items `dino_frame` + `dino_head`, two placements kept in sync by hand, no `source` | `Item.height` is one number for the whole piece; no provenance | Per-part heights + `add_product` (Phase 1) |
| `vA.json` / `vB.json` / `vC.json` copied over `home.json` | Options live outside the data model | `layouts` + `save_layout` / `use_layout` (Phase 2) |
| `walkbeds.cjs`: start Vite, click the Walk tab, `__openplan.setWalkPose(103,-108,52,-6)` with hand-found coordinates | Agent wrote coordinates; screenshot includes app chrome; not reachable from MCP | Named camera presets + `render_view` tool (Phase 2) |
| `beds.py` / `beds2.py`: room polygon and furniture re-typed into a hand-written SVG | Second copy of the geometry, can drift from `home.json` | `comparison-sheet` exporter on `planSvg` (Phase 3) |
| No product photo anywhere | | Assets + cards + billboards (Phases 1, 3, 5) |

## 2. Findings in the current code that shape the plan

- `src/core` is already pure (zod only) and `applyVerb(home, verb, args) -> {home, report}` has no I/O. Keep that. Images, fetching and rendering are I/O and must not go into `applyVerb`.
- `hs render` and `hs export` exist only in the CLI. The MCP server registers `VERBS` plus `show` / `read_home` / `undo`, so an MCP agent today cannot render or export at all.
- `src/web/view3d.ts` imports `./state` and mixes scene building, walk controls and collision. The standalone viewer reuses it by importing `web/state`. The renderer is not separable yet.
- `src/cli/render.ts` boots a Vite dev server per screenshot and captures the whole app window. `playwright` is resolved with `createRequire` but is not in `package.json` (it works here only because it is installed globally).
- MCP tools take `args: record<string, any>`; there are no per-verb argument schemas for another app to consume.
- `meta()` gives `src: "listing"` a default confidence of 1. Listing dimensions are often rounded or wrong.
- The local API body cap is 1 MB JSON; there is no upload path. `homes/<name>/sources/` is mentioned in `store.ts` but unused.

## 3. Key decisions

1. **Two registries.** Pure *verbs* (`src/core/verbs.ts`, unchanged contract) change `home.json`. I/O *tools* (new `src/node/tools.ts`: `import_image`, `list_assets`, `get_asset`, `fetch_product`, `render_view`, `export`) touch files, network and the headless browser. Both registries are exposed by the CLI, the MCP server and the web app's `/api`. Tools never write `home.json` directly; when they must record something (a new asset) they call a verb.
2. **Schema stays `schema: 1`, additive only.** Every new field is optional so all existing homes parse unchanged.
3. **Honest default look.** The true-size proxy (boxes built from sourced dimensions) is always what the fit check and the picture are based on. The product photo is shown as a card and as a scaled cutout billboard; it is only wrapped onto a box face when the photo is a straight-on shot. A perspective lifestyle photo stretched over a box looks wrong and implies accuracy we do not have.
4. **Options are data.** Layouts and camera views are stored in `home.json`, so a comparison is reproducible and re-renders after any measurement is corrected.
5. **No native image dependency.** Image decoding, resize, crop and background keying run on canvas in whichever browser is rendering (the app or headless Chromium). Node only sniffs type and size from file headers.

## 4. Data model changes (`src/core/schema.ts`)

```ts
// Src gains two values. Existing "listing" = text/spec table on the listing.
Src = [..., 'listing-image',  // read off a dimension diagram image by the AI
            'listing-api']    // structured retailer feed
// Default conf in meta(): listing 0.8, listing-image 0.7, listing-api 0.85 (was 1 for listing).

Part += {
  name?: string,                      // "headboard", "side rail", "mattress"
  z0?: number,                        // bottom above floor, default 0
  h?: claim(number),                  // default Item.height
  color?: string,
  source?: { src, conf?, note? },     // provenance of this part's own numbers
  face?: { side: 'front'|'back'|'left'|'right'|'top', image: string /*asset id*/, crop?: Crop }
}

Item += {
  product?: {
    url?: string, retailer?: string, sku?: string, title?: string,
    price?: { v: number, currency: string, asOf: string },
    dims: [{ label: string, v: number, src: Src, conf?: number,
             quote?: string,          // the text as written: "80\"L x 43\"W"
             asset?: string }],       // the image it was read from
    images: [{ asset: string, role: 'hero'|'front'|'side'|'top'|'dimensions'|'lifestyle',
               crop?: Crop, cutout?: string /*derived asset id*/ }],
    display?: 'proxy'|'billboard'|'face'   // default billboard if a hero image exists
  }
}
Crop = { x, y, w, h }   // fractions 0..1 of the original, non-destructive

Home += {
  assets:  [{ id, file, mime, w, h, bytes, sha256,
              origin: 'user-upload'|'user-fetch'|'api-hotlink'|'derived',
              sourceUrl?, derivedFrom?, addedAt }],
  layouts: [{ id, name, note?, placements: Placement[] }],   // home.placements stays the active one
  views:   [{ id, name, preset: string, room?: string, target?: string /*placement id*/,
              eye?: number, fov?: number, pos?: {x,y,z}, yaw?: number, pitch?: number }]
}
```

Files: `homes/<name>/assets/<sha256[0:16]>.<ext>`. Names come from the hash only. Add `homes/*/assets/` to `.gitignore`. `api-hotlink` assets have no file, only `sourceUrl` (see section 9).

Rules enforced in `validate` / `add_product`:
- Every `dims` entry needs `src`; `add_product` rejects a dimension with none.
- The bounding box of `parts` must match the "overall" dims within 0.5 in, else a warning naming both numbers.
- A part number that is not in `dims` must be `derived` (with the arithmetic in `note`) or `photo` (estimate). Estimates become entries in `questions`.
- Fit verdicts whose margin is smaller than the listing tolerance (1 in) say "depends on listing dimensions, unverified".

Consequences elsewhere in core:
- `model3d.ts`: furniture parts extrude `z0 .. z0+h`; `Part3` gains `placement`, `item`, `partName`, `face?`, `material?: 'wall'|'floor'|'glass'|'door'|'furniture'|'trim'` so the renderer chooses materials without parsing colours.
- `fit.ts`: door passage uses the max part top instead of `item.height`. New checks made possible by part heights: `covers-window` (part top above sill where the footprint touches a window span, amber) and `above-ceiling` (red).

## 5. New verbs (pure, in `VERBS`, documented in `VERB_DOCS`, typed arg schema each)

| Verb | Args | Notes |
|---|---|---|
| `add_product` | `id, name, url?, retailer?, title?, price?, dims[], parts[], images[]?, display?` | Creates or replaces an item with `product`. Returns warnings (bbox mismatch, estimated parts) and questions. |
| `set_product_image` | `item, asset, role, crop?, face?: {part, side}` | Attach or re-crop an image; optionally map it to a box face. |
| `register_asset` | asset record | Called by the `import_image` / `fetch_product` tools, not by agents. |
| `save_layout` | `id, name, note?` | Snapshot of current `placements`. |
| `use_layout` | `id` | Make a layout active. |
| `remove_layout` | `id` | |
| `compare_layouts` (read-only) | `layouts[], room?, standard?` | Per layout: fit status per placement, tightest clearance, walkway width, door-passage verdict, window/heater/outlet conflicts, floor area used, list of unverified numbers the verdict depends on. Feeds both the agent and the sheet. |
| `add_view` | `id, name, preset, room?, target?, eye?, fov?` | Save a named camera. |
| `resolve_view` (read-only) | `view \| preset, room?, target?, layout?` | Returns camera position/target in world inches and what is visible. Lets an agent check a view without rendering. |

Camera presets (resolved in new `src/core/views.ts`, pure geometry, replaces hand-written `setWalkPose` numbers):

- `doorway:<room>[/<opening>]`: stand 12 in inside the door at eye height (default 62, `eye: 42` for a child), look at the target placement, else the room centroid.
- `corner:<room>`: the corner with the largest unobstructed view of the target, 75 degree FOV.
- `top:<room>`: orthographic, straight down, room fitted with margin.
- `iso:<room>`: dollhouse of one room, walls cut at 54 in, the two walls nearest the camera hidden.
- `elevation:<room>/<edge>`: orthographic view of one wall. This is the view that shows a headboard against a window sill.
- `orbit`: whole home, current default.

## 6. New tools (I/O, `src/node/tools.ts`, one registry for CLI + MCP + `/api/tool`)

| Tool | Args | Result |
|---|---|---|
| `import_image` | `path \| url \| dataBase64, role?, note?` | Sniffs magic bytes (PNG/JPEG/WebP only, no SVG), 15 MB cap, hashes, copies into `assets/`, calls `register_asset`. Returns asset id. `url` is fetched from the user's machine. |
| `list_assets` | `unused?: boolean` | Asset records. Finds images the user dropped into the web app or into `homes/<name>/inbox/`. |
| `get_asset` | `id, maxPx?` | MCP image content block so the agent can read a dimension diagram. |
| `fetch_product` | `url` | One page load on the user's machine with their own browser profile. Returns title, JSON-LD `Product`, spec-table text, image candidates (imported as assets), a page screenshot asset. It does not interpret dimensions; the agent does and must tag them. Fails cleanly ("blocked, send screenshots instead"). |
| `render_view` | `view \| preset, room?, target?, layout?, size?, labels?, dims?, out?` | PNG path, plus an MCP image block (downscaled to 1568 px) so the agent sees its own output. Accepts `views: [...]` to batch in one browser. |
| `export` | `id, out?, ...options` | The existing `EXPORTERS` registry, now reachable from MCP. New id `comparison-sheet`. |

Web app: a drop zone and a **Snapshot** button call the same tools through `/api/tool` (token + same-origin as today, new raw-body upload route with the 15 MB cap). The in-browser snapshot uses `canvas.toBlob`, no Playwright needed.

## 7. How an agent drives it end to end (the daybed, over MCP)

User: "Would this fit in Junie's room instead of the loft? Try both ways." + three screenshots saved to `~/Downloads`.

```
show {}
import_image {path:"~/Downloads/dino-hero.png", role:"hero"}        -> a_91c2
import_image {path:"~/Downloads/dino-dims.png", role:"dimensions"}  -> a_4be0
get_asset   {id:"a_4be0"}                                            (agent reads the diagram)

add_product {id:"dino_daybed", name:"Dinosaur twin daybed", retailer:"amazon", url:"https://www.amazon.com/dp/...",
  images:[{asset:"a_91c2",role:"hero"},{asset:"a_4be0",role:"dimensions"}],
  dims:[{label:"overall length",v:80,  src:"listing-image",quote:"80\"",  asset:"a_4be0"},
        {label:"overall width", v:43,  src:"listing-image",quote:"43\"",  asset:"a_4be0"},
        {label:"mattress",      v:75,  src:"listing-image",quote:"75\" x 39\"",asset:"a_4be0"},
        {label:"headboard height",v:37.5,src:"listing-image",quote:"37.5\"",asset:"a_4be0"},
        {label:"side height",   v:20.5,src:"listing-image",quote:"20.5\"",asset:"a_4be0"}],
  parts:[{name:"frame",    x:0,   y:0,w:80, d:43,z0:0,h:20.5},
         {name:"headboard",x:77.5,y:0,w:2.5,d:43,z0:0,h:37.5,
          source:{src:"derived",conf:0.5,note:"thickness = (80-75)/2"}}]}
  -> ok; question: "Headboard thickness is derived, not listed. Which end is the headboard on in your room?"

save_layout {id:"loft", name:"Keep the loft bed"}
remove_placement {id:"p_loft"}
suggest_placement {item:"dino_daybed", room:"junie", n:4}
place_item {id:"p_dino", item:"dino_daybed", room:"junie", x:..., y:..., rot:90}   (values from suggest_placement)
fit_report {}                         -> e.g. covers-window: headboard 37.5 vs sill; closet door swing clear by N in
save_layout {id:"dino_east", name:"Daybed, long side on east wall"}
move_placement {id:"p_dino", ...second suggestion...}
save_layout {id:"dino_north", name:"Daybed under the window"}

compare_layouts {layouts:["loft","dino_east","dino_north"], room:"junie"}
render_view {views:[{preset:"doorway:junie",target:"p_dino",layout:"dino_east"},
                    {preset:"doorway:junie",target:"p_dino",layout:"dino_north"},
                    {preset:"elevation:junie/e5",layout:"dino_north"}]}
export {id:"comparison-sheet", layouts:["loft","dino_east","dino_north"], room:"junie", pdf:true}
```

The agent then answers with margins and what is unverified, and asks one question at a time (CLAUDE.md rules unchanged). No coordinates are invented: positions come from `suggest_placement`, cameras from presets.

**Paste-in mode (any chat AI).** The chat AI cannot call tools, so: the user drops the same screenshots into the Add-with-AI dialog (imported as assets, original filename kept as an alias); `agentPrompt()` gains a product section; the AI's reply uses `add_product` with `"asset":"dino-dims.png"`; `applyBatch` resolves filename aliases to asset ids. After Apply, the dialog offers "Compare layouts" and "Make sheet" buttons that call `render_view` / `export`. Same verbs, same checks.

## 8. Rendering polish (three.js r187, all local, no CDN or HDR downloads)

Move scene building to `src/render/` (see section 12). Then:

- **Colour pipeline:** `outputColorSpace = SRGBColorSpace`, `toneMapping = NeutralToneMapping` (keeps product colours close to the photo; ACES shifts them), exposure tuned once. All image textures `colorSpace = SRGBColorSpace`, anisotropy at max.
- **Ambient light:** `RoomEnvironment` through `PMREMGenerator` as `scene.environment` (procedural, ships with three) instead of the flat `HemisphereLight`.
- **Sun and shadows:** one `DirectionalLight`, direction from `home.north` when set, `castShadow`, 2048 map, shadow camera fitted to the home bbox, `bias`/`normalBias` tuned, soft PCF filtering. Ceilings do not cast (otherwise walk mode is black); in walk and doorway views add one `RectAreaLight` per window (`RectAreaLightUniformsLib.init()`) and a weak ceiling `PointLight` per room so interiors read naturally.
- **Ambient occlusion:** `EffectComposer` -> `RenderPass` -> `GTAOPass` -> `OutputPass`, MSAA via a multisampled render target. This is what makes boxes sit on the floor. Fall back to no AO when the frame time is over budget in live walk mode; always on for snapshots.
- **Geometry:** furniture parts become `RoundedBoxGeometry` (0.4 in radius) in place of `ExtrudeGeometry` + black `EdgesGeometry` lines. Add baseboards (3.5 in) along solid wall spans, door and window casings, window glass as `MeshPhysicalMaterial` with `transmission`. Merge static geometry per material with `BufferGeometryUtils.mergeGeometries`.
- **Materials:** floor from a procedurally drawn plank `CanvasTexture` (repeat set in inches, slight per-plank tone variation); walls matte off-white, roughness 0.95; furniture colour from the hero image's dominant colour (computed at import, stored as `Part.color` with `src: derived`), fabric vs wood roughness by a simple `material` hint.
- **Fit status without ruining the look:** drop the full red/amber recolour in presentation renders; show status as a floor outline ring and a label chip. The plan view keeps the full colours.
- **Labels and dimensions:** `CSS2DRenderer` chips (name, W x D x H, source badge). Dimension lines with end ticks for overall size and for the tightest clearance from `compare_layouts`. Headless screenshots capture the DOM layer, so live and snapshot labels are the same code.
- **Camera:** presets from section 5. Orthographic camera for `top` and `elevation`. For `iso`, hide walls whose inward normal faces away from the camera. Snapshots render with damping off and a fixed frame count so they are deterministic.

## 9. Image pipeline

1. **Intake** (`import_image`): type sniff, size cap, hash, store the original untouched. EXIF is never read into `home.json`.
2. **Crop:** non-destructive `Crop` on the image reference, applied with texture `offset`/`repeat` in 3D and `<clipPath>` / `preserveAspectRatio` in SVG. The AI proposes a crop; the web app has a crop handle to correct it.
3. **Cutout (optional, Phase 5):** canvas flood-fill from the four corners keyed on near-white with a soft edge. This covers the standard white-background hero shot, is deterministic and has no dependency. The result is saved as a `derived` asset and trimmed to its alpha bounding box. ML matting is an opt-in plugin later (note: `@imgly/background-removal` is AGPL), or the user supplies a transparent PNG.
4. **Display modes:**
   - `proxy`: true-size boxes only.
   - `billboard` (default with a hero image): the cutout on an upright plane standing in the item's footprint, width scaled to the item's width along its long axis and height to the tallest part, facing the camera about the vertical axis, `alphaTest` plus a `customDepthMaterial` so it casts a correct shadow. The proxy is drawn as a faint true-size volume around it with dimension lines. If the cutout's aspect ratio differs from the claimed W:H by more than 10 percent, the photo is not a straight-on view: show it as a floating card instead and say so.
   - `face`: `Part.face` maps a straight-on photo to one box face with "contain" fit and the part colour as letterbox. Use only for `front` / `side` / `top` role images.
5. **2D plan:** product thumbnail inside the footprint (clipped, 35 percent opacity under the label) and a product card in the margin with a leader line.
6. **Rights and terms (short, not legal advice).** Product photos belong to the retailer or brand. This tool keeps user-supplied images on the user's disk for their own buying decision, never uploads them, and fetches a page only when the user asks about that one product. No crawling, no catalogue building, no watermark removal. Amazon's conditions of use prohibit automated access, so for Amazon the default intake is screenshots or saved images; `fetch_product` shows a warning for hosts whose terms forbid it and the user decides. Default exports stay sanitised (no product images); the comparison sheet includes them and is footed "Product images belong to their owners. Personal use." Licensed route: a `ProductSource` adapter interface with a retailer-API implementation (Amazon Product Advertising API or its successor, via an Associates account; other affiliate feeds). Those licences generally require serving images from the retailer's URL with a link back and limit caching, which is what `origin: "api-hotlink"` is for. A hosted future app must use licensed feeds or user uploads, not stored scraped images.

## 10. Headless rendering

- New entry `src/snapshot/main.ts`, built like the viewer into `public/snapshot.iife.js` (third Vite lib config). It imports only `core` and `render`.
- `src/node/snapshot.ts`: launch Chromium once per tool call, `page.setContent` with the bundle, the home JSON and assets passed as `file://` URLs (or data URIs); call `window.__render(viewSpec)` which resolves after textures are decoded and two frames have rendered; screenshot the stage element at `deviceScaleFactor: 2`. No Vite server, no app chrome, no clicking tabs.
- Flags `--use-gl=swiftshader --enable-unsafe-swiftshader` as today (works in the sandbox and on machines without a GPU).
- Add `playwright-core` as an `optionalDependency` and launch with `channel: 'chrome'`, then `'msedge'`, then bundled Chromium, so a Windows user needs no browser download. If none is found, the tool says to use the web app's Snapshot button.
- `hs render plan|3d` keeps working as an alias for `render_view`. `window.__openplan.setWalkPose` stays for manual use but nothing depends on it.

## 11. Phases

Each phase is shippable on its own; `npm test` and `npm run typecheck` pass at the end of each.

### Phase 0: seams (about 2 days) — DONE
- Extract `src/render/` (scene from `Part3[]` + asset resolver) out of `web/view3d.ts`; `view3d.ts` keeps controls, walk and collision. Viewer bundle imports `render`, not `web/state`.
- Add `src/node/tools.ts`; register tools in the CLI and MCP; move `render` and `export` into it. Snapshot bundle and `node/snapshot.ts`.
- Typed zod arg schemas for new verbs, used as MCP `inputSchema` and emitted by `hs schema`.
- **Accept:** an MCP client can call `render_view {preset:"orbit"}` and `export {id:"plan-svg"}` on `homes/demo-rental` and gets files; the web app and the exported viewer look the same as before; a test fails if `src/core` imports anything but zod or `src/render` imports from `src/web`.

### Phase 1: products, part heights, provenance, assets (about 3 days) — DONE
- Schema additions in section 4; `add_product`, `set_product_image`, `register_asset`; `import_image`, `list_assets`, `get_asset`; upload route and drop zone.
- `model3d` and `fit` honour `z0`/`h`; `covers-window` and `above-ceiling` checks; listing confidence defaults.
- **Accept:** the daybed is one item with two parts and one placement; the 3D view shows a 20.5 in frame with a 37.5 in headboard; `add_product` without a `src` on a dimension is rejected; `validate` lists the derived headboard thickness as a question; all three existing homes still parse; importing the same file twice yields one asset.

### Phase 2: layouts, views, snapshots (about 3 days) — DONE
- `layouts`, `views`; `save_layout`, `use_layout`, `remove_layout`, `compare_layouts`, `add_view`, `resolve_view`; `core/views.ts` presets; `render_view` with `layout` and batch.
- Layout switcher in the web app.
- **Accept:** the three bed options exist as layouts in one `home.json`; `render_view {preset:"doorway:junie", layout:"dino_east"}` returns a PNG with no app chrome and no agent-supplied coordinates; `resolve_view` places every `doorway` camera inside its room polygon for all rooms of the three homes; `compare_layouts` returns a different tightest clearance for each layout.

### Phase 3: comparison sheet (about 2 days) — DONE
- `comparison-sheet` exporter: one column per layout with product card (hero image, title, price, link, dimensions with source badges), room plan crop from `planSvg` (new `highlight` and thumbnail-in-footprint options), one or two renders, verdict rows from `compare_layouts`, "unverified" list, rights footer. HTML, PDF, PNG through the existing `post` step.
- **Accept:** one `export` call reproduces the hand-made `beds.png` comparison from `home.json` alone, with the product photo on it; changing a wall length and re-exporting changes the verdict text; no geometry is typed into the exporter.
- At this point the end-to-end flow works with the current plain 3D look.

### Phase 4: rendering polish (about 4 days) — DONE
- Done: Neutral tone mapping + sRGB, RoomEnvironment ambient, sun with fitted soft shadows (from `home.north`), GTAO + 4x MSAA in snapshots, rounded furniture with no black edge lines, plank floor texture, matte walls, glass, baseboards, floor through doorways, name / W x D x H chips (CSS2D, kept in frame), fit status as chip colour and floor outline instead of recolouring, `iso` clipped to its room, no raking shadows in elevations. Shadow pixel-probe test and 15 s budget test (`tests/render.test.ts`).
- Also done: door and window casings with a window stool; chips in the live view with overlap hiding (`setLabels` to turn them off). Live 3D runs 16 fps on SwiftShader (CPU only), so a real GPU should clear 30.
- Deferred: a dimension line drawn across the tightest clearance (fit reports give the margin, not the two end points yet), merged static geometry (not needed at current frame rates), a frame-rate check on a real integrated GPU.
- Everything in section 8, in this order: colour pipeline and environment, shadows and window lights, AO composer, rounded furniture and trim, floor and wall materials, labels and dimension lines, `iso` / `elevation` / `top` cameras.
- **Accept:** side-by-side before/after renders of the doorway view reviewed by Bryant; live orbit stays at 30 fps or better on an integrated GPU for `demo-rental`; a doorway snapshot under SwiftShader finishes in under 15 s; furniture casts a visible shadow on the floor (pixel probe test).

### Phase 5: product imagery in 3D and on the plan (about 3 days) — DONE
- Done: `core/display.ts` decides billboard / card / proxy with the reason; billboards (alpha-tested, camera-facing, shaped shadow through a custom depth material, faint true-size volume behind); cards for non-straight-on photos and for photos without a cutout; photos on a box face (`Part.face`); `cutout_image` tool (flood fill from the edges in Chromium's canvas, soft edge, trim, dominant colour preferring a coloured area); live view serves photos from `/api/asset/<id>`; snapshots get data URIs. Tests: mode rules, cutout size and colour, billboard measured 80 x 37.5 in within 2 percent in an elevation, plain plan export has no images.
- Not done: crop handle in the web app (the agent sets crops with `set_product_image`), product card in the plan margin with a leader line.
- Texture loading through the asset resolver; `billboard`, `face` and card modes; crop handle; white-background cutout; dominant colour.
- **Accept:** the daybed hero cutout stands in the room at 80 in wide and 37.5 in tall (measured in a `top` and an `elevation` render within 2 percent); a lifestyle photo with the wrong aspect ratio falls back to a card with the stated reason; the billboard casts a shaped shadow; a default `plan-svg` export still contains no product image.

### Phase 6: intake paths and agent guidance (about 3 days) — DONE
- Done: `fetch_product` (local-fixture test: JSON-LD sizes as text, two photos plus a page screenshot as assets; Amazon, amzn.to and a.co refused with the screenshot advice; non-http refused); `ProductSource` with the page reader and a stubbed retailer-API source; hotlinked assets render from their URL; verbs accept image file names for asset ids (pasted chat reply test); product section in the chat prompt; `playbook/PRODUCT.md`.
- Trial: a fresh agent given only the dresser screenshot, CLAUDE.md and the playbook produced the comparison sheet with no hand edits and no failed commands. From its friction log: `place_item {wall:"N"}` (back to the wall, centred in the clear stretch, clearances and fit verdict in the reply), argument schemas for place_item / remove_placement / fit_report / suggest_placement, size diagrams kept out of plan footprints, listing-picture sizes listed as unverified, and playbook guidance on one number per dimension, diagram-only listings, updating vs new layouts and restoring the active layout.
- Not done: "Compare layouts" / "Make sheet" buttons in the Add-with-AI dialog.
- `fetch_product` (JSON-LD, Open Graph, spec text, images, page screenshot) with host warning list and clean failure.
- `ProductSource` interface plus a stubbed retailer-API adapter and `api-hotlink` assets.
- Paste-in mode: drop zone in the dialog, filename aliases, product section in `agentPrompt()`.
- `playbook/PRODUCT.md` (the sequence in section 7, rules for tagging dimensions, when to ask) and a CLAUDE.md pointer.
- **Accept:** `fetch_product` against a local fixture page returns the JSON-LD dimensions as text and three assets with no network; against a blocked host it returns the "send screenshots" message; a pasted chat reply containing `add_product` with filename references applies cleanly; a fresh Claude Code session given only the screenshots and "would this fit in Junie's room" produces the sheet with no hand edits to `home.json`.

### Phase 7: what the earlier phases left open — DONE
- Tightest clearance drawn as a dimension line on the sheet's plans and on the floor of room renders; product cards in the plan margin (`export plan-svg` with `cards`); crop handle on product photos in the web app; "Compare layouts" and "Make sheet" in the Add-with-AI dialog.
- Shape templates: `add_product {shape:{kind}}` makes the boxes from the listed sizes and marks every assumed one `default`.
- `try_items {placement, items}`: several candidate products in one spot, each saved as a layout and compared.
- Still open: a frame-rate check on a real integrated GPU, and Bryant's review of the before/after look.

### Later, not scheduled
Retailer-provided GLB models as an alternative proxy; textures in the GLB / USDZ exports for AR Quick Look; ML background removal plugin.

## 12. What stays portable for the future app

| Layer | Path | May import | Carry over? |
|---|---|---|---|
| Data format + verbs + fit + views + 3D model description | `src/core` | zod | Yes, as is. `hs schema` emits JSON Schema for the home and for every verb's args. |
| Renderer | `src/render` | three, core | Yes. Input is `Part3[]`, a resolved view and an asset resolver `(id) => url`. No DOM ids, no app state. |
| Sheets and drawings | `src/export` | core | Yes. Pure string output. |
| Files, assets, fetch, headless snapshot | `src/node` | node, playwright-core, core | Replace per platform (cloud storage, server-side render). The tool names and arg schemas are the contract. |
| MCP and CLI wrappers | `src/mcp`, `src/cli` | node, core | Thin; regenerate from the registries. |
| This UI | `src/web` | everything | Throwaway. |

Enforced by an import-boundary test. Asset references are ids everywhere, never paths, so a hosted app can swap the resolver. The verb/tool split means a future app can run verbs in the browser or on a server unchanged.

## 13. Testing

- **Core (vitest, extends `tests/core.test.ts`):** back-compat parse of every home in `homes/`; `add_product` provenance rules and bbox warning; part heights in `buildModel3d`; `covers-window` / `above-ceiling`; layouts round trip (`save` -> change -> `use` restores exactly); `resolve_view` geometry (camera inside room, target inside the frustum); `compare_layouts` on a daybed fixture with known clearances.
- **Assets:** hash dedupe, type sniff rejects SVG and mislabelled files, size cap, path traversal in `path` args, alias resolution in `applyBatch`.
- **Fixture:** `homes/fixture-daybed/` with generated placeholder product images (drawn by a script, not retailer photos) so tests and docs carry no third-party images.
- **Snapshots (Playwright + SwiftShader):** smoke (PNG is the requested size and not blank); pixel probes (floor shadow darker than lit floor, product texture colour present where the billboard should be); three golden views compared with a tolerance, goldens regenerated only on purpose.
- **Sheet:** HTML contains each layout name, each verdict from `compare_layouts`, the product URL, source badges and the rights footer; default exports contain no asset.
- **Agent end to end:** a scripted MCP client replays the section 7 sequence against a copy of `demo-rental` and asserts the sheet PDF and three PNGs exist; the same commands as a paste-in batch give an identical `home.json`.
- **Intake:** `fetch_product` against a local HTTP fixture; refuses `file:` and non-http schemes.

## 14. Open questions for Bryant

1. ~~Default look~~ — **Decided (Bryant): true-size volume plus photo cutout.**
2. ~~Sharing~~ — **Decided (Bryant): household only.** Product images may appear in comparison sheets; default exports stay image-free.
3. Target hardware for the live view: is an integrated-GPU laptop the floor, or can AO and soft shadows be assumed?
4. For the future app, is server-side rendering in scope? It decides how much effort goes into `src/node/snapshot.ts` versus the in-browser Snapshot button.
