import { z } from 'zod';
import { writeFileSync } from 'node:fs';
import { Home } from '../src/core/schema';
const js = z.toJSONSchema(Home as never, { unrepresentable: 'any' });
writeFileSync('schema/home.schema.json', JSON.stringify(js, null, 2));
console.log('schema/home.schema.json', JSON.stringify(js).length, 'bytes');
