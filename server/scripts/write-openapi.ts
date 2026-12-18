// Writes api/openapi.json from server/src/openapi.ts: npm run openapi. CI lints the file with vacuum, and a test
// checks that it matches what the server serves.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { APP_VERSION } from '../src/config.ts';
import { openApiDocument } from '../src/openapi.ts';

const target = fileURLToPath(new URL('../../api/openapi.json', import.meta.url));
writeFileSync(target, `${JSON.stringify(openApiDocument(APP_VERSION), null, 2)}\n`);
console.log(`wrote ${target}`);
