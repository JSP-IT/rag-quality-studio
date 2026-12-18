import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fixtureDocument } from '../src/domain/validation.ts';
import { sampleFiles } from '../src/services/samples.ts';
import { call, makeApp } from './helpers.ts';

const read = (name: string) => readFileSync(fileURLToPath(new URL(`../../samples/${name}`, import.meta.url)), 'utf8');

describe('sample files', () => {
  it('match the built-in demo (npm run samples)', () => {
    for (const [name, content] of Object.entries(sampleFiles())) expect(read(name), name).toBe(content);
  });

  it('import and evaluate: a dataset document, the CSV and both fixtures', async () => {
    const { app, ctx } = await makeApp();
    for (const language of ['en', 'fi']) {
      const ds = (await call(app, 'POST', '/api/v1/datasets/import', JSON.parse(read(`dataset-${language}.json`)))).json();
      expect(ds.questionCount).toBe(12);
      const csvTarget = (await call(app, 'POST', '/api/v1/datasets', { name: 'CSV', language })).json();
      expect((await call(app, 'POST', `/api/v1/datasets/${csvTarget.id}/questions/import`, { csv: read(`questions-${language}.csv`) })).json()).toEqual({ imported: 12 });
      for (const side of ['baseline', 'candidate']) {
        const fixture = fixtureDocument.parse(JSON.parse(read(`fixture-${side}-${language}.json`)));
        const ep = (await call(app, 'POST', '/api/v1/endpoints', { name: side, adapter: 'fixture', settings: { fixture } })).json();
        const run = (await call(app, 'POST', '/api/v1/runs', { datasetId: ds.id, endpointId: ep.id })).json();
        await ctx.runner.wait(run.id);
        const done = (await call(app, 'GET', `/api/v1/runs/${run.id}`)).json();
        expect(done.status).toBe('completed');
        expect(done.summary.errors).toBe(side === 'candidate' ? 1 : 0);
      }
    }
  });
});
