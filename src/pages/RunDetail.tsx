import { useEffect, useState } from 'react';
import { abstentionRules, kindLabel, metricLabel, outcomeLabel, reportText } from '../../server/src/reports/labels.ts';
import { api, links, type Run, type RunResult } from '../api';
import { RunStatusBadge, runName } from '../components/RunTable';
import { RunVerdict } from '../components/RunVerdict';
import { Badge, ErrorNotice, Loading, Notice, PageHeader, useCan, useCanDelete, useLoad, useToast } from '../components/ui';
import { atLargestK, dateTime, integer, metric } from '../format';
import { useI18n } from '../i18n';
import { navigate, paths } from '../router';

const isActive = (run: Run) => run.status === 'queued' || run.status === 'running';

export function RunDetail({ id }: { id: string }) {
  const { t } = useI18n();
  const data = useLoad(async () => {
    const run = await api.run(id);
    const results = isActive(run) ? [] : await api.results(id);
    return { run, results };
  }, [id]);
  const active = data.data ? isActive(data.data.run) : false;
  const { reload } = data;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(reload, 1000);
    return () => window.clearInterval(timer);
  }, [active, reload]);

  if (!data.data) {
    return (
      <>
        <h1>{t('runs.run')}</h1>
        {data.loading ? <Loading /> : <ErrorNotice error={data.error} />}
      </>
    );
  }
  return <RunView run={data.data.run} results={data.data.results} reload={reload} />;
}

function RunView({ run, results, reload }: { run: Run; results: RunResult[]; reload: () => void }) {
  const { t, language } = useI18n();
  const toast = useToast();
  const mayWork = useCan()('work');
  const mayDelete = useCanDelete(run);
  const [error, setError] = useState<unknown>(null);
  const others = useLoad(() => api.runs(run.datasetId), [run.datasetId]);
  const s = run.summary;
  const finished = run.status === 'completed' || run.status === 'cancelled';
  const comparable = (others.data ?? []).filter((r) => r.id !== run.id && r.summary);

  async function cancel() {
    setError(null);
    try {
      await api.cancelRun(run.id);
      reload();
    } catch (err) {
      setError(err);
    }
  }

  async function remove() {
    if (!window.confirm(t('run.deleteConfirm', { name: runName(run) }))) return;
    try {
      await api.deleteRun(run.id);
      toast(t('common.deleted'));
      navigate(paths.runs());
    } catch (err) {
      setError(err);
    }
  }

  return (
    <>
      <PageHeader
        title={
          <>
            {runName(run)} <RunStatusBadge status={run.status} />
          </>
        }
        actions={
          isActive(run) && mayWork ? (
            <button type="button" className="button-secondary" onClick={() => void cancel()}>
              {t('run.cancel')}
            </button>
          ) : null
        }
      >
        <dl className="inline-meta">
          <div>
            <dt>{t('runs.dataset')}</dt>
            <dd>
              <a href={paths.dataset(run.datasetId)}>{run.datasetName}</a>
            </dd>
          </div>
          <div>
            <dt>{t('runs.endpoint')}</dt>
            <dd>{run.endpointId ? <a href={paths.endpoint(run.endpointId)}>{run.endpoint.name}</a> : run.endpoint.name}</dd>
          </div>
          <div>
            <dt>{t('newRun.kValues')}</dt>
            <dd>{run.kValues.join(', ')}</dd>
          </div>
          <div>
            <dt>{t('runs.created')}</dt>
            <dd>{dateTime(run.createdAt, language)}</dd>
          </div>
        </dl>
      </PageHeader>
      <ErrorNotice error={error} />
      {run.error ? <Notice tone="error">{run.error}</Notice> : null}

      {isActive(run) ? (
        <section className="card" aria-labelledby="progress">
          <h2 id="progress">{t('run.progress')}</h2>
          <progress max={run.progress.total} value={run.progress.done} aria-labelledby="progress">
            {run.progress.done}/{run.progress.total}
          </progress>
          <p>{t('run.progressText', { done: run.progress.done, total: run.progress.total })}</p>
        </section>
      ) : null}

      {s ? (
        <>
          <Notice>{t('common.disclaimer')}</Notice>
          <div className="actions report-links">
            <span>{t('run.reports')}</span>
            <a className="button button-secondary" href={links.runReport(run.id, 'html', language)} download>
              HTML
            </a>
            <a className="button button-secondary" href={links.runReport(run.id, 'json', language)} download>
              JSON
            </a>
            <a className="button button-secondary" href={links.runReport(run.id, 'csv', language)} download>
              CSV
            </a>
          </div>

          {run.status === 'completed' ? <RunVerdict run={run} results={results} reload={reload} /> : null}

          <section className="card" aria-labelledby="sec-retrieval">
            <h2 id="sec-retrieval">{reportText(language, 'retrieval')}</h2>
            <p className="hint">{reportText(language, 'retrievalNote', { n: s.retrieval.evaluated })}</p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{reportText(language, 'metric')}</th>
                    {s.retrieval.kValues.map((k) => (
                      <th scope="col" className="num" key={k}>
                        k = {k}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(['meanRecall', 'meanPrecision', 'hitRate', ...(s.retrieval.graded ? (['meanNdcg'] as const) : [])] as const).map((key) => {
                    const prefix = { meanRecall: 'recall', meanPrecision: 'precision', hitRate: 'hit', meanNdcg: 'ndcg' }[key];
                    return (
                      <tr key={key}>
                        <th scope="row">{metricLabel(language, `${prefix}@1`).replace(/@1$/, '')}</th>
                        {s.retrieval.kValues.map((k) => (
                          <td className="num" key={k}>
                            {metric(s.retrieval[key][String(k)], language)}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="big-figure">
              <span>{metricLabel(language, 'mrr')}</span> <strong>{metric(s.retrieval.mrr, language)}</strong>
            </p>
          </section>

          <section className="card" aria-labelledby="sec-citations">
            <h2 id="sec-citations">{reportText(language, 'citations')}</h2>
            <p className="hint">{reportText(language, 'citationsNote', { n: s.citations.evaluated })}</p>
            <dl className="figures">
              {(
                [
                  ['citations.citationPrecision', metric(s.citations.citationPrecision, language)],
                  ['citations.retrievedSupportRate', metric(s.citations.retrievedSupportRate, language)],
                  ['citations.citedTotal', integer(s.citations.citedTotal, language)],
                  ['citations.malformed', integer(s.citations.malformed, language)],
                  ['citations.notRetrieved', integer(s.citations.notRetrieved, language)],
                  ['citations.notExpected', integer(s.citations.notExpected, language)],
                  ['citations.missingExpected', integer(s.citations.missingExpected, language)],
                  ['citations.answersWithoutCitations', integer(s.citations.answersWithoutCitations, language)],
                  ['citations.questionsWithIssues', integer(s.citations.questionsWithIssues, language)],
                ] as const
              ).map(([key, value]) => (
                <div key={key}>
                  <dt>{metricLabel(language, key)}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="card" aria-labelledby="sec-abstention">
            <h2 id="sec-abstention">{reportText(language, 'abstention')}</h2>
            <p className="hint">{reportText(language, 'abstentionNote', { n: s.abstention.evaluated, rules: abstentionRules(language, run.endpoint.settings.abstention) })}</p>
            <dl className="figures">
              {(
                [
                  ['abstention.expectedAbstentions', integer(s.abstention.expectedAbstentions, language)],
                  ['abstention.correctAbstentions', integer(s.abstention.correctAbstentions, language)],
                  ['abstention.missedAbstentions', integer(s.abstention.missedAbstentions, language)],
                  ['abstention.falseAbstentions', integer(s.abstention.falseAbstentions, language)],
                  ['abstention.accuracy', metric(s.abstention.accuracy, language)],
                  ['abstention.recall', metric(s.abstention.recall, language)],
                  ['abstention.precision', metric(s.abstention.precision, language)],
                ] as const
              ).map(([key, value]) => (
                <div key={key}>
                  <dt>{metricLabel(language, key)}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="card subjective" aria-labelledby="sec-answers">
            <h2 id="sec-answers">{reportText(language, 'answers')}</h2>
            {s.answers ? (
              <>
                <p className="hint">{reportText(language, 'answersNote', { model: s.answers.model, judge: s.answers.judgeName })}</p>
                <dl className="figures">
                  <div>
                    <dt>{metricLabel(language, 'answers.meanScore')}</dt>
                    <dd>{metric(s.answers.meanScore, language, 2)}</dd>
                  </div>
                  <div>
                    <dt>{metricLabel(language, 'answers.judged')}</dt>
                    <dd>{integer(s.answers.judged, language)}</dd>
                  </div>
                  <div>
                    <dt>{metricLabel(language, 'answers.errors')}</dt>
                    <dd>{integer(s.answers.errors, language)}</dd>
                  </div>
                </dl>
              </>
            ) : (
              <p className="hint">{reportText(language, 'noAnswers')}</p>
            )}
          </section>

          <section className="card" aria-labelledby="sec-operations">
            <h2 id="sec-operations">{reportText(language, 'operations')}</h2>
            <dl className="figures">
              <div>
                <dt>{reportText(language, 'questions')}</dt>
                <dd>{integer(s.questionCount, language)}</dd>
              </div>
              <div>
                <dt>{metricLabel(language, 'errors')}</dt>
                <dd>{integer(s.errors, language)}</dd>
              </div>
              <div>
                <dt>{metricLabel(language, 'latency.p50Ms')}</dt>
                <dd>{integer(s.latency.p50Ms, language)}</dd>
              </div>
              <div>
                <dt>{metricLabel(language, 'latency.p95Ms')}</dt>
                <dd>{integer(s.latency.p95Ms, language)}</dd>
              </div>
            </dl>
          </section>

          <QuestionResults run={run} results={results} />

          {finished && comparable.length ? (
            <section className="card" aria-labelledby="sec-compare">
              <h2 id="sec-compare">{t('run.compareTitle')}</h2>
              <ul className="plain">
                {comparable.slice(0, 10).map((other) => {
                  const [b, c] = other.createdAt < run.createdAt ? [other, run] : [run, other];
                  return (
                    <li key={other.id}>
                      <a href={paths.compare(b.id, c.id)}>{t('run.compareWith', { name: runName(other), date: dateTime(other.createdAt, language) })}</a>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}

      {!isActive(run) && mayDelete ? (
        <section className="card danger-zone" aria-labelledby="run-delete">
          <h2 id="run-delete">{t('run.deleteTitle')}</h2>
          <button type="button" className="button-danger" onClick={() => void remove()}>
            {t('run.delete')}
          </button>
        </section>
      ) : null}
    </>
  );
}

function QuestionResults({ run, results }: { run: Run; results: RunResult[] }) {
  const { t, language } = useI18n();
  const [filter, setFilter] = useState<'all' | 'problems'>('all');
  const k = run.kValues[run.kValues.length - 1];
  const problem = (r: RunResult) =>
    r.status === 'error' ||
    (r.citations?.issueCount ?? 0) > 0 ||
    r.abstention?.outcome === 'missed_abstention' ||
    r.abstention?.outcome === 'false_abstention' ||
    (r.kind === 'answerable' && (r.retrieval?.reciprocalRank ?? 0) === 0);
  const shown = filter === 'all' ? results : results.filter(problem);
  return (
    <section aria-labelledby="sec-questions">
      <div className="section-header">
        <h2 id="sec-questions">{reportText(language, 'perQuestion')}</h2>
        <div className="segmented" role="group" aria-label={t('run.filter')}>
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
            {t('run.filterAll', { count: results.length })}
          </button>
          <button type="button" aria-pressed={filter === 'problems'} onClick={() => setFilter('problems')}>
            {t('run.filterProblems', { count: results.filter(problem).length })}
          </button>
        </div>
      </div>
      <div className="table-wrap">
        <table className="results">
          <caption className="visually-hidden">{reportText(language, 'perQuestion')}</caption>
          <thead>
            <tr>
              <th scope="col">{reportText(language, 'ref')}</th>
              <th scope="col">{reportText(language, 'question')}</th>
              <th scope="col" className="num">
                {reportText(language, 'firstRelevant')}
              </th>
              <th scope="col" className="num">
                RR
              </th>
              <th scope="col" className="num">
                Recall@{k}
              </th>
              <th scope="col" className="num">
                {reportText(language, 'issues')}
              </th>
              <th scope="col">{reportText(language, 'outcome')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className={problem(r) ? 'flagged' : undefined}>
                <td>
                  <code>{r.ref || r.position}</code>
                </td>
                <td>
                  <details>
                    <summary>
                      {r.questionText} <span className="sub-inline">({kindLabel(language, r.kind)})</span> {r.critical ? <Badge tone="info">{reportText(language, 'critical')}</Badge> : null}
                    </summary>
                    <ResultDetails result={r} />
                  </details>
                </td>
                <td className="num">{r.status === 'error' ? <Badge tone="danger">{reportText(language, 'error')}</Badge> : integer(r.retrieval?.firstRelevantRank, language)}</td>
                <td className="num">{metric(r.retrieval?.reciprocalRank, language)}</td>
                <td className="num">{metric(atLargestK(r.retrieval?.recall, run.kValues), language)}</td>
                <td className="num">{integer(r.citations?.issueCount, language)}</td>
                <td>{r.abstention ? <OutcomeBadge outcome={r.abstention.outcome} /> : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function OutcomeBadge({ outcome }: { outcome: string }) {
  const { language } = useI18n();
  const tone = outcome === 'missed_abstention' || outcome === 'false_abstention' ? 'danger' : outcome === 'correct_abstention' ? 'success' : 'neutral';
  return <Badge tone={tone}>{outcomeLabel(language, outcome)}</Badge>;
}

function ResultDetails({ result: r }: { result: RunResult }) {
  const { t, language } = useI18n();
  const expected = new Set(r.expectedSources.map((e) => e.id));
  return (
    <div className="result-details">
      {r.status === 'error' ? (
        <Notice tone="error">
          <code>{r.errorCode}</code> {r.errorMessage}
        </Notice>
      ) : null}
      <dl className="pairs">
        <dt>{reportText(language, 'expected')}</dt>
        <dd>{r.expectedSources.length ? r.expectedSources.map((e) => <code key={e.id}>{e.id} </code>) : '–'}</dd>
        <dt>{reportText(language, 'retrieved')}</dt>
        <dd>
          {r.retrieved.length ? (
            <ol className="compact">
              {r.retrieved.slice(0, 20).map((s) => (
                <li key={s.id}>
                  <code>{s.id}</code> {expected.has(s.id) ? <Badge tone="success">{t('result.relevant')}</Badge> : null}
                </li>
              ))}
            </ol>
          ) : (
            '–'
          )}
        </dd>
        <dt>{t('test.answer')}</dt>
        <dd className="answer">{r.answer ?? '–'}</dd>
        <dt>{reportText(language, 'cited')}</dt>
        <dd>{r.citedIds.length ? r.citedIds.map((c) => <code key={c}>{c} </code>) : '–'}</dd>
        {r.citations && r.citations.issueCount > 0 ? (
          <>
            <dt>{reportText(language, 'issues')}</dt>
            <dd>
              <ul className="plain">
                {r.citations.malformed.length ? <li>{t('result.malformed', { ids: r.citations.malformed.join(', ') })}</li> : null}
                {r.citations.notRetrieved.length ? <li>{t('result.notRetrieved', { ids: r.citations.notRetrieved.join(', ') })}</li> : null}
                {r.citations.notExpected.length ? <li>{t('result.notExpected', { ids: r.citations.notExpected.join(', ') })}</li> : null}
                {r.citations.noCitations ? <li>{t('result.noCitations')}</li> : null}
              </ul>
            </dd>
          </>
        ) : null}
        {r.abstention?.detected ? (
          <>
            <dt>{reportText(language, 'abstained')}</dt>
            <dd>{r.abstention.reasons.join(', ')}</dd>
          </>
        ) : null}
        {r.judge ? (
          <>
            <dt>{reportText(language, 'judgeScore')}</dt>
            <dd>
              {r.judge.score ?? '–'} {r.judge.rationale ? <span className="sub-inline">{r.judge.rationale}</span> : null}
              {r.judge.error ? <span className="sub-inline">{r.judge.error}</span> : null}
            </dd>
          </>
        ) : null}
        {r.latencyMs !== null ? (
          <>
            <dt>{t('result.latency')}</dt>
            <dd>{integer(r.latencyMs, language)} ms</dd>
          </>
        ) : null}
      </dl>
    </div>
  );
}
