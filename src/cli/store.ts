// File I/O for a home folder: home.json + sources/ + .history/ (every write is undoable).
import { readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync, existsSync, copyFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseHome, applyVerb, type Home, type VerbResult } from '../core';

export const resolveDir = (dir?: string) => resolve(dir ?? process.env.HS_HOME ?? 'homes/sample');
export const homePath = (dir: string) => join(dir, 'home.json');
export function loadHome(dir: string): Home { return parseHome(JSON.parse(readFileSync(homePath(dir), 'utf8'))); }
export function saveHome(dir: string, home: Home) {
  mkdirSync(join(dir, '.history'), { recursive: true });
  if (existsSync(homePath(dir))) {
    copyFileSync(homePath(dir), join(dir, '.history', `${Date.now()}.json`));
    const old = readdirSync(join(dir, '.history')).sort();
    for (const f of old.slice(0, Math.max(0, old.length - 50))) unlinkSync(join(dir, '.history', f));
  }
  const tmp = homePath(dir) + '.tmp';
  writeFileSync(tmp, JSON.stringify(home, null, 2) + '\n');
  renameSync(tmp, homePath(dir));
}
export function undo(dir: string): boolean {
  const h = join(dir, '.history');
  if (!existsSync(h)) return false;
  const last = readdirSync(h).sort().pop();
  if (!last) return false;
  renameSync(join(h, last), homePath(dir));
  return true;
}
/** Apply a verb to the home on disk. Read-only verbs do not write. */
export function runVerb(dir: string, verb: string, args: Record<string, unknown> = {}): VerbResult {
  const res = applyVerb(loadHome(dir), verb, args);
  if (res.ok && res.home !== undefined && JSON.stringify(res.home) !== JSON.stringify(loadHome(dir))) saveHome(dir, res.home);
  return res;
}
