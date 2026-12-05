import { writeFileSync, mkdirSync } from 'node:fs';
import { buildSample } from '../src/core/sample';
import { applyVerb } from '../src/core/verbs';
let { home } = buildSample();
const r = applyVerb(home, 'solve_assembly', {});
home = r.home;
mkdirSync('homes/sample', { recursive: true });
writeFileSync('homes/sample/home.json', JSON.stringify(home, null, 2) + '\n');
console.log(r.message);
