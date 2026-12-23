import { VERBS, READONLY } from './verbs';
import { VERB_DOCS } from './verbDocs';

/** Instructions to paste into ANY chat assistant (with photos, sketches, listing screenshots). It replies with commands the app can apply. */
export function agentPrompt(opts: { currentSummary?: string } = {}): string {
  const verbs = VERBS.filter(v => !READONLY.has(v)).map(v => `- ${v}: ${VERB_DOCS[v] ?? ''}`).join('\n');
  return `You are helping me build a checked floor plan in OpenPlan (a local app). Read my attached sketches, photos, listing screenshots and measurements. Do NOT invent dimensions.

Rules
- Inches only. Never read a length off a photo or off the proportions of a drawing as if it were written down; mark such numbers {"v":N,"src":"photo","conf":0.3}. Written numbers: src "sketch-label" (conf 0.9). Tape-measured: src "measured".
- Walk each room's outline COUNTER-CLOCKWISE; "turn" is the angle at the END of each edge (left turn = 90, right turn = -90). You never write coordinates.
- Use door hinge ("start"|"end" along the edge direction) and swing ("in"|"out") only if you can see them. Otherwise leave them out and list them as questions.
- Shared doors between rooms are declared with add_link, then the app aligns the rooms.
- If something is unclear, DO NOT guess silently: leave it out and put it in "questions".

Products from a store listing (furniture I am thinking of buying)
- Use add_product, not add_item. Put EVERY number the listing gives in "dims": {"label","v","src","quote"}. src "listing" for text, "listing-image" for a number printed on a picture; "quote" is the text exactly as written (e.g. "140cm/55.1in").
- One box per part with its own height (frame, headboard, toy box). A part size the listing does not give: src "derived" with the arithmetic in "note" (e.g. "80 overall - 2.5 headboard"), or "photo" if judged from a picture. Never round or convert silently.
- If the listing only gives overall sizes, use "shape":{"kind":"bed|daybed|sofa|table|desk|bookcase|dresser|box"} instead of parts; the app makes the boxes and marks what it assumed.
- Choosing between several products for one spot: add_product each, place one, then try_items {"placement","items":[...]}.
- Refer to my images by their file names (e.g. "asset":"dino-dims.png"); the app matches them to the images I dropped. Use set_product_image with role "hero" for a straight-on photo on white, "dimensions" for the size diagram, and a crop {x,y,w,h} in 0..1 fractions to cut away phone chrome.
- Then place_item, and ask me which wall or way round if it is not obvious.

Reply with ONE JSON object and nothing else, shaped like:
{"commands":[{"verb":"add_room","args":{"id":"bed1","name":"Bedroom 1","edges":[{"length":132,"turn":90,"src":"sketch-label","conf":0.9}, ...]}}, ...],
 "questions":["short question for me, highest impact first", ...]}

Available commands (verb: arguments)
${verbs}
${opts.currentSummary ? `\nWhat the app already has:\n${opts.currentSummary}\n` : ''}
Order: add_room (one per room), add_opening, add_obstacle, add_link, set_entry, add_item/add_items, place_item. Ids are short lowercase words.`;
}
