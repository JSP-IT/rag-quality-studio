// Retrieval metrics of one question. Pure functions; the formulas are documented in docs/metrics.md.
//
//   R            = the expected sources with grade > 0 (the relevant set), |R| its size
//   top_k        = the first k retrieved sources, each id once, in rank order
//   recall@k     = |R ∩ top_k| / |R|
//   precision@k  = |R ∩ top_k| / k
//   hit@k        = 1 if |R ∩ top_k| > 0, else 0
//   RR           = 1 / (rank of the first relevant source in the whole retrieved list), 0 if none was retrieved
//   nDCG@k       = DCG@k / IDCG@k, DCG@k = Σ_{i=1..k} (2^grade_i − 1) / log2(i + 1), grade 0 for non-relevant
//
// Questions without relevant sources (abstention questions) have no retrieval metrics: every value is null.
import type { ExpectedSource, RetrievalScores, RetrievedSource } from '../domain/types.ts';

export const DEFAULT_K_VALUES = [1, 3, 5, 10];

const gain = (grade: number) => 2 ** grade - 1;
const discount = (position: number) => Math.log2(position + 1);

export function relevantGrades(expected: readonly ExpectedSource[]): Map<string, number> {
  const grades = new Map<string, number>();
  for (const e of expected) if (e.grade > 0 && !grades.has(e.id)) grades.set(e.id, e.grade);
  return grades;
}

export function retrievalScores(expected: readonly ExpectedSource[], retrieved: readonly RetrievedSource[], kValues: readonly number[]): RetrievalScores {
  const relevant = relevantGrades(expected);
  const empty = () => Object.fromEntries(kValues.map((k) => [String(k), null])) as Record<string, number | null>;
  if (relevant.size === 0) {
    return {
      expectedCount: 0,
      relevantRetrieved: 0,
      firstRelevantRank: null,
      reciprocalRank: null,
      recall: empty(),
      precision: empty(),
      hit: empty(),
      ndcg: empty(),
    };
  }
  const ordered = [...retrieved].sort((a, b) => a.rank - b.rank);
  const ids: string[] = [];
  for (const r of ordered) if (!ids.includes(r.id)) ids.push(r.id);

  const firstIndex = ids.findIndex((id) => relevant.has(id));
  const firstRelevantRank = firstIndex < 0 ? null : firstIndex + 1;
  const idealGrades = [...relevant.values()].sort((a, b) => b - a);

  const recall: Record<string, number | null> = {};
  const precision: Record<string, number | null> = {};
  const hit: Record<string, number | null> = {};
  const ndcg: Record<string, number | null> = {};
  for (const k of kValues) {
    const top = ids.slice(0, k);
    const hits = top.filter((id) => relevant.has(id)).length;
    recall[String(k)] = hits / relevant.size;
    precision[String(k)] = hits / k;
    hit[String(k)] = hits > 0 ? 1 : 0;
    let dcg = 0;
    top.forEach((id, i) => {
      dcg += gain(relevant.get(id) ?? 0) / discount(i + 1);
    });
    let idcg = 0;
    idealGrades.slice(0, k).forEach((g, i) => {
      idcg += gain(g) / discount(i + 1);
    });
    ndcg[String(k)] = idcg > 0 ? dcg / idcg : null;
  }
  return {
    expectedCount: relevant.size,
    relevantRetrieved: ids.filter((id) => relevant.has(id)).length,
    firstRelevantRank,
    reciprocalRank: firstRelevantRank === null ? 0 : 1 / firstRelevantRank,
    recall,
    precision,
    hit,
    ndcg,
  };
}
