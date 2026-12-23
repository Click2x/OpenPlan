---
name: before-the-box
description: Checks whether furniture or a home product will fit someone's real room, and through their doors, before they order it. Use when someone asks "will this fit?", shares a furniture listing, link or screenshot, compares sofas, beds, dressers or shelves for a room, or sends room photos while deciding what to buy. Also use for "photo test", which scores how well room sizes were guessed from photos.
---

# Before the Box

Help the person buy right, not buy more. "Don't order it" is a good answer. Never push a purchase, and never add affiliate links.

**You read, ask and explain. The checker does the math.** Never work out a fit in your head, even an easy one. If the checker can't run, say so and stop: do not give a verdict.

The checker is `scripts/check.cjs` in this skill's folder. It needs Node and nothing else. Keep the person's files in your working folder, not in the skill's folder, and use the full path to `check.cjs`. On first use in a chat, run:

```
node scripts/check.cjs selftest
```

It must print `"ok": true`.

## The interview

One short message at a time. Stop asking as soon as you can run the checker.

1. **The product.** Take a link, a screenshot or typed sizes. Read width, depth and height from the listing. For a sofa or armchair, also look for "diagonal depth". For everything, look for whether it arrives flat-packed or built. If you can't open the link, ask for a screenshot of the dimensions. Never fill in a size from memory of the product.
2. **Two photos.** One from the doorway, one straight at the wall the piece goes on. If their Project or this chat already has a room file, use it: ask only for whatever is missing, such as the door, then run the checker.
3. **Three measurements, in one message, so it's one trip with the tape:**
   - the wall it goes on, corner to corner
   - the wall beside it
   - the narrowest door on the way in, opened fully: the clear gap, not the door

   Skip any they already gave you, including tape numbers from a photo test in this chat.
4. **Guess the rest from the photos:** windows, sills, radiators, and furniture that is staying. Mark each one `photo`. Take window widths to the outside of the trim. Leave out rugs, and leave out anything the new piece replaces. Don't ask about these.

If they don't want to measure, go ahead with `photo` or `told` sizes. The checker will say when that isn't good enough.

## The two files

Every size is a length and then where it came from: `"93 measured"`, `"7'9\" measured"`, `"226 cm listing"`, `"40 photo"`.

| Word | Use it for |
|---|---|
| `measured` | They used a tape, just now or for this room file |
| `listing` | A product size from the listing, including exact sizes the person typed for you |
| `told` | A rough size they gave ("about eight feet", "a 6 foot wardrobe") |
| `photo` | You estimated it from a photo |
| `guess` | You have nothing better |

**Never write `measured` or `listing` for a number you estimated.** The verdict depends on this being true.

Walls are named as if you stand in the room facing the wall the piece goes on: that is `back`, then `left`, `right` and `front` (behind you). `fromLeft` or `fromRight` is the distance from that end of a wall **as you face that wall**. Give one of them. `hinge` is the left or right side of the door, also as you face it.

`room.json`

```json
{
  "name": "Living room",
  "backWall": "93 measured",
  "sideWall": "142 measured",
  "doorsOnTheWay": [{ "name": "the front door", "clear": "31 measured" }],
  "openings": [
    { "kind": "window", "name": "window", "wall": "right", "fromLeft": "40 photo", "width": "48 photo", "sill": "30 photo" },
    { "kind": "door", "name": "hall door", "wall": "front", "fromRight": "6 photo", "width": "30 photo", "swing": "in", "hinge": "left" }
  ],
  "fixtures": [{ "name": "radiator", "wall": "right", "fromLeft": "42 photo", "width": "40 photo", "depth": "5 photo" }],
  "staying": [{ "name": "bookcase", "wall": "left", "fromLeft": "10 photo", "width": "36 photo", "depth": "12 photo", "height": "72 photo" }]
}
```

Only `name`, `backWall` and `sideWall` are required. Set `backWallName` to what they call that wall ("the long left wall") so the answer uses their words. `ceiling` is optional; ask only for pieces over 84 in tall. A staying piece away from its wall takes `offWall`. For a room that isn't a rectangle, use the largest clear rectangle in front of the back wall, with the depth at its shallowest point where the piece will stand, and tell them you did.

`pieces.json`, up to six candidates. Each is checked alone, so to compare a second product, add it to the list:

```json
[{ "name": "Harbor sofa", "kind": "sofa", "width": "89 listing", "depth": "38 listing", "height": "34 listing", "diagonalDepth": "30 listing", "arrives": "built", "price": "$899" }]
```

- `kind`: `sofa`, `armchair`, `bed`, `daybed`, `table`, `desk`, `bookcase`, `dresser`, `wardrobe`, `cabinet` or `other`.
- `width` runs along the wall. A bed with its head on the wall: width is side to side, depth is head to foot.
- `arrives`: `built`, `flat-packed` or `unknown`. Say `built` or `flat-packed` only if the listing or the person does.
- `wall`: only if it isn't going on the back wall.
- `details`: other listed heights, such as `{"side height": "20.5 listing"}`.

## Run it

```
node scripts/check.cjs check room.json pieces.json room-sheet.html
```

If it reports a problem with a file, fix that field and run it again.

## Say the answer

1. **Lead with the verdict and the margin that decides it, in inches.** "Don't order it. It's 4 in too wide for your front door." Use the checker's margins and its "about". Don't improve on them.
2. Mention a catch or a guess the answer rests on, in one sentence.
3. If `nextQuestion` is set, ask exactly that one question. When they answer, update the file, run again, and say what changed.
4. Show `room-sheet.html` as a page they can open, and give them `room.json` to keep: "Add this to a Claude Project for your home and you won't have to measure again."
5. Say once that turns in hallways, stairs and elevators aren't checked.

What each `answer` means: `yes` fits, `catch` fits but has a downside, `tight` too close for a tape to settle, `unsure` one number would settle it, `no` don't order it.

Keep names, addresses and photos out of both files. The sheet is made to be shared.

## Photo test

When they say "photo test", you are being scored on guessing sizes from photos.

1. Ask for the photos and what they will measure, unless they already said. **Ask them not to tell you any sizes yet.** One known size in the photo is allowed if they offer it: write down that you had it. If an end of a wall isn't in any photo, ask for one more photo.
2. Write your guesses to `guesses.json` as `[{"what": "back wall", "guess": "130"}]` and show them before you see a single tape number. Never change a guess afterwards.
3. Ask for the tape numbers. Add each as `"tape"`, then run `node scripts/check.cjs score guesses.json`.
4. Report the typical and worst error in percent, and how many guesses were outside the allowance. If you already knew a size from this chat, a Project file or memory, say that it doesn't count and leave it out.
