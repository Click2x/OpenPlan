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

Reply with ONE JSON object and nothing else, shaped like:
{"commands":[{"verb":"add_room","args":{"id":"bed1","name":"Bedroom 1","edges":[{"length":132,"turn":90,"src":"sketch-label","conf":0.9}, ...]}}, ...],
 "questions":["short question for me, highest impact first", ...]}

Available commands (verb: arguments)
${verbs}
${opts.currentSummary ? `\nWhat the app already has:\n${opts.currentSummary}\n` : ''}
Order: add_room (one per room), add_opening, add_obstacle, add_link, set_entry, add_item/add_items, place_item. Ids are short lowercase words.`;
}
