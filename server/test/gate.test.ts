import { describe, expect, it } from 'vitest';
import type { Criteria, RunResult } from '../src/domain/types.ts';
import { criteriaInput } from '../src/domain/validation.ts';
import { hasCriteria, judgeRun, noCriteria } from '../src/eval/gate.ts';
import { checkText } from '../src/reports/verdict.ts';
import { result, run } from './run-data.ts';

const criteria = (c: object): Criteria => criteriaInput.parse(c);
const critical = (r: RunResult): RunResult => ({ ...r, critical: true });
const judge = (candidate: RunResult[], c: object, baseline: RunResult[] | null = null) => judgeRun(run('candidate', candidate), criteria(c), baseline && run('baseline', baseline));

// Four answerable questions with one expected source each, all at rank 1: every figure is 1.
const good = ['q1', 'q2', 'q3', 'q4'].map((q, i) => result(q, i + 1, 'answerable', ['A'], ['A', 'X', 'Y'], ['A']));
/** The same, but the source of q1 is at rank 3 (RR 1/3) and q2 failed (RR 0): MRR (1/3 + 0 + 1 + 1) / 4 = 7/12, recall@3 3/4, recall@1 2/4. */
const worse = [result('q1', 1, 'answerable', ['A'], ['X', 'Y', 'A'], ['A']), result('q2', 2, 'answerable', ['A'], [], [], false, true), good[2]!, good[3]!];

describe('the verdict of a run', () => {
  it('is not given without criteria or for a run that was not done to the end', () => {
    expect(hasCriteria(noCriteria())).toBe(false);
    expect(criteria({})).toEqual(noCriteria());
    expect(judgeRun(run('a', good), null, null)).toEqual({ status: 'not_judged', reason: 'no_criteria', reasons: [], met: [] });
    expect(judge(good, { k: 3 })).toMatchObject({ status: 'not_judged', reason: 'no_criteria' });
    const cancelled = run('a', good);
    for (const status of ['cancelled', 'failed', 'running'] as const) {
      expect(judgeRun({ ...cancelled, run: { ...cancelled.run, status } }, criteria({ mrr: { min: 0.1 } }), null)).toMatchObject({ status: 'not_judged', reason: 'run_not_completed' });
    }
  });

  it('checks minimums and the share of failed requests without a baseline', () => {
    const limits = { recall: { min: 0.75 }, hitRate: { min: 0.75 }, mrr: { min: 0.6 }, citationPrecision: { min: 1 }, retrievedSupportRate: { min: 1 }, errorRate: { max: 0.25 } };
    const v = judge(worse, limits);
    expect(v.status).toBe('failed');
    // Without a k the largest of the run is used. Exactly the limit is enough.
    expect(v.met.map((c) => [c.criterion, c.metric, c.value])).toEqual([
      ['minimum', 'recall@3', 0.75],
      ['minimum', 'hit@3', 0.75],
      ['minimum', 'citations.citationPrecision', 1],
      ['minimum', 'citations.retrievedSupportRate', 1],
      ['maximum', 'errorRate', 0.25],
    ]);
    expect(v.reasons).toHaveLength(1);
    expect(v.reasons[0]).toMatchObject({ criterion: 'minimum', metric: 'mrr', result: 'not_met', limit: 0.6 });
    expect(v.reasons[0]!.value).toBeCloseTo(7 / 12, 10);
    expect(judge(worse, { k: 1, recall: { min: 0.6 } }).reasons[0]).toMatchObject({ metric: 'recall@1', value: 0.5 });
    expect(judge(good, limits)).toMatchObject({ status: 'passed', reason: null, reasons: [] });
  });

  it('checks the decrease from the approved baseline in percentage points', () => {
    // Recall@3 falls from 1 to 0.75, 25 points; the failed requests rise from 0 to 25 points.
    expect(judge(worse, { recall: { maxDecreasePoints: 25 }, errorRate: { maxIncreasePoints: 25 } }, good).status).toBe('passed');
    const v = judge(worse, { recall: { maxDecreasePoints: 24.9 }, errorRate: { maxIncreasePoints: 10 } }, good);
    expect(v.status).toBe('failed');
    expect(v.reasons).toMatchObject([
      { criterion: 'max_decrease', metric: 'recall@3', limit: 24.9, value: 25, runValue: 0.75, baselineValue: 1 },
      { criterion: 'max_increase', metric: 'errorRate', limit: 10, value: 25, runValue: 0.25, baselineValue: 0 },
    ]);
    // Getting better is never a decrease, and no decrease at all can be demanded.
    expect(judge(good, { recall: { maxDecreasePoints: 0 } }, worse)).toMatchObject({ status: 'passed', met: [{ value: -25 }] });
  });

  it('counts the questions that got worse, and names them', () => {
    expect(judge(worse, { maxRegressed: 2 }, good)).toMatchObject({ status: 'passed', met: [{ criterion: 'max_regressed', value: 2, questionIds: ['q1', 'q2'] }] });
    expect(judge(worse, { maxRegressed: 1 }, good)).toMatchObject({ status: 'failed', reasons: [{ criterion: 'max_regressed', limit: 1, value: 2, questionIds: ['q1', 'q2'] }] });
  });

  it('lets no critical question fail or get worse', () => {
    // q1 got worse but still finds its source, q2 failed.
    expect(judge([critical(worse[0]!), ...worse.slice(1)], { criticalQuestions: true }, good)).toMatchObject({ status: 'failed', reasons: [{ criterion: 'critical_questions', limit: 0, value: 1, questionIds: ['q1'] }] });
    expect(judge([worse[0]!, critical(worse[1]!), worse[2]!], { criticalQuestions: true })).toMatchObject({ status: 'failed', reasons: [{ questionIds: ['q2'] }] });
    // Only the mark of the run counts, not that of the baseline.
    expect(judge(worse, { criticalQuestions: true }, good.map(critical)).status).toBe('passed');
    // No expected source within the largest k, a question that should have been declined, and one that was declined wrongly.
    const fails = [result('a', 1, 'answerable', ['A'], ['X', 'Y', 'Z', 'A'], ['A']), result('b', 2, 'abstain', [], ['X'], ['X']), result('c', 3, 'answerable', ['A'], ['A'], [], true)];
    expect(judge(fails.map(critical), { criticalQuestions: true }).reasons[0]!.questionIds).toEqual(['a', 'b', 'c']);
    // A problem in the citations is not a failure, but it is worse than before.
    const cites = critical(result('q1', 1, 'answerable', ['A'], ['A', 'X', 'Y'], ['A', 'G']));
    expect(judge([cites], { criticalQuestions: true }, null)).toMatchObject({ status: 'not_judged', reason: 'no_baseline' });
    expect(judge([cites], { criticalQuestions: true }, [good[0]!]).status).toBe('failed');
  });

  it('never passes a run when something could not be checked', () => {
    expect(judge(good, { recall: { min: 0.5, maxDecreasePoints: 5 } })).toMatchObject({ status: 'not_judged', reason: 'no_baseline', reasons: [{ criterion: 'max_decrease', result: 'not_checked', value: null }], met: [{ criterion: 'minimum' }] });
    // What failed without a baseline has failed anyway.
    expect(judge(worse, { recall: { min: 0.9, maxDecreasePoints: 5 } })).toMatchObject({ status: 'failed', reasons: [{ result: 'not_met' }, { result: 'not_checked' }] });
    expect(judge(good, { k: 10, recall: { min: 0.5 } })).toMatchObject({ status: 'not_judged', reason: 'not_measured', reasons: [{ metric: 'recall@10' }] });
    expect(judge([result('q', 1, 'abstain', [], [], [], true)], { mrr: { min: 0.5 } })).toMatchObject({ status: 'not_judged', reason: 'not_measured' });
    const same = run('same', good);
    expect(judgeRun(same, criteria({ maxRegressed: 0 }), same)).toMatchObject({ status: 'not_judged', reason: 'is_baseline' });
  });

  it('does not depend on the scores of a language model', () => {
    const scored = (score: number) => good.map((r) => ({ ...r, judge: { score, rationale: '', error: null } }));
    const c = { mrr: { maxDecreasePoints: 0 }, maxRegressed: 0, criticalQuestions: true };
    expect(judge(scored(1), c, scored(5))).toEqual(judge(scored(5), c, scored(1)));
    expect(JSON.stringify(criteria({ answers: { min: 4 }, judge: 4, meanScore: { min: 4 } }))).toBe(JSON.stringify(noCriteria()));
  });

  it('is told in words that do not contradict themselves', () => {
    const [recall, failed] = judge(worse, { recall: { maxDecreasePoints: 24.99 }, errorRate: { maxIncreasePoints: 10 } }, good).reasons;
    expect(checkText('en', recall!)).toBe('Recall@3: 25.0 percentage points lower than in the approved baseline (1.000 → 0.750); at most 24.99 is allowed.');
    expect(checkText('fi', failed!)).toBe('Epäonnistuneiden pyyntöjen osuus: 25,0 prosenttiyksikköä suurempi kuin hyväksytyssä perustasossa (0,000 → 0,250); sallitaan enintään 10.');
    const mrr = judge(worse, { mrr: { min: 0.5834 } }).reasons[0]!;
    expect(checkText('en', mrr)).toBe('MRR (mean reciprocal rank): 0.583333; at least 0.5834 is needed.');
    expect(checkText('en', judge(good, { recall: { maxDecreasePoints: 5 } }, worse).met[0]!)).toBe('Recall@3: not lower than in the approved baseline (0.750 → 1.000).');
    expect(checkText('en', judge(good, { recall: { maxDecreasePoints: 5 } }).reasons[0]!)).toBe('Recall@3: at most 5 percentage points lower than in the approved baseline.');
    expect(checkText('fi', judge(worse, { maxRegressed: 1 }, good).reasons[0]!)).toBe('Kysymyksiä, joiden tulos heikkeni hyväksytystä perustasosta: 2; sallitaan enintään 1.');
  });
});
