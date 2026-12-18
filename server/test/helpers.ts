import type { FastifyInstance, InjectOptions } from 'fastify';
import { buildApp, type AppDeps } from '../src/app.ts';
import { testConfig, type Config } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';
import { openDatabase } from '../src/db/database.ts';

export const TEST_KEY = Buffer.alloc(32, 7);

export async function makeApp(config: Partial<Config> = {}, deps: Partial<AppDeps> = {}): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  const db = openDatabase(':memory:');
  return buildApp({ config: testConfig({ secretKey: TEST_KEY, ...config }), db, ...deps });
}

/** A request as the web interface sends it: JSON, the CSRF header and a local Host. */
export function call(app: FastifyInstance, method: InjectOptions['method'], url: string, payload?: unknown, headers: Record<string, string> = {}) {
  return app.inject({
    method,
    url,
    headers: { host: '127.0.0.1:3312', 'x-requested-with': 'rag-quality-studio', ...(payload !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(payload !== undefined ? { payload: JSON.stringify(payload) } : {}),
  });
}

export const QUESTION = {
  ref: 'q-1',
  text: 'How many days in advance must travel be approved?',
  kind: 'answerable',
  expectedSources: [
    { id: 'travel#approval', grade: 3 },
    { id: 'travel#overview', grade: 1 },
  ],
};

/** A fixture endpoint with one answer per question ref. */
export function fixtureEndpoint(responses: { ref: string; response?: unknown; error?: string }[], name = 'Fixture') {
  return {
    name,
    adapter: 'fixture',
    settings: {
      topK: 5,
      abstention: { useFlag: true, emptyCitations: false, phrases: ["I don't know"] },
      fixture: {
        format: 'rag-quality-studio-fixture',
        formatVersion: 1,
        responses: responses.map((r) => ({ match: { ref: r.ref }, ...(r.response ? { response: r.response } : {}), ...(r.error ? { error: r.error } : {}) })),
      },
    },
  };
}
