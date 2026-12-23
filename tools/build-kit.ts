// npm run build:kit -> dist/kit/before-the-box.zip, ready for "Upload skill" in Claude.
import { readFileSync, writeFileSync } from 'node:fs';
import { build } from 'vite';
import { zipStored } from '../src/export/zip';
await build({ configFile: 'vite.kit.config.ts', logLevel: 'warn' });
const skill = readFileSync('kit/before-the-box/SKILL.md'), js = readFileSync('dist/kit/before-the-box/scripts/check.cjs');
writeFileSync('dist/kit/before-the-box/SKILL.md', skill);
const zip = zipStored([{ name: 'before-the-box/SKILL.md', data: skill }, { name: 'before-the-box/scripts/check.cjs', data: js }], 1);
writeFileSync('dist/kit/before-the-box.zip', zip);
console.log(`dist/kit/before-the-box.zip ${(zip.length / 1024).toFixed(0)} KB`);
