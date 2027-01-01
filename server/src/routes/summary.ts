// The figures for the start page of AI Security Workbench, asked by the browser with the person's own session every minute.
// Numbers only: no titles, no names of people, no ids other than those in the addresses, and no secrets. It changes nothing,
// and a session ends at its own time whether this is asked or not.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.ts';
import { can } from '../domain/roles.ts';
import type { Summary, SummaryItem } from '../domain/types.ts';
import { compareRuns } from '../eval/compare.ts';
import { needs } from '../security/access.ts';

export const SUMMARY_PATH = '/api/v1/summary';

/** Headers for the one other origin that may read this one path. Everything else stays closed to other origins. */
export function summaryCors(origin: string | null, method: string, path: string, requestOrigin: string | undefined): Record<string, string> {
  if (!origin || method !== 'GET' || path !== SUMMARY_PATH) return {};
  const vary = { Vary: 'Origin' };
  return requestOrigin === origin ? { ...vary, 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } : vary;
}

const page = (hash: string) => `/#${hash}`;
const id = encodeURIComponent;

export async function registerSummaryRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { store, tokens } = ctx;
  // The results of completed runs do not change, so the same two runs are compared only once.
  let last: { key: string; regressed: number; of: number } | null = null;

  function regressions(baselineId: string, candidateId: string) {
    const key = `${baselineId} ${candidateId}`;
    if (last?.key !== key) {
      const side = (runId: string) => ({ run: store.requireRun(runId), results: store.runResults(runId) });
      const c = compareRuns(side(baselineId), side(candidateId));
      last = { key, regressed: c.counts.regressed, of: c.questions.length };
    }
    return last;
  }

  app.get(SUMMARY_PATH, needs('read'), async (req): Promise<Summary> => {
    const items: SummaryItem[] = [{ key: 'runs.running', value: store.countActiveRuns(), unit: 'count', attention: false, path: page('/runs?show=running') }];
    const latest = store.latestCompletedRun();
    if (latest) {
      const hit = latest.summary?.retrieval.hitRate[String(Math.max(...latest.kValues))] ?? null;
      if (hit !== null) items.push({ key: 'quality.hit', value: Math.round(hit * 1000) / 10, unit: 'percent', attention: false, path: page(`/runs/${id(latest.id)}`) });
      const baseline = store.baselineFor(latest);
      if (baseline) {
        const { regressed, of } = regressions(baseline, latest.id);
        items.push({ key: 'questions.regressed', value: regressed, unit: 'count', of, attention: regressed > 0, path: page(`/compare?baseline=${id(baseline)}&candidate=${id(latest.id)}`) });
      }
    }
    const failed = store.countFailedPairs();
    items.push({ key: 'verdict.failed', value: failed, unit: 'count', attention: failed > 0, path: page('/runs?show=failed') });
    // Only administrators make and renew tokens. Others get no keys at all.
    if (!can(req.auth!.role, 'admin')) return { version: 1, items };
    return { version: 1, items, keys: tokens.working().map((t) => ({ key: 'programToken', name: t.name, expiresOn: t.expiresAt.slice(0, 10), path: page('/people') })) };
  });
}
