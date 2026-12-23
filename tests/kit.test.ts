// "Before the Box" kit: the verdict must follow from margins and the doubt in the numbers, never from optimism.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildHome, computeFit, footprint } from '../src/core';
import { wallPlacement } from '../src/core/placeWall';
import { check, checkPiece, EDGE, roomHome } from '../src/kit/check';
import { doubt, parseSize, Pieces, read, RoomFile } from '../src/kit/model';
import { score } from '../src/kit/score';
import { sheet } from '../src/kit/sheet';

/** KIT_ROOMS=4 npx vitest run tests/kit.test.ts checks four times as many random rooms. */
const SCALE = Number(process.env.KIT_ROOMS ?? 1);
const room = (o: object = {}) => read(RoomFile, { name: 'R', backWall: '93 measured', sideWall: '142 measured', doorsOnTheWay: [{ name: 'the front door', clear: '31 measured' }], ...o }, 'room');
const piece = (o: object = {}) => read(Pieces, [{ name: 'P', kind: 'other', width: '60 listing', depth: '20 listing', height: '30 listing', arrives: 'built', ...o }], 'pieces')[0];
const by = (v: ReturnType<typeof checkPiece>, id: string) => v.checks.find(c => c.id === id)!;

describe('kit sizes', () => {
  it('reads a length and where it came from', () => {
    expect(parseSize(`7'9" measured`)).toEqual({ v: 93, how: 'measured' });
    expect(parseSize('226 cm listing').v).toBeCloseTo(88.98, 1);
    expect(parseSize('93 in photo')).toEqual({ v: 93, how: 'photo' });
  });
  it('refuses a number with no source, feet given as inches, and unknown fields', () => {
    expect(() => parseSize('93')).toThrow(/where it came from/);
    expect(() => room({ backWall: '9 measured' })).toThrow(/feet against inches/);
    expect(() => room({ bakWall: '93 measured' })).toThrow(/bakWall/);
    expect(() => room({ openings: [{ kind: 'window', wall: 'left', width: '30 photo' }] })).toThrow(/fromLeft or fromRight/);
    expect(() => checkPiece(room({ staying: [{ name: 'Bed', wall: 'left', fromLeft: '100 photo', width: '75 photo', depth: '39 photo', height: '24 photo' }] }), piece())).toThrow(/runs past the end of the left wall/);
  });
});

describe('kit verdicts', () => {
  it('measured numbers: yes with room, no without, too tight inside tape error', () => {
    expect(checkPiece(room(), piece({ width: '89 listing' })).answer).toBe('yes');
    expect(by(checkPiece(room(), piece({ width: '96 listing' })), 'wall')).toMatchObject({ answer: 'no', margin: -3 });
    const t = by(checkPiece(room(), piece({ width: '92.5 listing' })), 'wall');
    expect(t.answer).toBe('tight'); expect(t.ask).toBeUndefined();
  });
  it('a margin smaller than a photo guess could be off is never a yes or a no', () => {
    for (const width of ['85 listing', '89 listing', '96 listing', '101 listing']) {
      const v = checkPiece(room({ backWall: '93 photo' }), piece({ width }));
      expect(v.answer, width).toBe('unsure'); expect(by(v, 'wall').ask).toMatch(/measure the back wall/);
    }
    const ok = checkPiece(room({ backWall: '93 photo' }), piece({ width: '60 listing' }));
    expect(ok.answer).toBe('yes'); expect(ok.headline).toMatch(/Some sizes are estimates/);
  });
  it('doors: solid boxes, angled sofas, flat packs and unknown arrivals', () => {
    const big = { depth: '36 listing', height: '40 listing' };
    expect(by(checkPiece(room(), piece(big)), 'door')).toMatchObject({ answer: 'no', margin: -5 });
    expect(by(checkPiece(room(), piece({ ...big, arrives: 'flat-packed' })), 'door').answer).toBe('yes');
    expect(by(checkPiece(room(), piece({ ...big, arrives: 'unknown' })), 'door').ask).toMatch(/flat-packed or already built/);
    expect(by(checkPiece(room(), piece({ ...big, kind: 'sofa', width: '84 listing' })), 'door').ask).toMatch(/diagonal depth/);
    expect(by(checkPiece(room(), piece({ ...big, kind: 'sofa', width: '84 listing', diagonalDepth: '28 listing' })), 'door')).toMatchObject({ answer: 'catch', text: expect.stringMatching(/only if you angle it/) });
    expect(by(checkPiece(room(), piece({ ...big, kind: 'sofa', diagonalDepth: '30 told' })), 'door').ask).toMatch(/check the listing for the diagonal depth of P/);
    expect(by(checkPiece(room(), piece({ arrives: 'unknown' })), 'door').text).toMatch(/even if it arrives built/);
    expect(by(checkPiece(room(), piece({ ...big, kind: 'sofa', width: '84 listing', diagonalDepth: '35 listing' })), 'door').answer).toBe('no');
    expect(by(checkPiece(room({ doorsOnTheWay: [] }), piece()), 'door').ask).toMatch(/narrowest door/);
  });
  it('the narrowest door on the way decides', () => {
    const r = room({ doorsOnTheWay: [{ name: 'the front door', clear: '34 measured' }, { name: 'the hall door', clear: '27 measured' }] });
    expect(by(checkPiece(r, piece({ depth: '30 listing', height: '40 listing' })), 'door')).toMatchObject({ answer: 'no', margin: -3 });
  });
  it('an armchair deeper than it is wide keeps its own width', () => {
    expect(by(checkPiece(room(), piece({ kind: 'armchair', width: '30 listing', depth: '36 listing', height: '36 listing' })), 'wall').margin).toBe(63);
  });
  it('left and right are as you face the wall', () => {
    const h = roomHome(room({ openings: [{ kind: 'door', name: 'd', wall: 'back', fromLeft: '5 measured', width: '30 measured' }], staying: [{ name: 'Shelf', wall: 'left', fromRight: '10 measured', width: '40 measured', depth: '12 measured', height: '60 measured' }] }));
    const hg = buildHome(h), d = hg.openings[0]; // back wall is y = 142; its left end is x = 0
    expect(Math.min(d.a.x, d.b.x)).toBeCloseTo(5, 5); expect(Math.max(d.a.x, d.b.x)).toBeCloseTo(35, 5);
    const f = footprint(h.items[0], h.placements[0]).flat(); expect(Math.min(...f.map(q => q.x))).toBeCloseTo(0, 5); expect(Math.max(...f.map(q => q.y))).toBeCloseTo(132, 5); // facing the left wall, its right end is the back corner
    expect(wallPlacement(h, { item: 's0', room: 'room', wall: EDGE.left, ignore: 's0' }, hg).edge).toBe('e4');
    const v = checkPiece(room({ staying: [{ name: 'Shelf', wall: 'left', fromRight: '40 measured', width: '40 measured', depth: '50 measured', height: '60 measured' }] }), piece({ width: '90 listing' }));
    expect(by(v, 'depth')).toMatchObject({ margin: 20, answer: 'catch', doubt: 1 }); // 40 in from the corner - 20 deep
  });
  it('flags a window it covers and asks one question at a time', () => {
    const r = room({ openings: [{ kind: 'window', name: 'window', wall: 'back', fromLeft: '20 photo', width: '40 photo', sill: '24 photo' }] });
    expect(by(checkPiece(r, piece()), 'heads-up').text).toMatch(/above the sill/);
    const rep = check(room({ backWall: '93 photo' }), [piece({ width: '90 listing' }), piece({ name: 'Q', width: '91 listing' })]);
    expect(rep.nextQuestion).toBe('Can you measure the back wall? I have 93 in, from a photo.');
  });
  it.each([7, 8, 9])('agrees with the engine on random rooms: free wall length, overlaps and doors (seed %i)', { timeout: 30000 }, s0 => {
    let seed = s0; const rnd = (a: number, b: number) => { seed = (seed * 16807) % 2147483647; return Math.round((a + (seed / 2147483647) * (b - a)) * 2) / 2; };
    let placed = 0, refused = 0;
    for (let k = 0; k < 14 * SCALE; k++) {
      const L = rnd(90, 200), D = rnd(100, 200), sw = rnd(20, 60), clear = rnd(24, 36);
      const r = room({ backWall: `${L} measured`, sideWall: `${D} measured`, doorsOnTheWay: [{ name: 'front', clear: `${clear} measured`, height: '80 measured' }],
        openings: [{ kind: 'door', name: 'hall', wall: 'back', fromLeft: `${rnd(0, L - 30)} measured`, width: '30 measured' }],
        staying: [{ name: 'Shelf', wall: k % 2 ? 'left' : 'right', fromLeft: `${rnd(0, D - sw)} measured`, width: `${sw} measured`, depth: `${rnd(10, 20)} measured`, height: '60 measured' }] });
      const p = piece({ width: `${rnd(20, 110)} listing`, depth: `${rnd(12, 40)} listing`, height: `${rnd(20, 60)} listing` }), v = checkPiece(r, p), w = by(v, 'wall');
      let ok = true; try { wallPlacement(v.home, { item: 'new', room: 'room', wall: 'e3', ignore: 'new' }); } catch { ok = false; }
      expect(w.margin! >= -0.01, `room ${k}`).toBe(ok); ok ? placed++ : refused++;
      if (ok && by(v, 'depth').margin! >= 0) expect(computeFit(v.home, undefined, { quick: true }).issues.filter(i => ['overlap', 'out-of-room'].includes(i.code) && i.subjects.includes('new')), `room ${k}`).toEqual([]);
      const s = [p.width.v, p.depth.v, p.height.v].sort((a, b) => a - b);
      expect(by(v, 'door').margin).toBeCloseTo(Math.max(Math.min(clear - s[0], 80 - s[1]), Math.min(clear - s[1], 80 - s[0])), 5);
    }
    expect(placed).toBeGreaterThan(0); expect(refused).toBeGreaterThan(0);
  });
});

describe('kit sheet, photo test and skill file', () => {
  it('is one safe page: text escaped, nothing loaded, guesses dashed', () => {
    const r = room({ name: '<img src=x onerror=1>', sideWall: '142 photo' }), ps = [piece({ name: '<script>x</script>' })], html = sheet(r, ps, check(r, ps));
    expect(html).not.toMatch(/<script|<img|https?:\/\/(?!www\.w3\.org)/); expect(html).toContain('stroke-dasharray="5 6"'); expect(html).toContain('about 142 in');
  });
  it('scores photo guesses against the tape', () => {
    const s = score([{ what: 'a', guess: 110, tape: 100 }, { what: 'b', guess: '95', tape: '100' }, { what: 'c', guess: 130, tape: 100 }]);
    expect(s).toMatchObject({ typicalOffPercent: 10, worstOffPercent: 30, outsideAllowance: 1 }); expect(doubt({ v: 20, how: 'photo' })).toBe(3);
  });
  it('the skill file meets the upload limits and its examples are valid', () => {
    const md = readFileSync('kit/before-the-box/SKILL.md', 'utf8'), fm = /^---\nname: (.+)\ndescription: (.+)\n---/.exec(md)!;
    expect(fm[1]).toBe('before-the-box'); expect(fm[2].length).toBeLessThanOrEqual(1024); expect(md.split('\n').length).toBeLessThan(500);
    const [r, p] = [...md.matchAll(/```json\n([\s\S]*?)```/g)].map(m => JSON.parse(m[1]));
    expect(check(read(RoomFile, r, 'room'), read(Pieces, p, 'pieces')).verdicts).toHaveLength(1);
  });
});
