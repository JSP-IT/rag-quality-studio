import type { Run } from './types.ts';

/**
 * The runs that somebody should look at: of each dataset and endpoint the latest completed run, when it did not meet the
 * acceptance criteria and nobody has accepted it. The newest run comes first in `runs`. The summary counts the same in SQL.
 */
export function failedLatest(runs: readonly Run[]): Run[] {
  const seen = new Set<string>();
  return runs.filter((r) => {
    if (r.status !== 'completed' || !r.endpointId) return false;
    const pair = `${r.datasetId} ${r.endpointId}`;
    if (seen.has(pair)) return false;
    seen.add(pair);
    return r.verdict.status === 'failed' && !r.acceptance;
  });
}
