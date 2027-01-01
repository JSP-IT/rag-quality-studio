import { describe, expect, it } from 'vitest';
import { delta, metric } from '../src/format';
import { parseRoute, paths } from '../src/router';

describe('routes', () => {
  it('parse every page', () => {
    expect(parseRoute('')).toEqual({ page: 'home' });
    expect(parseRoute('#/')).toEqual({ page: 'home' });
    expect(parseRoute('#/datasets')).toEqual({ page: 'datasets' });
    expect(parseRoute('#/datasets/abc')).toEqual({ page: 'dataset', id: 'abc' });
    expect(parseRoute('#/endpoints/new')).toEqual({ page: 'endpoint', id: null });
    expect(parseRoute('#/endpoints/e1')).toEqual({ page: 'endpoint', id: 'e1' });
    expect(parseRoute('#/runs/new?dataset=d1')).toEqual({ page: 'newRun', datasetId: 'd1' });
    expect(parseRoute('#/runs')).toEqual({ page: 'runs', show: 'all' });
    expect(parseRoute('#/runs?show=failed')).toEqual({ page: 'runs', show: 'failed' });
    expect(parseRoute('#/runs?show=other')).toEqual({ page: 'runs', show: 'all' });
    expect(parseRoute('#/runs/r1')).toEqual({ page: 'run', id: 'r1' });
    expect(parseRoute('#/compare?baseline=a&candidate=b')).toEqual({ page: 'compare', baseline: 'a', candidate: 'b' });
    for (const page of ['people', 'audit', 'account', 'settings']) expect(parseRoute(`#/${page}`)).toEqual({ page });
    expect(parseRoute('#/people/x')).toEqual({ page: 'notFound' });
    expect(parseRoute('#/nothing/here')).toEqual({ page: 'notFound' });
  });

  it('build links that parse back', () => {
    expect(parseRoute(paths.compare('x y', 'z'))).toEqual({ page: 'compare', baseline: 'x y', candidate: 'z' });
    expect(parseRoute(paths.dataset('a/b'))).toEqual({ page: 'dataset', id: 'a/b' });
    expect(parseRoute(paths.newRun())).toEqual({ page: 'newRun', datasetId: null });
  });
});

describe('number formats', () => {
  it('use the decimal comma in Finnish and a dash for missing values', () => {
    expect(metric(0.8333, 'en')).toBe('0.833');
    expect(metric(0.8333, 'fi')).toBe('0,833');
    expect(metric(null, 'en')).toBe('–');
    expect(delta(-0.25, 'en')).toBe('−0.250');
    expect(delta(0.25, 'fi')).toBe('+0,250');
    expect(delta(0, 'en')).toBe('0.000');
  });
});
