// The verdict of a run: whether it met the criteria of its dataset and endpoint, and why not. Pure, so that the same
// run, baseline and criteria always give the same verdict. The subjective answer score is never a criterion. A passed
// verdict does not prove that the answers are right. See docs/metrics.md.
import type { Criteria, NotJudgedReason, Run, RunResult, RunSummary, Verdict, VerdictCheck } from '../domain/types.ts';
import { isCorrectOutcome } from './abstention.ts';
import { compareRuns } from './compare.ts';

/** Differences of floating point numbers that are smaller than this do not decide anything. */
const EPSILON = 1e-9;
const MAX_IDS = 100;

const noLimit = () => ({ min: null, maxDecreasePoints: null });
export const noCriteria = (): Criteria => ({
  k: null,
  recall: noLimit(),
  hitRate: noLimit(),
  mrr: noLimit(),
  citationPrecision: noLimit(),
  retrievedSupportRate: noLimit(),
  errorRate: { max: null, maxIncreasePoints: null },
  maxRegressed: null,
  criticalQuestions: false,
});

const FIGURES = [
  { key: 'recall', metric: (k: string) => `recall@${k}`, of: (s: RunSummary, k: string) => s.retrieval.meanRecall[k] },
  { key: 'hitRate', metric: (k: string) => `hit@${k}`, of: (s: RunSummary, k: string) => s.retrieval.hitRate[k] },
  { key: 'mrr', metric: () => 'mrr', of: (s: RunSummary) => s.retrieval.mrr },
  { key: 'citationPrecision', metric: () => 'citations.citationPrecision', of: (s: RunSummary) => s.citations.citationPrecision },
  { key: 'retrievedSupportRate', metric: () => 'citations.retrievedSupportRate', of: (s: RunSummary) => s.citations.retrievedSupportRate },
] as const;

export const errorRate = (s: RunSummary): number | null => (s.questionCount === 0 ? null : s.errors / s.questionCount);

export function hasCriteria(c: Criteria): boolean {
  return (
    FIGURES.some(({ key }) => c[key].min !== null || c[key].maxDecreasePoints !== null) ||
    c.errorRate.max !== null ||
    c.errorRate.maxIncreasePoints !== null ||
    c.maxRegressed !== null ||
    c.criticalQuestions
  );
}

/**
 * A question failed when its request failed, when none of its expected sources was within the largest k of the run, or
 * when the system declined or answered wrongly. Problems in citations are not a failure; they count as getting worse.
 */
export function questionFailed(r: RunResult, kValues: readonly number[]): boolean {
  if (r.status === 'error') return true;
  if (r.abstention && !isCorrectOutcome(r.abstention.outcome)) return true;
  return r.kind === 'answerable' && r.retrieval?.hit[String(Math.max(...kValues))] === 0;
}

export interface JudgedRun {
  run: Run;
  results: readonly RunResult[];
}

/** Judges a completed run. `baseline` is the approved one of the same dataset and endpoint, or null. */
export function judgeRun(candidate: JudgedRun, criteria: Criteria | null, baseline: JudgedRun | null): Pick<Verdict, 'status' | 'reason' | 'reasons' | 'met'> {
  const notJudged = (reason: NotJudgedReason) => ({ status: 'not_judged' as const, reason, reasons: [], met: [] });
  const { run, results } = candidate;
  const s = run.summary;
  if (run.status !== 'completed' || !s) return notJudged('run_not_completed');
  if (!criteria || !hasCriteria(criteria)) return notJudged('no_criteria');

  // A run is never compared with itself: it would always pass.
  const isBaseline = baseline?.run.id === run.id;
  const comparison = baseline && !isBaseline ? compareRuns(baseline, candidate) : null;
  const b = comparison ? baseline!.run.summary : null;
  const k = String(criteria.k ?? Math.max(...run.kValues));
  const checks: VerdictCheck[] = [];
  const check = (c: Pick<VerdictCheck, 'criterion' | 'metric' | 'limit' | 'value'> & Partial<VerdictCheck>, met: boolean) =>
    checks.push({ runValue: null, baselineValue: null, questionIds: [], ...c, result: c.value === null ? 'not_checked' : met ? 'met' : 'not_met' });

  for (const { key, metric, of } of FIGURES) {
    const { min, maxDecreasePoints } = criteria[key];
    const runValue = of(s, k) ?? null;
    if (min !== null) check({ criterion: 'minimum', metric: metric(k), limit: min, value: runValue, runValue }, runValue !== null && runValue >= min - EPSILON);
    if (maxDecreasePoints !== null) {
      const baselineValue = b ? (of(b, k) ?? null) : null;
      const value = runValue === null || baselineValue === null ? null : (baselineValue - runValue) * 100;
      check({ criterion: 'max_decrease', metric: metric(k), limit: maxDecreasePoints, value, runValue, baselineValue }, value !== null && value <= maxDecreasePoints + EPSILON);
    }
  }
  const { max, maxIncreasePoints } = criteria.errorRate;
  const runValue = errorRate(s);
  if (max !== null) check({ criterion: 'maximum', metric: 'errorRate', limit: max, value: runValue, runValue }, runValue !== null && runValue <= max + EPSILON);
  if (maxIncreasePoints !== null) {
    const baselineValue = b ? errorRate(b) : null;
    const value = runValue === null || baselineValue === null ? null : (runValue - baselineValue) * 100;
    check({ criterion: 'max_increase', metric: 'errorRate', limit: maxIncreasePoints, value, runValue, baselineValue }, value !== null && value <= maxIncreasePoints + EPSILON);
  }
  if (criteria.maxRegressed !== null) {
    const ids = comparison?.questions.filter((q) => q.status === 'regressed').map((q) => q.questionId) ?? null;
    check({ criterion: 'max_regressed', metric: null, limit: criteria.maxRegressed, value: ids?.length ?? null, questionIds: ids?.slice(0, MAX_IDS) ?? [] }, ids !== null && ids.length <= criteria.maxRegressed);
  }
  if (criteria.criticalQuestions) {
    // Worse in any way counts here, also when something else in the same question got better.
    const worse = new Set(comparison?.questions.filter((q) => q.status === 'regressed' || q.status === 'mixed').map((q) => q.questionId));
    const ids = results.filter((r) => r.critical && (questionFailed(r, run.kValues) || worse.has(r.questionId))).map((r) => r.questionId);
    // A failure is a failure without a baseline too, but without one nobody knows that nothing got worse.
    const value = ids.length || comparison ? ids.length : null;
    check({ criterion: 'critical_questions', metric: null, limit: 0, value, questionIds: ids.slice(0, MAX_IDS) }, ids.length === 0);
  }

  const reasons = checks.filter((c) => c.result !== 'met');
  const met = checks.filter((c) => c.result === 'met');
  if (reasons.some((c) => c.result === 'not_met')) return { status: 'failed', reason: null, reasons, met };
  if (!reasons.length) return { status: 'passed', reason: null, reasons, met };
  // Something could not be checked, so the run has not passed either.
  const needsBaseline = reasons.some((c) => !['minimum', 'maximum'].includes(c.criterion));
  const reason = needsBaseline && !comparison ? (isBaseline ? 'is_baseline' : 'no_baseline') : 'not_measured';
  return { status: 'not_judged', reason, reasons, met };
}
