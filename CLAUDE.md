# OpenPlan: instructions for Claude Code

This project turns sketches, photos and measurements into a checked floor plan. `home.json` is the single source of truth.

- The app is running at http://127.0.0.1:5173 and watches the home folder in `HS_HOME` (see `.mcp.json`). Anything you change appears in the browser live.
- Do the intake by following `playbook/INTAKE.md`.
- Change the home ONLY through the `openplan` MCP tools (or `npx tsx src/cli/hs.ts <verb> '<json>'`). Never edit `home.json` by hand and never write coordinates: you give lengths and turns, the code computes geometry.
- Inches only. Mark every number with its source: `measured`, `sketch-label`, or `photo` (low confidence). Never read a length off a photo as if it were written.
- Agent proposes, code disposes: after every change read the returned report (problems, questions) and fix or ask.
- Ask the user the orientation question (which side is the exterior door, which way a bump-out faces) instead of guessing. One question at a time.
- `hs show` summarises the home; `hs undo` reverts the last change.
- To look at your work, call `render_view` with a preset and read the images it returns: `doorway:<room>` (standing in the door), `corner:<room>`, `top:<room>`, `iso:<room>`, `elevation:<room>/<edge>` (one wall straight on: shows heights against sills), `orbit`, `top`, `plan`. Add `target` (a placement id) to aim at a piece and `layout` to show a saved arrangement. Never invent camera coordinates. `export` makes sheets, drawings and models (`{"id":"list"}` lists them).
- Products from a store listing: have the user save the photos and a screenshot of the dimensions (Amazon blocks automated access), then `import_image` each file (or let them drop images on the app, then `list_assets`). Call `add_product` with every listed number in `dims` (src `listing`, or `listing-image` if read off a picture, with the quote as written) and one box per part (frame, headboard…) with its own height. A part size the listing does not give is `derived` (show the arithmetic in `note`) or `photo`. Then `place_item`, read the fit report (it flags a headboard above a window sill), and `render_view` to look.
- Comparing options: `save_layout` each arrangement (loft vs daybed…), switch with `use_layout`, then `compare_layouts {room}` for the tightest clearance, warnings and the unverified numbers behind each verdict. Render each with `render_view {preset:"doorway:<room>", layout:<id>}`. For one page with everything, `export {id:"comparison-sheet", post:"pdf"}` (optional `layouts`, `room`, `renders`); set a `crop` on listing screenshots with `set_product_image` so the card shows the product, not the phone.
