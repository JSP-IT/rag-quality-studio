import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorNotice, Field, Loading, Notice, PageHeader, useAppState, useLoad } from '../components/ui';
import { useI18n } from '../i18n';
import { navigate, paths } from '../router';

export function NewRun({ datasetId }: { datasetId: string | null }) {
  const { t } = useI18n();
  const { info } = useAppState();
  const data = useLoad(async () => {
    const [datasets, endpoints, judges] = await Promise.all([api.datasets(), api.endpoints(), info.judgeEnabled ? api.judges() : Promise.resolve([])]);
    return { datasets, endpoints, judges };
  }, [info.judgeEnabled]);
  const [dataset, setDataset] = useState(datasetId ?? '');
  const [endpoint, setEndpoint] = useState('');
  const [label, setLabel] = useState('');
  const [kValues, setKValues] = useState('1, 3, 5, 10');
  const [concurrency, setConcurrency] = useState('2');
  const [judge, setJudge] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const chosenDataset = data.data?.datasets.find((d) => d.id === dataset);

  async function start(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const ks = kValues
        .split(/[\s,;]+/)
        .filter(Boolean)
        .map(Number);
      const run = await api.createRun({ datasetId: dataset, endpointId: endpoint, label, kValues: ks, concurrency: Number(concurrency), judgeId: judge || null });
      navigate(paths.run(run.id));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  if (!data.data) {
    return (
      <>
        <h1>{t('runs.new')}</h1>
        {data.loading ? <Loading /> : <ErrorNotice error={data.error} />}
      </>
    );
  }
  const { datasets, endpoints, judges } = data.data;
  return (
    <>
      <PageHeader title={t('runs.new')}>
        <p className="lead">{t('newRun.intro')}</p>
      </PageHeader>
      {datasets.length === 0 || endpoints.length === 0 ? <Notice tone="warning">{t('newRun.missing')}</Notice> : null}
      <form className="card form" onSubmit={start} aria-label={t('runs.new')}>
        <ErrorNotice error={error} />
        <div className="row">
          <Field label={t('runs.dataset')}>
            {(id) => (
              <select id={id} required value={dataset} onChange={(e) => setDataset(e.target.value)}>
                <option value="">{t('common.choose')}</option>
                {datasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({t('newRun.questionCount', { count: d.questionCount })})
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={t('runs.endpoint')}>
            {(id) => (
              <select id={id} required value={endpoint} onChange={(e) => setEndpoint(e.target.value)}>
                <option value="">{t('common.choose')}</option>
                {endpoints.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Field label={t('newRun.label')} hint={t('newRun.labelHint')}>
          {(id, hint) => <input id={id} aria-describedby={hint} maxLength={200} value={label} onChange={(e) => setLabel(e.target.value)} />}
        </Field>
        <div className="row">
          <Field label={t('newRun.kValues')} hint={t('newRun.kValuesHint')}>
            {(id, hint) => <input id={id} aria-describedby={hint} required value={kValues} onChange={(e) => setKValues(e.target.value)} />}
          </Field>
          <Field label={t('newRun.concurrency')} hint={t('newRun.concurrencyHint')}>
            {(id, hint) => <input id={id} aria-describedby={hint} type="number" min={1} max={8} required value={concurrency} onChange={(e) => setConcurrency(e.target.value)} />}
          </Field>
        </div>
        {info.judgeEnabled ? (
          <fieldset>
            <legend>{t('judge.title')}</legend>
            {judges.length === 0 ? (
              <p className="hint">{t('newRun.noJudges')}</p>
            ) : chosenDataset && !chosenDataset.judgeAuthorised ? (
              <p className="hint">{t('newRun.judgeNotAuthorised')}</p>
            ) : (
              <Field label={t('newRun.judge')} hint={t('newRun.judgeHint')}>
                {(id, hint) => (
                  <select id={id} aria-describedby={hint} value={judge} onChange={(e) => setJudge(e.target.value)} disabled={!chosenDataset}>
                    <option value="">{t('newRun.noJudge')}</option>
                    {judges.map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.name} ({j.model})
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
          </fieldset>
        ) : null}
        <div className="actions">
          <button type="submit" disabled={busy}>
            {t('newRun.start')}
          </button>
        </div>
      </form>
    </>
  );
}
