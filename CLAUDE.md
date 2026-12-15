# OpenPlan: instructions for Claude Code

This project turns sketches, photos and measurements into a checked floor plan. `home.json` is the single source of truth.

- The app is running at http://127.0.0.1:5173 and watches the home folder in `HS_HOME` (see `.mcp.json`). Anything you change appears in the browser live.
- Do the intake by following `playbook/INTAKE.md`.
- Change the home ONLY through the `openplan` MCP tools (or `npx tsx src/cli/hs.ts <verb> '<json>'`). Never edit `home.json` by hand and never write coordinates: you give lengths and turns, the code computes geometry.
- Inches only. Mark every number with its source: `measured`, `sketch-label`, or `photo` (low confidence). Never read a length off a photo as if it were written.
- Agent proposes, code disposes: after every change read the returned report (problems, questions) and fix or ask.
- Ask the user the orientation question (which side is the exterior door, which way a bump-out faces) instead of guessing. One question at a time.
- `hs show` summarises the home; `hs undo` reverts the last change.
- To look at your work, call `render_view` (`{"preset":"orbit"}`, `"top"`, `"plan"`, or `"eye"` with x, y, yaw) and read the images it returns. `export` makes sheets, drawings and models (`{"id":"list"}` lists them).
- Products from a store listing: have the user save the photos and a screenshot of the dimensions (Amazon blocks automated access), then `import_image` each file (or let them drop images on the app, then `list_assets`). Call `add_product` with every listed number in `dims` (src `listing`, or `listing-image` if read off a picture, with the quote as written) and one box per part (frame, headboard…) with its own height. A part size the listing does not give is `derived` (show the arithmetic in `note`) or `photo`. Then `place_item`, read the fit report (it flags a headboard above a window sill), and `render_view` to look.
