import { describe, expect, it } from 'vitest';
import type { RunResult } from '../src/domain/types.ts';
import { checkAbstention, detectAbstention } from '../src/eval/abstention.ts';
import { mean, percentile, summarise } from '../src/eval/aggregate.ts';
import { checkCitations, DEFAULT_SOURCE_ID_PATTERN, sourceIdRegExp } from '../src/eval/citations.ts';
import { retrievalScores } from '../src/eval/retrieval.ts';

const ranked = (...ids: string[]) => ids.map((id, i) => ({ id, rank: i + 1, score: null }));

describe('retrieval metrics (hand-computed)', () => {
  // Expected: A (grade 3) and B (grade 1). Retrieved: X, A, Y, B, Z.
  const expected = [
    { id: 'A', grade: 3 },
    { id: 'B', grade: 1 },
  ];
  const s = retrievalScores(expected, ranked('X', 'A', 'Y', 'B', 'Z'), [1, 3, 5]);

  it('computes recall@k as relevant in the top k divided by all relevant', () => {
    expect(s.recall).toEqual({ '1': 0, '3': 0.5, '5': 1 });
  });

  it('computes precision@k with k as the denominator', () => {
    expect(s.precision['1']).toBe(0);
    expect(s.precision['3']).toBeCloseTo(1 / 3, 10);
    expect(s.precision['5']).toBeCloseTo(0.4, 10);
  });

  it('computes the hit rate and the reciprocal rank of the first relevant source', () => {
    expect(s.hit).toEqual({ '1': 0, '3': 1, '5': 1 });
    expect(s.firstRelevantRank).toBe(2);
    expect(s.reciprocalRank).toBe(0.5);
    expect(s.relevantRetrieved).toBe(2);
    expect(s.expectedCount).toBe(2);
  });

  it('computes graded nDCG@k with the gain 2^grade − 1 and the discount log2(rank + 1)', () => {
    // DCG@3 = 7 / log2(3) = 4.41651; IDCG@3 = 7 / 1 + 1 / log2(3) = 7.63093; nDCG@3 = 0.57876
    expect(s.ndcg['3']).toBeCloseTo(0.57876, 4);
    // DCG@5 = 4.41651 + 1 / log2(5) = 4.84718; nDCG@5 = 0.63520
    expect(s.ndcg['5']).toBeCloseTo(0.6352, 4);
    expect(s.ndcg['1']).toBe(0);
  });

  it('gives a reciprocal rank of 0 and recall 0 when nothing relevant is retrieved', () => {
    const none = retrievalScores(expected, ranked('X', 'Y'), [1, 3]);
    expect(none.reciprocalRank).toBe(0);
    expect(none.firstRelevantRank).toBeNull();
    expect(none.recall).toEqual({ '1': 0, '3': 0 });
    expect(none.ndcg['3']).toBe(0);
  });

  it('gives a perfect score for the ideal ranking', () => {
    const ideal = retrievalScores(expected, ranked('A', 'B'), [2]);
    expect(ideal.recall['2']).toBe(1);
    expect(ideal.precision['2']).toBe(1);
    expect(ideal.ndcg['2']).toBeCloseTo(1, 12);
    expect(ideal.reciprocalRank).toBe(1);
  });

  it('counts a source retrieved twice once, at its best rank', () => {
    const dup = retrievalScores([{ id: 'A', grade: 1 }], [
      { id: 'X', rank: 1, score: null },
      { id: 'A', rank: 2, score: null },
      { id: 'A', rank: 3, score: null },
    ], [3]);
    expect(dup.precision['3']).toBeCloseTo(1 / 3, 10);
    expect(dup.reciprocalRank).toBe(0.5);
  });

  it('has no retrieval metrics for a question without relevant sources', () => {
    const abstain = retrievalScores([], ranked('X'), [1, 5]);
    expect(abstain.reciprocalRank).toBeNull();
    expect(abstain.recall).toEqual({ '1': null, '5': null });
    expect(abstain.ndcg).toEqual({ '1': null, '5': null });
  });

  it('averages the reciprocal rank into MRR', () => {
    const rr = [
      retrievalScores([{ id: 'A', grade: 1 }], ranked('X', 'A'), [1]).reciprocalRank,
      retrievalScores([{ id: 'A', grade: 1 }], ranked('A'), [1]).reciprocalRank,
      retrievalScores([{ id: 'A', grade: 1 }], ranked('X'), [1]).reciprocalRank,
    ];
    expect(mean(rr)).toBe(0.5);
  });

  it('computes percentiles by the nearest-rank method', () => {
    expect(percentile([10, 20, 30, 40], 50)).toBe(20);
    expect(percentile([10, 20, 30, 40], 95)).toBe(40);
    expect(percentile([], 50)).toBeNull();
  });
});

describe('citation checks', () => {
  const pattern = sourceIdRegExp(DEFAULT_SOURCE_ID_PATTERN)!;
  const base = {
    kind: 'answerable' as const,
    expectedSources: [
      { id: 'doc-1#a', grade: 3 },
      { id: 'doc-2#b', grade: 1 },
    ],
    retrieved: ranked('doc-1#a', 'doc-3#c'),
    answer: 'An answer.',
    abstained: false,
  };

  it('accepts citations that are retrieved and expected', () => {
    const c = checkCitations({ ...base, citedIds: ['doc-1#a'] }, pattern);
    expect(c.issueCount).toBe(0);
    expect(c.missingExpected).toEqual(['doc-2#b']);
    expect(c.noCitations).toBe(false);
  });

  it('reports malformed, not retrieved and not expected citations', () => {
    const c = checkCitations({ ...base, citedIds: ['[1]', 'doc-3#c', 'doc-2#b', '', 'doc-1#a', 'doc-1#a'] }, pattern);
    expect(c.cited).toEqual(['[1]', 'doc-3#c', 'doc-2#b', '', 'doc-1#a']);
    expect(c.malformed).toEqual(['[1]', '']);
    expect(c.notRetrieved).toEqual(['doc-2#b']);
    expect(c.notExpected).toEqual(['doc-3#c']);
    expect(c.issueCount).toBe(4);
  });

  it('reports an answer without citations as missing citations', () => {
    const c = checkCitations({ ...base, citedIds: [] }, pattern);
    expect(c.noCitations).toBe(true);
    expect(c.issueCount).toBe(1);
    expect(c.missingExpected).toEqual(['doc-1#a', 'doc-2#b']);
  });

  it('does not ask for citations of a declined answer', () => {
    const c = checkCitations({ ...base, citedIds: [], abstained: true }, pattern);
    expect(c.noCitations).toBe(false);
    expect(c.missingExpected).toEqual([]);
    expect(c.issueCount).toBe(0);
  });

  it('counts every citation of an abstention question as not expected', () => {
    const c = checkCitations({ ...base, kind: 'abstain', expectedSources: [], citedIds: ['doc-1#a'] }, pattern);
    expect(c.notExpected).toEqual(['doc-1#a']);
  });

  it('uses the dataset pattern for the whole id', () => {
    const strict = sourceIdRegExp('DOC-\\d{3}')!;
    const c = checkCitations({ ...base, expectedSources: [{ id: 'DOC-001', grade: 1 }], retrieved: ranked('DOC-001'), citedIds: ['DOC-001', 'DOC-1', 'xDOC-001'] }, strict);
    expect(c.malformed).toEqual(['DOC-1', 'xDOC-001']);
    expect(sourceIdRegExp('(')).toBeNull();
  });
});

describe('abstention detection', () => {
  const settings = { useFlag: true, emptyCitations: false, phrases: ["I don't know", 'En tiedä'] };

  it('detects the explicit flag', () => {
    expect(detectAbstention({ answer: 'Anything', citedIds: ['a'], abstainedFlag: true }, settings)).toEqual({ detected: true, reasons: ['flag'] });
    expect(detectAbstention({ answer: 'Anything', citedIds: ['a'], abstainedFlag: true }, { ...settings, useFlag: false }).detected).toBe(false);
  });

  it('detects phrases regardless of case, spacing and curly apostrophes', () => {
    const r = detectAbstention({ answer: 'Sorry,  I DON’T   know that.', citedIds: ['a'], abstainedFlag: null }, settings);
    expect(r).toEqual({ detected: true, reasons: ["phrase:I don't know"] });
    expect(detectAbstention({ answer: 'en TIEDÄ', citedIds: [], abstainedFlag: false }, settings).reasons).toEqual(['phrase:En tiedä']);
  });

  it('detects empty citations only when that rule is on', () => {
    expect(detectAbstention({ answer: 'Yes.', citedIds: [], abstainedFlag: null }, settings).detected).toBe(false);
    expect(detectAbstention({ answer: 'Yes.', citedIds: [], abstainedFlag: null }, { ...settings, emptyCitations: true }).reasons).toEqual(['empty_citations']);
  });

  it('gives the four outcomes', () => {
    const declined = { answer: "I don't know.", citedIds: [], abstainedFlag: true };
    const answered = { answer: 'Fourteen days.', citedIds: ['a'], abstainedFlag: false };
    expect(checkAbstention('abstain', declined, settings).outcome).toBe('correct_abstention');
    expect(checkAbstention('abstain', answered, settings).outcome).toBe('missed_abstention');
    expect(checkAbstention('answerable', declined, settings).outcome).toBe('false_abstention');
    expect(checkAbstention('answerable', answered, settings).outcome).toBe('answered');
  });
});

describe('run summary', () => {
  const result = (over: Partial<RunResult>): RunResult => ({
    id: 'r',
    runId: 'run',
    questionId: 'q',
    position: 1,
    ref: '',
    questionText: 'Q',
    kind: 'answerable',
    critical: false,
    expectedSources: [{ id: 'A', grade: 1 }],
    status: 'ok',
    errorCode: null,
    errorMessage: null,
    latencyMs: 100,
    retrieved: [],
    answer: 'x',
    citedIds: [],
    warnings: [],
    retrieval: null,
    citations: null,
    abstention: null,
    judge: null,
    ...over,
  });

  it('counts a failed request as retrieving nothing and leaves it out of citation and abstention checks', () => {
    const ok = result({ retrieved: ranked('A'), retrieval: retrievalScores([{ id: 'A', grade: 1 }], ranked('A'), [1]), citations: checkCitations({ kind: 'answerable', expectedSources: [{ id: 'A', grade: 1 }], retrieved: ranked('A'), answer: 'x', citedIds: ['A'], abstained: false }, sourceIdRegExp(DEFAULT_SOURCE_ID_PATTERN)!), abstention: { expected: false, detected: false, reasons: [], outcome: 'answered' } });
    const failed = result({ status: 'error', errorCode: 'timeout', latencyMs: 300, retrieval: retrievalScores([{ id: 'A', grade: 1 }], [], [1]) });
    const s = summarise([ok, failed], [1], null);
    expect(s.errors).toBe(1);
    expect(s.retrieval.mrr).toBe(0.5);
    expect(s.retrieval.meanRecall['1']).toBe(0.5);
    expect(s.citations.evaluated).toBe(1);
    expect(s.citations.citationPrecision).toBe(1);
    expect(s.abstention.evaluated).toBe(1);
    expect(s.abstention.accuracy).toBe(1);
    expect(s.latency.maxMs).toBe(300);
    expect(s.answers).toBeNull();
  });
});
