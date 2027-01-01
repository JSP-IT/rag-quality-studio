import { useState } from 'react';
import { kindLabel, metricLabel, outcomeLabel, reasonLabel, reportText } from '../../server/src/reports/labels.ts';
import { api, links, type Comparison, type MetricDelta, type MetricGroup, type QuestionChangeStatus, type QuestionSide, type Run } from '../api';
import { runName } from '../components/RunTable';
import { Badge, Empty, ErrorNotice, Field, Loading, Notice, PageHeader, useLoad } from '../components/ui';
import { VerdictText } from '../components/Verdict';
import { dateTime, delta, integer, metric } from '../format';
import { useI18n } from '../i18n';
import { navigate, paths } from '../router';

const STATUS_TONE: Record<QuestionChangeStatus, 'neutral' | 'success' | 'danger' | 'warning' | 'info'> = {
  regressed: 'danger',
  improved: 'success',
  mixed: 'warning',
  unchanged: 'neutral',
  only_baseline: 'info',
  only_candidate: 'info',
};

const GROUPS: MetricGroup[] = ['retrieval', 'citations', 'abstention', 'answers', 'operations'];

export function Compare({ baseline, candidate }: { baseline: string | null; candidate: string | null }) {
  const { t, language } = useI18n();
  const runs = useLoad(() => api.runs(), []);
  const comparison = useLoad(() => (baseline && candidate ? api.comparison(baseline, candidate) : Promise.resolve(null)), [baseline, candidate]);
  const finished = (runs.data ?? []).filter((r) => r.summary);
  const baselineRun = finished.find((r) => r.id === baseline);
  const candidates = baselineRun ? finished.filter((r) => r.datasetId === baselineRun.datasetId && r.id !== baselineRun.id) : finished;

  const option = (r: Run) => `${runName(r)} · ${r.datasetName} · ${dateTime(r.createdAt, language)}`;

  return (
    <>
      <PageHeader title={t('compare.title')}>
        <p className="lead">{t('compare.intro')}</p>
      </PageHeader>
      <ErrorNotice error={runs.error} />
      <form className="card form" aria-label={t('compare.choose')} onSubmit={(e) => e.preventDefault()}>
        <div className="row">
          <Field label={reportText(language, 'baseline')} hint={t('compare.baselineHint')}>
            {(id, hint) => (
              <select id={id} aria-describedby={hint} value={baseline ?? ''} onChange={(e) => navigate(paths.compare(e.target.value || null, null))}>
                <option value="">{t('common.choose')}</option>
                {finished.map((r) => (
                  <option key={r.id} value={r.id}>
                    {option(r)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={reportText(language, 'candidate')} hint={t('compare.candidateHint')}>
            {(id, hint) => (
              <select id={id} aria-describedby={hint} value={candidate ?? ''} disabled={!baseline} onChange={(e) => navigate(paths.compare(baseline, e.target.value || null))}>
                <option value="">{t('common.choose')}</option>
                {candidates.map((r) => (
                  <option key={r.id} value={r.id}>
                    {option(r)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
      </form>
      {baseline && candidate ? (
        comparison.data ? (
          <ComparisonView comparison={comparison.data} />
        ) : comparison.loading ? (
          <Loading />
        ) : (
          <ErrorNotice error={comparison.error} />
        )
      ) : runs.data && finished.length < 2 ? (
        <Empty>{t('compare.needRuns')}</Empty>
      ) : null}
    </>
  );
}

function changeLabel(change: MetricDelta['change'], language: 'en' | 'fi'): string {
  return reportText(language, change === 'regressed' ? 'regressed' : change);
}

function ComparisonView({ comparison: c }: { comparison: Comparison }) {
  const { t, language } = useI18n();
  const [filter, setFilter] = useState<'changed' | 'all'>('changed');
  const changed = c.questions.filter((q) => q.status !== 'unchanged');
  const shown = filter === 'changed' ? changed : c.questions;
  const k = c.kValues[c.kValues.length - 1];
  // Counts and milliseconds (lower is better) are whole numbers; shares have three decimals, model scores two.
  const digits = (m: MetricDelta) => (m.group === 'answers' ? 2 : m.higherIsBetter ? 3 : 0);
  const failed = reportText(language, 'error');

  return (
    <>
      <Notice>{t('common.disclaimer')}</Notice>
      <div className="actions report-links">
        <span>{t('run.reports')}</span>
        <a className="button button-secondary" href={links.comparisonReport(c.baseline.id, c.candidate.id, 'html', language)} download>
          HTML
        </a>
        <a className="button button-secondary" href={links.comparisonReport(c.baseline.id, c.candidate.id, 'json', language)} download>
          JSON
        </a>
        <a className="button button-secondary" href={links.comparisonReport(c.baseline.id, c.candidate.id, 'csv', language)} download>
          CSV
        </a>
      </div>

      <section className="card" aria-labelledby="cmp-verdict">
        <h2 id="cmp-verdict">{reportText(language, 'verdict')}</h2>
        <p className="hint">{reportText(language, 'verdictOfCandidate')}</p>
        <VerdictText verdict={c.verdict} acceptance={c.acceptance} refs={new Map(c.questions.map((q) => [q.questionId, q.ref]))} />
      </section>

      <dl className="stats counts" aria-label={t('compare.counts')}>
        {(['regressed', 'improved', 'mixed', 'unchanged'] as const).map((status) => (
          <div key={status} className={`count-${status}`}>
            <dt>{reportText(language, status)}</dt>
            <dd>{integer(c.counts[status], language)}</dd>
          </div>
        ))}
      </dl>

      {GROUPS.map((group) => {
        const rows = c.aggregate.filter((m) => m.group === group);
        if (!rows.length) return null;
        const title = { retrieval: 'retrieval', citations: 'citations', abstention: 'abstention', answers: 'answers', operations: 'operations' } as const;
        return (
          <section className={`card${group === 'answers' ? ' subjective' : ''}`} key={group} aria-labelledby={`agg-${group}`}>
            <h2 id={`agg-${group}`}>{reportText(language, title[group])}</h2>
            {group === 'answers' ? <p className="hint">{reportText(language, 'answersCompareNote')}</p> : null}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{reportText(language, 'metric')}</th>
                    <th scope="col" className="num">
                      {reportText(language, 'baseline')}
                    </th>
                    <th scope="col" className="num">
                      {reportText(language, 'candidate')}
                    </th>
                    <th scope="col" className="num">
                      {reportText(language, 'delta')}
                    </th>
                    <th scope="col">{reportText(language, 'change')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((m) => (
                    <tr key={m.metric} className={m.change === 'regressed' ? 'regressed' : undefined}>
                      <th scope="row">{metricLabel(language, m.metric)}</th>
                      <td className="num">{metric(m.baseline, language, digits(m))}</td>
                      <td className="num">{metric(m.candidate, language, digits(m))}</td>
                      <td className="num">{delta(m.delta, language, digits(m))}</td>
                      <td>
                        <ChangeBadge change={m.change} label={changeLabel(m.change, language)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}

      <section aria-labelledby="cmp-questions">
        <div className="section-header">
          <h2 id="cmp-questions">{t('compare.questions')}</h2>
          <div className="segmented" role="group" aria-label={t('run.filter')}>
            <button type="button" aria-pressed={filter === 'changed'} onClick={() => setFilter('changed')}>
              {t('compare.filterChanged', { count: changed.length })}
            </button>
            <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
              {t('run.filterAll', { count: c.questions.length })}
            </button>
          </div>
        </div>
        {shown.length ? (
          <div className="table-wrap">
            <table className="results">
              <caption className="visually-hidden">{t('compare.questions')}</caption>
              <thead>
                <tr>
                  <th scope="col">{reportText(language, 'ref')}</th>
                  <th scope="col">{reportText(language, 'question')}</th>
                  <th scope="col">{reportText(language, 'change')}</th>
                  <th scope="col" className="num">
                    RR ({reportText(language, 'baseline')} → {reportText(language, 'candidate')})
                  </th>
                  <th scope="col" className="num">
                    Recall@{k}
                  </th>
                  <th scope="col" className="num">
                    {reportText(language, 'issues')}
                  </th>
                  <th scope="col">{reportText(language, 'outcome')}</th>
                  <th scope="col">{reportText(language, 'reasons')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((q) => (
                  <tr key={q.questionId} className={q.status === 'regressed' || q.status === 'mixed' ? q.status : undefined}>
                    <td>
                      <code>{q.ref || '–'}</code>
                    </td>
                    <td>
                      {q.text} <span className="sub-inline">({kindLabel(language, q.kind)})</span> {q.critical ? <Badge tone="info">{reportText(language, 'critical')}</Badge> : null}
                    </td>
                    <td>
                      <Badge tone={STATUS_TONE[q.status]}>{reportText(language, q.status)}</Badge>
                    </td>
                    <td className="num">{pair(q.baseline, q.candidate, failed, (s) => metric(s.reciprocalRank, language))}</td>
                    <td className="num">{pair(q.baseline, q.candidate, failed, (s) => metric(k === undefined ? null : (s.recall[String(k)] ?? null), language))}</td>
                    <td className="num">{pair(q.baseline, q.candidate, failed, (s) => integer(s.citationIssues, language))}</td>
                    <td>{pair(q.baseline, q.candidate, failed, (s) => outcomeLabel(language, s.abstentionOutcome))}</td>
                    <td>{q.reasons.length ? q.reasons.map((r) => reasonLabel(language, r)).join('; ') : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>{t('compare.noChanges')}</Empty>
        )}
      </section>
    </>
  );
}

function pair(baseline: QuestionSide | null, candidate: QuestionSide | null, failed: string, show: (side: QuestionSide) => string): string {
  const b = baseline ? (baseline.status === 'error' ? failed : show(baseline)) : '–';
  const c = candidate ? (candidate.status === 'error' ? failed : show(candidate)) : '–';
  return b === c ? b : `${b} → ${c}`;
}

function ChangeBadge({ change, label }: { change: MetricDelta['change']; label: string }) {
  const tone = change === 'regressed' ? 'danger' : change === 'improved' ? 'success' : 'neutral';
  const icon = change === 'regressed' ? '▼ ' : change === 'improved' ? '▲ ' : '';
  return (
    <Badge tone={tone}>
      <span aria-hidden="true">{icon}</span>
      {label}
    </Badge>
  );
}
