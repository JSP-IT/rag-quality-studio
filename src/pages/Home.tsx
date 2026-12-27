import { useState } from 'react';
import { api } from '../api';
import { RunTable } from '../components/RunTable';
import { ErrorNotice, Loading, Notice, PageHeader, useAppState, useCan, useLoad, useToast } from '../components/ui';
import { integer } from '../format';
import { useI18n } from '../i18n';
import { navigate, paths } from '../router';

export function Home() {
  const { t, language } = useI18n();
  const toast = useToast();
  const { info } = useAppState();
  const can = useCan();
  const data = useLoad(async () => {
    const [datasets, endpoints, runs] = await Promise.all([api.datasets(), api.endpoints(), api.runs()]);
    return { datasets, endpoints, runs };
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const hasDemo = data.data?.datasets.some((d) => d.demo) ?? false;

  async function loadDemo() {
    setBusy(true);
    setError(null);
    try {
      const demo = await api.loadDemo(language);
      toast(t('home.demoLoaded'));
      navigate(paths.compare(demo.baselineRunId, demo.candidateRunId));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function removeDemo() {
    if (!window.confirm(t('home.removeDemoConfirm'))) return;
    setBusy(true);
    setError(null);
    try {
      await api.removeDemo();
      toast(t('home.demoRemoved'));
      data.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title={t('home.title')}>
        <p className="lead">{t('home.intro')}</p>
      </PageHeader>
      {info.signIn === 'token' ? (
        <Notice>
          <p>
            {t('home.tokenOnly')} <a href={paths.people()}>{t('setup.title')}</a>
          </p>
        </Notice>
      ) : null}
      <Notice>{t('common.disclaimer')}</Notice>
      <ErrorNotice error={error ?? data.error} />

      <div className="grid-2">
        {can('admin') ? (
          <section className="card" aria-labelledby="demo-heading">
            <h2 id="demo-heading">{t('home.demoTitle')}</h2>
            <p>{t('home.demoText')}</p>
            <div className="actions">
              <button type="button" onClick={loadDemo} disabled={busy}>
                {hasDemo ? t('home.reloadDemo') : t('home.loadDemo')}
              </button>
              {hasDemo ? (
                <button type="button" className="button-secondary" onClick={removeDemo} disabled={busy}>
                  {t('home.removeDemo')}
                </button>
              ) : null}
            </div>
            {busy ? <p role="status">{t('home.demoBusy')}</p> : null}
          </section>
        ) : null}

        {can('work') ? (
          <section className="card" aria-labelledby="start-heading">
            <h2 id="start-heading">{t('home.startTitle')}</h2>
            <ol className="steps">
              <li>
                <a href={paths.datasets()}>{t('home.step1')}</a> {t('home.step1Text')}
              </li>
              <li>
                <a href={paths.endpoints()}>{t('home.step2')}</a> {t('home.step2Text')}
              </li>
              <li>
                <a href={paths.newRun()}>{t('home.step3')}</a> {t('home.step3Text')}
              </li>
              <li>
                <a href={paths.compare()}>{t('home.step4')}</a> {t('home.step4Text')}
              </li>
            </ol>
          </section>
        ) : null}
      </div>

      {data.data ? (
        <>
          <dl className="stats">
            <div>
              <dt>{t('nav.datasets')}</dt>
              <dd>{integer(data.data.datasets.length, language)}</dd>
            </div>
            <div>
              <dt>{t('nav.endpoints')}</dt>
              <dd>{integer(data.data.endpoints.length, language)}</dd>
            </div>
            <div>
              <dt>{t('nav.runs')}</dt>
              <dd>{integer(data.data.runs.length, language)}</dd>
            </div>
          </dl>
          <section aria-labelledby="latest-heading">
            <h2 id="latest-heading">{t('home.latestRuns')}</h2>
            {data.data.runs.length ? <RunTable runs={data.data.runs.slice(0, 5)} caption={t('home.latestRuns')} /> : <p className="empty">{t('runs.none')}</p>}
          </section>
        </>
      ) : data.loading ? (
        <Loading />
      ) : null}
    </>
  );
}
