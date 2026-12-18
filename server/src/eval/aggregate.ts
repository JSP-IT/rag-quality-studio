// The summary of a run: retrieval metrics, citation checks, abstention checks and the optional subjective answer
// evaluation, each computed separately. Pure; see docs/metrics.md.
import type { AnswerSummary, RunResult, RunSummary } from '../domain/types.ts';

export function mean(values: readonly (number | null | undefined)[]): number | null {
  const v = values.filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  return v.length === 0 ? null : v.reduce((a, b) => a + b, 0) / v.length;
}

const ratio = (num: number, den: number): number | null => (den === 0 ? null : num / den);

/** The p-th percentile (0–100) by the nearest-rank method. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1]!;
}

export function summarise(results: readonly RunResult[], kValues: readonly number[], judge: { name: string; model: string } | null): RunSummary {
  const done = results.filter((r) => r.status !== 'pending');
  const answerable = done.filter((r) => r.kind === 'answerable' && r.retrieval && r.retrieval.expectedCount > 0);
  const ok = done.filter((r) => r.status === 'ok');
  const perK = (pick: (r: RunResult) => Record<string, number | null>) =>
    Object.fromEntries(kValues.map((k) => [String(k), mean(answerable.map((r) => pick(r)[String(k)]))]));

  // Citations.
  let citedTotal = 0;
  let malformed = 0;
  let notRetrieved = 0;
  let notExpected = 0;
  let missingExpected = 0;
  let answersWithoutCitations = 0;
  let questionsWithIssues = 0;
  let expectedCited = 0;
  let answerableCited = 0;
  let retrievedCited = 0;
  for (const r of ok) {
    const c = r.citations;
    if (!c) continue;
    citedTotal += c.cited.length;
    malformed += c.malformed.length;
    notRetrieved += c.notRetrieved.length;
    notExpected += c.notExpected.length;
    missingExpected += c.missingExpected.length;
    if (c.noCitations) answersWithoutCitations++;
    if (c.issueCount > 0) questionsWithIssues++;
    const retrieved = new Set(r.retrieved.map((s) => s.id));
    retrievedCited += c.cited.filter((id) => retrieved.has(id)).length;
    if (r.kind === 'answerable') {
      answerableCited += c.cited.length;
      const expected = new Set(r.expectedSources.filter((e) => e.grade > 0).map((e) => e.id));
      expectedCited += c.cited.filter((id) => expected.has(id)).length;
    }
  }

  // Abstention.
  const abst = ok.filter((r) => r.abstention).map((r) => r.abstention!);
  const count = (o: string) => abst.filter((a) => a.outcome === o).length;
  const correct = count('correct_abstention');
  const missed = count('missed_abstention');
  const falseAbst = count('false_abstention');
  const answered = count('answered');
  const expectedAbstentions = abst.filter((a) => a.expected).length;

  const latencies = done.map((r) => r.latencyMs).filter((x): x is number => typeof x === 'number');

  let answers: AnswerSummary | null = null;
  if (judge) {
    const verdicts = done.filter((r) => r.judge).map((r) => r.judge!);
    answers = {
      judgeName: judge.name,
      model: judge.model,
      judged: verdicts.filter((v) => v.score !== null).length,
      errors: verdicts.filter((v) => v.error !== null).length,
      meanScore: mean(verdicts.map((v) => v.score)),
    };
  }

  return {
    questionCount: results.length,
    answerableCount: results.filter((r) => r.kind === 'answerable').length,
    abstainCount: results.filter((r) => r.kind === 'abstain').length,
    completed: done.length,
    errors: done.filter((r) => r.status === 'error').length,
    retrieval: {
      kValues: [...kValues],
      evaluated: answerable.length,
      graded: answerable.some((r) => r.expectedSources.some((e) => e.grade > 1)),
      meanRecall: perK((r) => r.retrieval!.recall),
      meanPrecision: perK((r) => r.retrieval!.precision),
      hitRate: perK((r) => r.retrieval!.hit),
      meanNdcg: perK((r) => r.retrieval!.ndcg),
      mrr: mean(answerable.map((r) => r.retrieval!.reciprocalRank)),
    },
    citations: {
      evaluated: ok.filter((r) => r.citations).length,
      citedTotal,
      malformed,
      notRetrieved,
      notExpected,
      missingExpected,
      answersWithoutCitations,
      questionsWithIssues,
      citationPrecision: ratio(expectedCited, answerableCited),
      retrievedSupportRate: ratio(retrievedCited, citedTotal),
    },
    abstention: {
      evaluated: abst.length,
      expectedAbstentions,
      correctAbstentions: correct,
      missedAbstentions: missed,
      falseAbstentions: falseAbst,
      answered,
      precision: ratio(correct, correct + falseAbst),
      recall: ratio(correct, expectedAbstentions),
      accuracy: ratio(correct + answered, abst.length),
    },
    latency: {
      meanMs: latencies.length ? Math.round(mean(latencies)!) : null,
      p50Ms: percentile(latencies, 50),
      p95Ms: percentile(latencies, 95),
      maxMs: latencies.length ? Math.max(...latencies) : null,
    },
    answers,
  };
}
