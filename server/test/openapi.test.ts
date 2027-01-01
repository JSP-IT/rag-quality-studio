// The OpenAPI document: the committed api/openapi.json matches what the server serves, every example validates against
// its schema, and responses of the running app validate against the document.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '../src/config.ts';
import { openApiDocument } from '../src/openapi.ts';
import { call, fixtureEndpoint, makeApp, QUESTION, signedIn } from './helpers.ts';

type Json = Record<string, unknown>;
const doc = openApiDocument(APP_VERSION) as Json & { paths: Record<string, Record<string, Json>>; components: Json };

function validator() {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  (addFormats as unknown as (a: Ajv2020) => void)(ajv);
  ajv.addSchema({ $id: 'openapi', components: doc.components });
  return (schema: Json, value: unknown): string[] => {
    const rewritten = JSON.parse(JSON.stringify(schema).replace(/"#\/components\//g, '"openapi#/components/')) as Json;
    const validate = ajv.compile(rewritten);
    return validate(value) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`);
  };
}
const check = validator();
const schema = (name: string): Json => ({ $ref: `#/components/schemas/${name}` });

describe('OpenAPI document', () => {
  it('is committed as api/openapi.json (npm run openapi)', () => {
    const file = fileURLToPath(new URL('../../api/openapi.json', import.meta.url));
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(doc);
  });

  it('describes every route of the API and who may use it', async () => {
    const { routes } = await makeApp();
    const real = routes.filter((r) => r.method !== 'HEAD' && !r.url.includes('*')).map((r) => `${r.method} ${r.url}: ${r.access}`);
    const described = Object.entries(doc.paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(([method]) => method !== 'parameters')
        .map(([method, op]) => `${method.toUpperCase()} /api/v1${path.replace(/\{(\w+)\}/g, ':$1')}: ${op['x-access']}`),
    );
    expect(described.sort()).toEqual(real.sort());
  });

  it('has examples that validate against their schemas', () => {
    let checked = 0;
    for (const [path, item] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(item)) {
        if (method === 'parameters') continue;
        const media: Json[] = [];
        const body = (op as Json).requestBody as Json | undefined;
        if (body) media.push((body.content as Json)['application/json'] as Json);
        for (const res of Object.values(((op as Json).responses ?? {}) as Record<string, Json>)) {
          const json = (res.content as Json | undefined)?.['application/json'] as Json | undefined;
          if (json) media.push(json);
        }
        for (const m of media) {
          for (const [name, ex] of Object.entries((m.examples ?? {}) as Record<string, Json>)) {
            expect(check(m.schema as Json, ex.value), `${method} ${path} ${name}`).toEqual([]);
            checked++;
          }
        }
      }
    }
    for (const res of Object.values(doc.components.responses as Record<string, Json>)) {
      const json = (res.content as Json)['application/json'] as Json;
      for (const ex of Object.values(json.examples as Record<string, Json>)) expect(check(json.schema as Json, ex.value)).toEqual([]);
    }
    expect(checked).toBeGreaterThan(5);
  });

  it('matches the responses of the running app', async () => {
    const { app, ctx } = await makeApp();
    const expectValid = (name: string, value: unknown) => expect(check(schema(name), value), name).toEqual([]);
    expectValid('AppInfo', (await call(app, 'GET', '/api/v1/info')).json());
    const ds = (await call(app, 'POST', '/api/v1/datasets', { name: 'D' })).json();
    expectValid('Dataset', ds);
    expectValid('Question', (await call(app, 'POST', `/api/v1/datasets/${ds.id}/questions`, QUESTION)).json());
    expectValid('QuestionPage', (await call(app, 'GET', `/api/v1/datasets/${ds.id}/questions`)).json());
    expectValid('DatasetPage', (await call(app, 'GET', '/api/v1/datasets')).json());
    const ep = (await call(app, 'POST', '/api/v1/endpoints', fixtureEndpoint([{ ref: 'q-1', response: { retrieved: [{ id: 'travel#approval' }], answer: 'A', citations: [] } }]))).json();
    expectValid('Endpoint', ep);
    expectValid('EndpointPage', (await call(app, 'GET', '/api/v1/endpoints')).json());
    expectValid('EndpointTestResult', (await call(app, 'POST', `/api/v1/endpoints/${ep.id}/test`, { questionRef: 'q-1' })).json());
    const run = (await call(app, 'POST', '/api/v1/runs', { datasetId: ds.id, endpointId: ep.id })).json();
    expectValid('Run', run);
    await ctx.runner.wait(run.id);
    expectValid('Run', (await call(app, 'GET', `/api/v1/runs/${run.id}`)).json());
    expectValid('RunPage', (await call(app, 'GET', '/api/v1/runs')).json());
    expectValid('RunResultPage', (await call(app, 'GET', `/api/v1/runs/${run.id}/results`)).json());
    expectValid('Comparison', (await call(app, 'GET', `/api/v1/comparisons?baseline=${run.id}&candidate=${run.id}`)).json());
    const criteria = `/api/v1/datasets/${ds.id}/criteria/${ep.id}`;
    expectValid('CriteriaRecord', (await call(app, 'GET', criteria)).json());
    expectValid('CriteriaRecord', (await call(app, 'PUT', criteria, { recall: { min: 1 }, mrr: { min: 1, maxDecreasePoints: 0 }, criticalQuestions: true })).json());
    expectValid('Baseline', (await call(app, 'POST', '/api/v1/baselines', { runId: run.id, comment: 'C' })).json());
    expectValid('BaselinePage', (await call(app, 'GET', '/api/v1/baselines?history=true')).json());
    const judged = (await call(app, 'POST', '/api/v1/runs', { datasetId: ds.id, endpointId: ep.id })).json();
    await ctx.runner.wait(judged.id);
    const failed = (await call(app, 'GET', `/api/v1/runs/${judged.id}/verdict`)).json();
    expect(failed.status).toBe('failed');
    expectValid('RunVerdict', failed);
    expectValid('RunVerdict', (await call(app, 'PUT', `/api/v1/runs/${judged.id}/acceptance`, { comment: 'C' })).json());
    expectValid('Run', (await call(app, 'GET', `/api/v1/runs/${judged.id}`)).json());
    expectValid('Comparison', (await call(app, 'GET', `/api/v1/comparisons?baseline=${run.id}&candidate=${judged.id}`)).json());
    expectValid('DatasetDocument', (await call(app, 'GET', `/api/v1/datasets/${ds.id}/export`)).json());
    expectValid('ExportDocument', (await call(app, 'GET', '/api/v1/export')).json());
    expectValid('Error', (await call(app, 'GET', '/api/v1/runs/missing')).json());
    const admin = signedIn(app, ctx, 'admin');
    ctx.tokens.create({ name: 'Nightly', role: 'viewer', days: 1 });
    expectValid('Summary', (await admin.call('GET', '/api/v1/summary')).json());
    expectValid('AppInfo', (await admin.call('GET', '/api/v1/info')).json());
    expectValid('Person', (await admin.call('GET', `/api/v1/people/${admin.person.id}`)).json());
    expectValid('PersonPage', (await admin.call('GET', '/api/v1/people')).json());
    expectValid('AuditEntryPage', (await admin.call('GET', '/api/v1/audit')).json());
    const made = (await admin.call('POST', '/api/v1/tokens', { name: 'T', role: 'operator' })).json();
    expectValid('NewProgramToken', made);
    expectValid('ProgramTokenPage', (await admin.call('GET', '/api/v1/tokens')).json());
    expectValid('AppInfo', (await call(app, 'GET', '/api/v1/info', undefined, { authorization: `Bearer ${made.token}` })).json());
    expectValid('ServerSettings', (await admin.call('GET', '/api/v1/settings')).json());
    expectValid('DemoResult', (await admin.call('POST', '/api/v1/demo', { language: 'en' })).json());
  });
});
