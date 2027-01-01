// Baseline versus candidate: aggregate deltas and per-question changes of two runs of the same dataset. Questions are
// matched by their id. A question regresses when the candidate is worse on any deterministic check (rank of the first
// relevant source, recall at any k, number of citation issues, abstention outcome, or a new failure) and better on
// none; with changes both ways it is "mixed". The subjective answer score is compared separately and never decides a
// question's status. See docs/metrics.md.
import type {
  Change,
  Comparison,
  MetricDelta,
  MetricGroup,
  QuestionChangeStatus,
  QuestionComparison,
  QuestionSide,
  Run,
  RunResult,
  RunSummary,
} from '../domain/types.ts';
import { isCorrectOutcome } from './abstention.ts';

const EPSILON = 1e-9;

export function changeOf(baseline: number | null, candidate: number | null, higherIsBetter: boolean): { delta: number | null; change: Change } {
  if (baseline === null || candidate === null) return { delta: null, change: 'not_comparable' };
  const delta = candidate - baseline;
  if (Math.abs(delta) < EPSILON) return { delta: 0, change: 'unchanged' };
  return { delta, change: delta > 0 === higherIsBetter ? 'improved' : 'regressed' };
}

function metric(name: string, group: MetricGroup, higherIsBetter: boolean, b: number | null, c: number | null): MetricDelta {
  return { metric: name, group, higherIsBetter, baseline: b, candidate: c, ...changeOf(b, c, higherIsBetter) };
}

export function aggregateDeltas(b: RunSummary, c: RunSummary, kValues: readonly number[]): MetricDelta[] {
  const out: MetricDelta[] = [metric('mrr', 'retrieval', true, b.retrieval.mrr, c.retrieval.mrr)];
  for (const k of kValues) {
    const key = String(k);
    out.push(metric(`recall@${k}`, 'retrieval', true, b.retrieval.meanRecall[key] ?? null, c.retrieval.meanRecall[key] ?? null));
    out.push(metric(`precision@${k}`, 'retrieval', true, b.retrieval.meanPrecision[key] ?? null, c.retrieval.meanPrecision[key] ?? null));
    out.push(metric(`hit@${k}`, 'retrieval', true, b.retrieval.hitRate[key] ?? null, c.retrieval.hitRate[key] ?? null));
    out.push(metric(`ndcg@${k}`, 'retrieval', true, b.retrieval.meanNdcg[key] ?? null, c.retrieval.meanNdcg[key] ?? null));
  }
  out.push(
    metric('citations.citationPrecision', 'citations', true, b.citations.citationPrecision, c.citations.citationPrecision),
    metric('citations.retrievedSupportRate', 'citations', true, b.citations.retrievedSupportRate, c.citations.retrievedSupportRate),
    metric('citations.malformed', 'citations', false, b.citations.malformed, c.citations.malformed),
    metric('citations.notRetrieved', 'citations', false, b.citations.notRetrieved, c.citations.notRetrieved),
    metric('citations.notExpected', 'citations', false, b.citations.notExpected, c.citations.notExpected),
    metric('citations.answersWithoutCitations', 'citations', false, b.citations.answersWithoutCitations, c.citations.answersWithoutCitations),
    metric('citations.questionsWithIssues', 'citations', false, b.citations.questionsWithIssues, c.citations.questionsWithIssues),
    metric('abstention.accuracy', 'abstention', true, b.abstention.accuracy, c.abstention.accuracy),
    metric('abstention.recall', 'abstention', true, b.abstention.recall, c.abstention.recall),
    metric('abstention.precision', 'abstention', true, b.abstention.precision, c.abstention.precision),
    metric('abstention.missedAbstentions', 'abstention', false, b.abstention.missedAbstentions, c.abstention.missedAbstentions),
    metric('abstention.falseAbstentions', 'abstention', false, b.abstention.falseAbstentions, c.abstention.falseAbstentions),
    metric('errors', 'operations', false, b.errors, c.errors),
    metric('latency.p95Ms', 'operations', false, b.latency.p95Ms, c.latency.p95Ms),
  );
  if (b.answers || c.answers) {
    out.push(metric('answers.meanScore', 'answers', true, b.answers?.meanScore ?? null, c.answers?.meanScore ?? null));
  }
  return out;
}

function side(r: RunResult, kValues: readonly number[]): QuestionSide {
  return {
    status: r.status,
    reciprocalRank: r.retrieval?.reciprocalRank ?? null,
    firstRelevantRank: r.retrieval?.firstRelevantRank ?? null,
    recall: Object.fromEntries(kValues.map((k) => [String(k), r.retrieval?.recall[String(k)] ?? null])),
    citationIssues: r.citations?.issueCount ?? null,
    abstentionOutcome: r.abstention?.outcome ?? null,
    judgeScore: r.judge?.score ?? null,
  };
}

function reasonsOf(b: QuestionSide, c: QuestionSide, kValues: readonly number[]): { worse: string[]; better: string[] } {
  const worse: string[] = [];
  const better: string[] = [];
  if (b.status === 'ok' && c.status === 'error') worse.push('error_new');
  if (b.status === 'error' && c.status === 'ok') better.push('error_fixed');
  const rr = changeOf(b.reciprocalRank, c.reciprocalRank, true);
  if (rr.change === 'regressed') worse.push('rr_down');
  if (rr.change === 'improved') better.push('rr_up');
  for (const k of kValues) {
    const ch = changeOf(b.recall[String(k)] ?? null, c.recall[String(k)] ?? null, true);
    if (ch.change === 'regressed') worse.push(`recall_down@${k}`);
    if (ch.change === 'improved') better.push(`recall_up@${k}`);
  }
  const cit = changeOf(b.citationIssues, c.citationIssues, false);
  if (cit.change === 'regressed') worse.push('citations_worse');
  if (cit.change === 'improved') better.push('citations_better');
  if (b.abstentionOutcome && c.abstentionOutcome) {
    const bc = isCorrectOutcome(b.abstentionOutcome);
    const cc = isCorrectOutcome(c.abstentionOutcome);
    if (bc && !cc) worse.push('abstention_worse');
    if (!bc && cc) better.push('abstention_better');
  }
  return { worse, better };
}

export function compareRuns(
  baseline: { run: Run; results: readonly RunResult[] },
  candidate: { run: Run; results: readonly RunResult[] },
): Comparison {
  const bs = baseline.run.summary;
  const cs = candidate.run.summary;
  if (!bs || !cs) throw new Error('Both runs must be finished');
  const kValues = baseline.run.kValues.filter((k) => candidate.run.kValues.includes(k)).sort((a, b) => a - b);
  const byId = new Map(candidate.results.map((r) => [r.questionId, r]));
  const seen = new Set<string>();
  const questions: QuestionComparison[] = [];
  for (const b of [...baseline.results].sort((x, y) => x.position - y.position)) {
    seen.add(b.questionId);
    const c = byId.get(b.questionId);
    const bSide = side(b, kValues);
    if (!c) {
      questions.push({ questionId: b.questionId, ref: b.ref, text: b.questionText, kind: b.kind, critical: b.critical, baseline: bSide, candidate: null, reasons: [], status: 'only_baseline' });
      continue;
    }
    const cSide = side(c, kValues);
    const { worse, better } = reasonsOf(bSide, cSide, kValues);
    let status: QuestionChangeStatus = 'unchanged';
    if (worse.length && better.length) status = 'mixed';
    else if (worse.length) status = 'regressed';
    else if (better.length) status = 'improved';
    questions.push({ questionId: b.questionId, ref: c.ref, text: c.questionText, kind: c.kind, critical: c.critical, baseline: bSide, candidate: cSide, reasons: [...worse, ...better], status });
  }
  for (const c of [...candidate.results].sort((x, y) => x.position - y.position)) {
    if (seen.has(c.questionId)) continue;
    questions.push({ questionId: c.questionId, ref: c.ref, text: c.questionText, kind: c.kind, critical: c.critical, baseline: null, candidate: side(c, kValues), reasons: [], status: 'only_candidate' });
  }
  const counts = { regressed: 0, improved: 0, mixed: 0, unchanged: 0, only_baseline: 0, only_candidate: 0 } as Record<QuestionChangeStatus, number>;
  for (const q of questions) counts[q.status]++;
  const ref = (run: Run) => ({ id: run.id, label: run.label, endpointName: run.endpoint.name, createdAt: run.createdAt });
  return {
    baseline: ref(baseline.run),
    candidate: ref(candidate.run),
    datasetId: baseline.run.datasetId,
    datasetName: baseline.run.datasetName,
    kValues,
    aggregate: aggregateDeltas(bs, cs, kValues),
    questions,
    counts,
    verdict: candidate.run.verdict,
    acceptance: candidate.run.acceptance,
  };
}
