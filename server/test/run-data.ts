// Runs for the tests of comparisons and verdicts, with results that are scored as the server scores them.
import type { Run, RunResult, Verdict } from '../src/domain/types.ts';
import { checkAbstention } from '../src/eval/abstention.ts';
import { summarise } from '../src/eval/aggregate.ts';
import { checkCitations, DEFAULT_SOURCE_ID_PATTERN, sourceIdRegExp } from '../src/eval/citations.ts';
import { retrievalScores } from '../src/eval/retrieval.ts';

const NOT_JUDGED: Verdict = {
  status: 'not_judged',
  reason: 'no_criteria',
  reasons: [],
  met: [],
  judgedAt: null,
  criteria: null,
  criteriaVersion: null,
  baseline: null,
  datasetVersion: 1,
  datasetUpdatedAt: null,
  endpointVersion: 1,
  appVersion: null,
};

export const K = [1, 3];
const pattern = sourceIdRegExp(DEFAULT_SOURCE_ID_PATTERN)!;
const settings = { useFlag: true, emptyCitations: false, phrases: [] };

/** One question of a run, scored with the real functions. */
export function result(questionId: string, position: number, kind: 'answerable' | 'abstain', expected: string[], retrieved: string[], cited: string[], abstained = false, error = false): RunResult {
  const expectedSources = expected.map((id) => ({ id, grade: 1 }));
  const ranked = retrieved.map((id, i) => ({ id, rank: i + 1, score: null }));
  const base: RunResult = {
    id: `${questionId}-${position}`,
    runId: 'run',
    questionId,
    position,
    ref: questionId,
    questionText: `Question ${questionId}`,
    kind,
    critical: false,
    expectedSources,
    status: error ? 'error' : 'ok',
    errorCode: error ? 'timeout' : null,
    errorMessage: null,
    latencyMs: 10,
    retrieved: error ? [] : ranked,
    answer: abstained ? null : 'An answer',
    citedIds: cited,
    warnings: [],
    retrieval: retrievalScores(expectedSources, error ? [] : ranked, K),
    citations: null,
    abstention: null,
    judge: null,
  };
  if (error) return base;
  const abstention = checkAbstention(kind, { answer: base.answer, citedIds: cited, abstainedFlag: abstained }, settings);
  return { ...base, abstention, citations: checkCitations({ kind, expectedSources, retrieved: ranked, answer: base.answer, citedIds: cited, abstained: abstention.detected }, pattern) };
}

export function run(id: string, results: RunResult[]): { run: Run; results: RunResult[] } {
  return {
    run: {
      id,
      datasetId: 'ds',
      datasetName: 'Dataset',
      datasetVersion: 1,
      datasetUpdatedAt: null,
      endpointVersion: 1,
      endpointId: null,
      endpoint: { id: 'e', name: `Endpoint ${id}`, adapter: 'fixture', settings: { topK: 5, timeoutMs: 1000, maxResponseBytes: 1024, abstention: settings, rest: null, fixture: null } },
      judgeId: null,
      judgeName: null,
      label: id,
      status: 'completed',
      kValues: K,
      concurrency: 1,
      progress: { done: results.length, total: results.length },
      summary: summarise(results, K, null),
      verdict: NOT_JUDGED,
      acceptance: null,
      approvedBaseline: false,
      error: null,
      demo: false,
      createdBy: null,
      createdAt: '2026-12-18T10:00:00.000Z',
      startedAt: null,
      finishedAt: null,
    },
    results,
  };
}
