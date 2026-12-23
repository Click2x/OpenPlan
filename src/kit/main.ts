// Command line for the kit. Bundled into one file (scripts/check.cjs) that needs nothing installed.
import { readFileSync, writeFileSync } from 'node:fs';
import { check } from './check';
import { Pieces, read, RoomFile } from './model';
import { score, Scores } from './score';
import { sheet } from './sheet';

export const SAMPLE = {
  room: { name: 'Sample living room', backWall: '93 measured', sideWall: '142 measured', doorsOnTheWay: [{ name: 'the front door', clear: '31 measured' }], openings: [{ kind: 'window', wall: 'right', fromLeft: '40 photo', width: '48 photo', sill: '30 photo' }] },
  pieces: [
    { name: 'Sofa A', kind: 'sofa', width: '84 listing', depth: '36 listing', height: '33 listing', diagonalDepth: '28 listing' },
    { name: 'Sofa B', kind: 'sofa', width: '89 listing', depth: '41 listing', height: '40 listing', diagonalDepth: '35 listing' },
    { name: 'Sofa C', kind: 'sofa', width: '96 listing', depth: '36 listing', height: '33 listing', diagonalDepth: '28 listing' },
  ],
};
const HELP = `node check.cjs <command>
  selftest                              check that the kit runs here
  check room.json pieces.json [out.html] verdicts as JSON; writes the room sheet if out.html is given
  score guesses.json                    compare photo guesses with the tape: [{"what","guess","tape"}]`;
const json = (f: string) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch (e) { throw new Error(`cannot read ${f}: ${(e as Error).message}`); } };
const show = (x: unknown) => console.log(JSON.stringify(x, null, 2));
const run = (room: unknown, pieces: unknown, out?: string) => {
  const r = read(RoomFile, room, 'The room file'), ps = read(Pieces, Array.isArray(pieces) ? pieces : [pieces], 'The pieces file'), rep = check(r, ps);
  if (out) writeFileSync(out, sheet(r, ps, rep));
  return rep;
};
function main([cmd, ...a]: string[]) {
  if (cmd === 'selftest') {
    const got = run(SAMPLE.room, SAMPLE.pieces, a[0]).verdicts.map(v => v.answer).join(' '), ok = got === 'catch no no';
    show({ ok, node: process.version, got, expected: 'catch no no' }); if (!ok) process.exit(1); return;
  }
  if (cmd === 'check' && a.length >= 2) {
    const rep = run(json(a[0]), json(a[1]), a[2]);
    return show({ verdicts: rep.verdicts.map(({ home: _h, placement: _p, checks, ...v }) => ({ ...v, checks: checks.map(({ askDoubt: _a, ask: _q, ...c }) => ({ ...c, ...(c.margin !== undefined && { margin: Math.round(c.margin * 10) / 10 }), ...(c.doubt !== undefined && { doubt: Math.round(c.doubt * 10) / 10 }) })) })), nextQuestion: rep.nextQuestion ?? null, notChecked: rep.notChecked, ...(a[2] && { sheet: a[2] }) });
  }
  if (cmd === 'score' && a[0]) return show(score(read(Scores, json(a[0]), 'The guesses file')));
  console.log(HELP); if (cmd && cmd !== 'help') process.exit(2);
}
try { main(process.argv.slice(2)); } catch (e) { console.error((e as Error).message); process.exit(1); }
