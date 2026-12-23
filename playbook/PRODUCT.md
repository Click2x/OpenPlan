# Product playbook: "would this fit?"

For an AI agent driving OpenPlan over MCP (or the `hs` CLI). The user names a product (a link, screenshots, or both) and a room. The answer is a checked fit, renders, and a one-page comparison sheet. Every number keeps its source, and every image stays on the user's computer.

## 1. Get the listing in

- **Screenshots or saved photos (default, and the only way for Amazon):** `import_image {path}` for each file, or have the user drop them on the app and call `list_assets`. Ask for a screenshot of the size diagram and a straight-on photo on a white background.
- **A store page the user asked about:** `fetch_product {url}` reads it once. It returns the sizes as published, product images as assets, and a page screenshot. If it refuses the store (Amazon and others forbid automated access), ask for screenshots. Do not retry with `userConfirmed` unless the user tells you to.
- Look at each image with `get_asset` before you use a number from it.

## 2. Record the product

`add_product`:
- `dims`: every number the listing gives, each with `src` (`listing` for text, `listing-image` for a number printed on a picture) and `quote` exactly as written ("140cm/55.1in"). Include the parts' sizes too (headboard height, toy box), not just the overall size.
- `parts`: one box per part with its own height. A part size the listing does not give:
  - `derived`, with the arithmetic in `note` ("80 overall - 2.5 headboard"), or
  - `photo`, judged from a picture. Say so to the user and offer to replace it with a measurement.
- Only overall sizes on the listing? Give `shape: {kind}` (`bed`, `daybed`, `sofa`, `table`, `desk`, `bookcase`, `dresser`, `box`) instead of `parts`. The boxes come from `dims` (label a side, seat, arm or headboard height and it is used); anything assumed is marked `default` and comes back to confirm. When a picture shows the real part sizes, write `parts` yourself: it is more accurate.
- Never convert or round silently. If cm and inches disagree, use the inches and mention it.
- One number per entry: "27.2" x 13.8" x 7.1"" (a drawer) becomes three entries (drawer width / depth / height), each with the same quote. A callout you cannot interpret (a lone "1.4"" by a drawer edge) goes in with a label saying what you think it is and "?" in the label, or is left out and asked about.
- No retailer or title on the screenshot: leave them out and ask, rather than guessing.
- Read the report. Estimated parts come back as questions: ask them one at a time.

`set_product_image {item, asset, role, crop}`: `hero` for the straight-on photo, `dimensions` for the diagram. Use a crop (0..1 fractions) to cut away phone chrome.

Only a size diagram, no clean photo? Attach it with role `dimensions`, skip the cutout, and the piece shows as plain boxes (the diagram still appears on the sheet's product card). Ask for a straight-on photo on white if a billboard would help.

`cutout_image {asset, item}` on the hero photo. On a white background, the product then stands in the 3D room at its listed size (a "billboard"). If the result says "card", the photo is not straight-on: say why, and ask for a better photo only if it matters.

## 3. Try it in the room

1. `save_layout` the current arrangement first, so it can be compared and restored.
2. `place_item {item, room, wall:"N"}` puts the back against that wall (an edge id like `e5` works too), centred in the widest clear stretch, clear of other pieces, fixtures and doorways; `at:"center"` centres it on the whole wall, a number places it that many inches along; `gap` leaves room for a heater. The reply gives the clearances and the fit verdict. "Centred" from the user usually means in the free stretch: say which you used. Ask which wall when it is not obvious. Never invent coordinates.
3. Read the fit report:
   - **Red (problem):** overlaps, heater hits, outside the room.
   - **Amber (warning):** covers a window (part taller than the sill), blocks a door swing, a walkway under 24 in, won't fit through a door.
   - **Info:** gaps and pieces standing off a wall. They are notes, not verdicts.
4. `save_layout` each option under a plain name ("Daybed + organizer under window"). Adding a piece to an existing option the user named: update that layout (same id). A genuinely different arrangement: a new id.
5. "Which of these three?" `add_product` each, place one, then `try_items {placement, items:[...]}`. Each candidate goes in the same spot (back edge kept where it was), is saved as layout `<placement>-<item>`, and the comparison comes back in the reply. Pass those layout ids to `comparison-sheet`. The arrangement being edited is not changed.
6. When done, `use_layout` back to the arrangement that was active when you started (`show` tells you), so the user's live view is where they left it.

## 4. Show it

- `compare_layouts {room}`: tightest clearance, walkways, warnings, and the unverified numbers behind each verdict.
- `render_view` with presets only:
  - `doorway:<room>` (what you see walking in)
  - `iso:<room>`
  - `elevation:<room>/<edge>` (heights against window sills)
  - `top:<room>`

  Add `layout` to render a saved option. Read the notes: they say how each photo was shown.
- `export {id:"comparison-sheet", layouts:[...], room, post:"pdf"}`: one page with every option side by side, photos included. It is for the household only; product images belong to their retailers.

## 5. Answer

Lead with the verdict and the margins in inches ("fits, but the top covers the bottom 6.5 in of the window; 20.6 in walkway, want 24"). Then list what is unverified (estimated parts, assumed sills, unmeasured walls) and ask the single most useful question.

## Rules

- Change the home only through verbs and tools. Never edit `home.json` by hand.
- Inches only, and every number has a source.
- Photos and screenshots never go in a public repository. `homes/*/assets/` is ignored by git for that reason.
- One product page per request. No crawling and no catalogue building.
