# Intake playbook for your agent

You turn sketches, photos and measurements into `home.json` by calling verbs (MCP tools or `hs <verb>`). You never write coordinates. You report measurements and topology, each with a source, and the engine builds and checks the geometry.

## Order of work
1. **One room at a time.** Read the sketch. Walk the outline **counter-clockwise** starting at any wall; left turn = +90, right turn = -90.
   `add_room {id,name,edges:[{length,turn,src,conf}]}` (or `rect` / `lshape` for simple shapes).
   - `src`: `sketch-label` (written number), `listing`, `photo` (estimated, conf <= 0.5), `measured`, `user`.
   - Never read a length off a photo or sketch proportion as if it were written down. Mark it `photo`.
2. **Cross-check before moving on.** Run `validate`. If a room reports a closure error, it names the likeliest edge and the change that would close it. That is usually a misread digit (1/7, 3/8, feet vs inches). Re-read that label, then `set_edge` with `src: "sketch-label"`. Do not nudge a number just to make it close.
3. **Openings.** `add_opening` for each door/window: edge, offset from the edge start, width. For doors always get `hinge` (`start|end` along the edge direction) and `swing` (`in|out`). Windows: `sill`, `height`, `faces`.
4. **Obstacles.** Baseboard heaters, outlets, vents, columns: `add_obstacle`.
5. **Ask for what the sketch cannot give.** Run `questions` and ask the user, highest impact first, one or two at a time: hinge side and swing, sill heights, wall thickness, ceiling height, which way is north, which door is the front door. Apply answers with `update_opening` / `patch` / `set_entry`.
6. **Assemble.** Declare each shared door with `add_link`, then `solve_assembly`. It lines rooms up from the doors and returns a left/right question like "walk from the living room into bedroom 2: is the window on your right?". **Ask the user that question verbatim.** If they say no, `flip_room` that room and solve again. Only then `confirm_assembly`.
7. **Furniture, one piece at a time.** `add_item` with real dimensions and `source`. If a footprint is ambiguous (loft bed slide, recliner), add a `variants` entry and say so. `place_item`, then `fit_report`.
8. **Look at your work.** `hs render plan` / `hs render 3d` gives you a PNG. Compare it with the sketch.
9. **Whiteboard.** `list_annotations` returns the user's circles and notes with the ids they point at. Act on each, then `resolve_annotation` with a short reply.

## Corrections are small edits
- "The bump is on the other side" -> `flip_room`, then `solve_assembly`.
- "That wall is 121.5" -> `set_edge` with `src: "measured"`.
- "The door opens the other way" -> `update_opening {swing}`.
Re-run `validate` and `fit_report` after every change and report only what changed.

## Honest verdicts
Quote margins ("fits with 0.25 in to spare") and say what is unverified. Fit checks use rectangles and a conservative door test that ignores tilting and corner turns. Say so when it matters.
