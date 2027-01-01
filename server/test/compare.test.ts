import { describe, expect, it } from 'vitest';
import { changeOf, compareRuns } from '../src/eval/compare.ts';
import { result, run } from './run-data.ts';

describe('baseline versus candidate', () => {
  const baseline = run('baseline', [
    result('q1', 1, 'answerable', ['A'], ['A', 'X', 'Y'], ['A']),
    result('q2', 2, 'answerable', ['B'], ['X', 'Y', 'B'], ['B']),
    result('q3', 3, 'abstain', [], [], [], true),
    result('q4', 4, 'answerable', ['C'], ['C'], ['C']),
    result('q5', 5, 'answerable', ['D'], ['D', 'E'], ['D']),
    result('q6', 6, 'answerable', ['F'], ['F'], ['F']),
  ]);
  const candidate = run('candidate', [
    // q1: the relevant source drops from rank 1 to 3: regression.
    result('q1', 1, 'answerable', ['A'], ['X', 'Y', 'A'], ['A']),
    // q2: rises from rank 3 to 1: improvement.
    result('q2', 2, 'answerable', ['B'], ['B', 'X', 'Y'], ['B']),
    // q3: answers although it should decline: regression.
    result('q3', 3, 'abstain', [], ['Z'], ['Z'], false),
    // q4: now fails: regression.
    result('q4', 4, 'answerable', ['C'], [], [], false, true),
    // q5: better rank... the same; but cites a source it did not retrieve: regression of citations only.
    result('q5', 5, 'answerable', ['D'], ['D', 'E'], ['D', 'G']),
    // q6: unchanged.
    result('q6', 6, 'answerable', ['F'], ['F'], ['F']),
    // q7: new question, only in the candidate.
    result('q7', 7, 'answerable', ['H'], ['H'], ['H']),
  ]);
  const c = compareRuns(baseline, candidate);
  const q = (id: string) => c.questions.find((x) => x.questionId === id)!;

  it('flags regressions and improvements per question with reasons', () => {
    expect(q('q1').status).toBe('regressed');
    expect(q('q1').reasons).toEqual(['rr_down', 'recall_down@1']);
    expect(q('q2').status).toBe('improved');
    expect(q('q2').reasons).toEqual(['rr_up', 'recall_up@1']);
    expect(q('q3').status).toBe('regressed');
    expect(q('q3').reasons).toContain('abstention_worse');
    expect(q('q3').reasons).toContain('citations_worse');
    expect(q('q4').status).toBe('regressed');
    expect(q('q4').reasons).toContain('error_new');
    expect(q('q5').reasons).toEqual(['citations_worse']);
    expect(q('q6').status).toBe('unchanged');
    expect(q('q7').status).toBe('only_candidate');
  });

  it('counts the statuses', () => {
    expect(c.counts).toEqual({ regressed: 4, improved: 1, mixed: 0, unchanged: 1, only_baseline: 0, only_candidate: 1 });
  });

  it('computes aggregate deltas with the direction of each metric', () => {
    const m = (name: string) => c.aggregate.find((x) => x.metric === name)!;
    // Baseline RR: 1, 1/3, 1, 1, 1 → MRR 13/15. Candidate: 1/3, 1, 0, 1, 1, 1 → MRR 13/18.
    expect(m('mrr').baseline).toBeCloseTo(13 / 15, 10);
    expect(m('mrr').candidate).toBeCloseTo(13 / 18, 10);
    expect(m('mrr').change).toBe('regressed');
    expect(m('errors').baseline).toBe(0);
    expect(m('errors').candidate).toBe(1);
    expect(m('errors').change).toBe('regressed');
    expect(m('abstention.missedAbstentions').change).toBe('regressed');
    expect(m('citations.notRetrieved').change).toBe('regressed');
    expect(c.aggregate.some((x) => x.group === 'answers')).toBe(false);
  });

  it('marks mixed changes and missing values', () => {
    const mixed = compareRuns(
      run('b', [result('q1', 1, 'answerable', ['A', 'B'], ['A', 'X', 'B'], ['A'])]),
      run('c', [result('q1', 1, 'answerable', ['A', 'B'], ['X', 'A', 'B'], ['A'])]),
    );
    expect(mixed.questions[0]!.status).toBe('regressed');
    const both = compareRuns(
      run('b', [result('q1', 1, 'answerable', ['A', 'B'], ['A', 'X', 'Y'], ['A'])]),
      run('c', [result('q1', 1, 'answerable', ['A', 'B'], ['X', 'A', 'B'], ['A'])]),
    );
    expect(both.questions[0]!.status).toBe('mixed');
    expect(changeOf(null, 1, true)).toEqual({ delta: null, change: 'not_comparable' });
    expect(changeOf(2, 1, false)).toEqual({ delta: -1, change: 'improved' });
  });
});
