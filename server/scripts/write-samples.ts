// Writes the sample files in samples/ from the built-in demo: npm run samples. A test checks that they match.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sampleFiles } from '../src/services/samples.ts';

for (const [name, content] of Object.entries(sampleFiles())) {
  const target = fileURLToPath(new URL(`../../samples/${name}`, import.meta.url));
  writeFileSync(target, content);
  console.log(`wrote samples/${name}`);
}
