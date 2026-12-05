# Home Layout Studio: research report, architecture proposal, roadmap

## 1. Research report (Fable agent, condensed)

Source note: the agent ran 4 web searches. Tool claims marked verified were checked. Pricing and Floorplanner/Planner 5D AI features were not. Spot-check before any pitch.

**Who it serves**
- Renters/buyers (wedge): fit check before move-in, no site access. Adopt if usable in <30 min.
- Movers (best early payer): will-it-fit through doors, per-room placement sheets, fewer day-of disputes.
- Realtors: dimensioned plan from a walkthrough, shareable "your furniture here" view. Need a link that opens with no install.
- Interior planners (last): already own SketchUp/Planner 5D.

**Gap in existing tools**
- RoomPlan, Polycam, Matterport: need a site visit and a scanner; cloud-hosted (Matterport, Polycam); no swing/heater/fit logic. RoomPlan export is one-way (verified).
- Floorplanner, Planner 5D: user draws everything; nothing checks it against measurements; catalog furniture, not your sofa.
- SketchUp: powerful, no domain semantics.
- Sweet Home 3D: open source, offline, has a community MCP server (~42 tools, localhost). No verification layer.
- IFC / OpenUSD / glTF: export targets, too heavy as a working format.
- FloorGen: hosted MCP floor-plan agent. Closest competitor; look at it hands-on.
- Nobody combines: non-scan inputs + explicit verification with provenance + fit semantics + fully local with the user's own agent.

**Hardest problem: sketch to correct geometry**
- Vision is reliable for: handwritten labels (with 1/7, 3/8 misreads), topology, fixture classification, product tables.
- Not reliable for: lengths from pixel proportions, depth from listing photos, left/right and mirroring, compass, hidden facts (wall thickness, sill height, ceiling height).
- Principle: the agent proposes, deterministic code disposes. The LLM emits measurements and topology with a source each. A solver builds the polygon. The LLM never stores coordinates as truth.
- Checks: per-room closure error (block above ~1 in), opposite-side sum checks, area vs listing sqft, one diagonal per room, window/door fit on wall, ground-truth question list generated from schema gaps, multi-room alignment by enumerating 8 orientations (4 rotations x mirror) scored on door constraints, with a human "closet on your left?" confirmation. Photos are evidence only, never dimensions.

**Privacy**
- Folder per home: `home.json` + `sources/`. Plain text, diffable.
- CLI core, thin MCP wrapper, web app on localhost watching the file. Token + origin check if HTTP is added.
- Vendored Three.js, zero runtime network calls.
- Be honest: images go to the user's model provider when their agent reads them. Local-first means we run no server and hold no data.
- Exports are self-contained HTML/PDF/glTF with EXIF, address, photos, comments and inventory stripped by default.

**Risks:** one confidently wrong plan kills trust; agent+install narrows the market; realtors want hosted links; scanners improve; liability on will-it-fit (always show margin and unverified items); model capability variance.

## 2. Proposed architecture

```
home-studio/
  packages/
    core/        TS. Schema, solver, validator, fit engine. No DOM, no I/O.
    cli/         `hs validate | solve | fit | render | question | export`
    mcp/         stdio MCP server, wraps core verbs 1:1
    web/         localhost app: 2D plan, fitter, whiteboard, 3D walkthrough
  homes/<name>/
    home.json    source of truth
    sources/     original sketches/photos (never exported by default)
    snapshots/   renders the agent can look at
  playbook/      intake skill for the user's Claude (process, question order)
```

**One-way data flow:** `home.json` -> core (derive geometry, validate) -> views. Views never hold state. User edits (drag, rotate, annotate) become verbs sent to core, which patch `home.json` and re-validate. The web app watches the file, so agent edits and user edits show up in the same view.

**home.json (claims-based)**
- `units: "in"`, versioned schema, stable IDs everywhere.
- `rooms[]`: edges as measurements `{id, length, source, confidence}` plus turn angles. Derived polygon is computed, not stored. Cutouts (closets, alcoves) are child polygons attached to a parent edge.
- `openings[]`: door/window on an edge by `{offset, width, sillHeight?, hinge, swing:{closed, open, radius}}`, each field with provenance.
- `obstacles[]`: heaters, outlets, radiators with extents.
- `walls`: thickness per wall, default flagged as default.
- `assembly`: per-room placement `{rotation, mirror}` plus the door constraints that justify it, plus `confirmed: bool`.
- `items[]`: furniture with composite parts, footprint variants (bed with slide out), height, provenance.
- `placements[]`: item id, room id, position, rotation, flip.
- `annotations[]`: whiteboard strokes and comments, anchored to target IDs, status open/done.
- `unknowns[]`: auto-generated question list, ranked by impact on fit.

**Agent verbs (CLI = MCP):** `add_room`, `set_edge`, `flip_room`, `move_feature`, `add_opening`, `place_item`, `solve_assembly`, `validate`, `fit_report`, `render(view)`, `next_questions`, `list_annotations`, `resolve_annotation`. Every verb returns a report: closure error, violated constraints, new open questions. Raw JSON edits stay allowed but are always re-validated. "The bump is on the other side" is one verb call.

**Checks in core:** closure, opposite-side sums, area vs stated, door-on-wall fit, overlap, swing blocked (amber), heater/outlet hit, out of room (red), walkway width, door-passage for each item (conservative 2D first), 0.5 in snap grid, margin on every verdict that inherits unverified-edge uncertainty.

**Views:** 2D plan with dashed unverified edges and verification badges; the fitter and whiteboard from the prototype; Three.js extrusion (walls with openings, windows at sill height, furniture extruded from footprint x height); first-person walkthrough (pointer-lock, collision against walls). Headless render-to-PNG via the preinstalled Chromium so the agent can see its own work.

**Stack:** TypeScript, Vite, Three.js (vendored), Zod for schema, Vitest. Node for CLI/MCP. No framework in the web app beyond plain TS to keep it light.

**Security:** bind 127.0.0.1, per-session token, origin check. No CDN, fonts or telemetry.

## 3. Minimal working version (what I'd build after approval)
1. Schema + validator + solver in core, with tests using your two-bedroom data as the fixture.
2. `home.json` for a sample two-room layout including an L-shaped room, door swings, a heater.
3. 2D plan + drag fitter with amber/red feedback, rotate/flip, L desk composite.
4. Whiteboard: drag, circle, comment, saved into `annotations[]`.
5. 3D extrusion + walkthrough.
6. CLI, then MCP wrapper.
Out for now: photo-derived dimensions, stairs/multi-storey, catalogs, auto-layout, IFC/USD, accounts.

Sketch/photo import in the MVP means the agent reads the image and calls verbs. There is no ML pipeline in the app. The playbook tells it which ground-truth questions to ask first.

## 4. Roadmap
**Phase 1, renter loop (MVP above).**
**Phase 2, mover mode:** inventory import (items file, CSV, listing screenshots via the agent); path check door -> hall -> room, including turning clearance; per-room placement sheet (PDF) with item labels; "what goes where" list; conservative verdicts with margins.
**Phase 3, realtor mode:** walkthrough intake by notes + laser measure values; sanitised single-file HTML viewer with 3D walkthrough and optional furniture overlay; "bring your own furniture file" so a prospect's agent can test-fit; export checklist (what's included/stripped).
**Phase 4, importers/exporters:** RoomPlan USDZ and Polycam as high-confidence sources into the same claims model; glTF and IFC export.
**Phase 5, open the schema** so other agents and tools can read/write it.

## 5. Decisions I need from you
1. Approve `home.json` as claims-based (measurements with provenance, derived geometry) vs plain coordinates. I recommend claims-based; it's what makes corrections cheap and checks possible.
2. Approve TypeScript for core/CLI/MCP/web.
3. Whiteboard ships in MVP (I recommend yes).
4. Any piece of your hand prototype I should port directly? If the files exist, point me at them. Otherwise I'll rebuild from your description.
