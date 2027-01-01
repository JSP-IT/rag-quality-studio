// Judges completed runs and keeps the verdict with everything it is based on, so that later changes of the criteria, of
// the baseline or of the dataset do not change it. The judging itself is the pure function in eval/gate.ts.
import { APP_VERSION } from '../config.ts';
import { transaction } from '../db/database.ts';
import type { Run } from '../domain/types.ts';
import { hasCriteria, judgeRun } from '../eval/gate.ts';
import { HttpError } from '../http.ts';
import type { Store } from './store.ts';

/** Judges a run with the criteria and the approved baseline of this moment. Without criteria nothing is kept. */
export function judge(store: Store, runId: string): Run {
  const run = store.requireRun(runId);
  if (run.status !== 'completed' || !run.endpointId) return run;
  const { criteria, version } = store.getCriteria(run.datasetId, run.endpointId);
  if (!hasCriteria(criteria)) return run;
  const approval = store.currentBaseline(run.datasetId, run.endpointId);
  const of = (r: Run) => ({ run: r, results: store.runResults(r.id) });
  store.setVerdict(run.id, {
    ...judgeRun(of(run), criteria, approval?.runId ? of(store.requireRun(approval.runId)) : null),
    judgedAt: store.now(),
    criteria,
    criteriaVersion: version,
    baseline: approval?.runId ? { id: approval.id, runId: approval.runId, runLabel: approval.runLabel, approvedAt: approval.approvedAt } : null,
    datasetVersion: run.datasetVersion,
    datasetUpdatedAt: run.datasetUpdatedAt,
    endpointVersion: run.endpointVersion,
    appVersion: APP_VERSION,
  });
  return store.requireRun(run.id);
}

/** Judges a run that has no verdict yet: one from before the criteria or the baseline. A verdict that was given stays. */
export function judgeLater(store: Store, runId: string): Run {
  return transaction(store.db, () => {
    const run = store.requireRun(runId);
    if (run.status !== 'completed') throw new HttpError(409, 'run_not_completed');
    if (!run.endpointId) throw new HttpError(409, 'endpoint_deleted');
    if (run.verdict.status !== 'not_judged') throw new HttpError(409, 'already_judged');
    if (!hasCriteria(store.getCriteria(run.datasetId, run.endpointId).criteria)) throw new HttpError(409, 'no_criteria');
    return judge(store, runId);
  });
}
