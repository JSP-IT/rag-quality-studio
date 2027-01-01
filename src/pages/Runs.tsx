import { useEffect, useState } from 'react';
import { failedLatest } from '../../server/src/domain/pairs.ts';
import { api, type Run } from '../api';
import { RunTable } from '../components/RunTable';
import { Empty, ErrorNotice, Loading, Notice, PageHeader, useCan, useLoad } from '../components/ui';
import { useI18n } from '../i18n';
import { navigate, paths, type RunFilter } from '../router';

/** The filter is in the address, so that a link can open the page with it. */
export function Runs({ show }: { show: RunFilter }) {
  const { t } = useI18n();
  const mayWork = useCan()('work');
  const list = useLoad(() => api.runs(), []);
  const [selected, setSelected] = useState<string[]>([]);
  const runs = list.data ?? [];
  const inProgress = runs.filter((r) => r.status === 'queued' || r.status === 'running');
  const active = inProgress.length > 0;
  const filters = { all: runs, running: inProgress, failed: failedLatest(runs) };

  // Refresh while runs are in progress.
  const { reload } = list;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(reload, 1500);
    return () => window.clearInterval(timer);
  }, [active, reload]);

  function toggle(run: Run) {
    setSelected((s) => (s.includes(run.id) ? s.filter((x) => x !== run.id) : [...s, run.id].slice(-2)));
  }

  const chosen = selected.map((id) => runs.find((r) => r.id === id)).filter((r): r is Run => Boolean(r));
  const sameDataset = chosen.length === 2 && chosen[0]!.datasetId === chosen[1]!.datasetId;
  // The older run is the baseline.
  const [baseline, candidate] = [...chosen].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  return (
    <>
      <PageHeader
        title={t('runs.title')}
        actions={
          <>
            {mayWork ? (
              <a className="button" href={paths.newRun()}>
                {t('runs.new')}
              </a>
            ) : null}
            <button type="button" className="button-secondary" disabled={!sameDataset} onClick={() => navigate(paths.compare(baseline!.id, candidate!.id))}>
              {t('runs.compareSelected')}
            </button>
          </>
        }
      >
        <p className="lead">{t('runs.intro')}</p>
      </PageHeader>
      <ErrorNotice error={list.error} />
      {chosen.length === 2 && !sameDataset ? <Notice tone="warning">{t('runs.differentDatasets')}</Notice> : null}
      {list.data ? (
        runs.length ? (
          <>
            <div className="segmented" role="group" aria-label={t('run.filter')}>
              {(['all', 'running', 'failed'] as const).map((key) => (
                <button type="button" key={key} aria-pressed={show === key} onClick={() => navigate(paths.runs(key))}>
                  {t(`runs.show.${key}`, { count: filters[key].length })}
                </button>
              ))}
            </div>
            {show === 'failed' ? <p className="hint">{t('runs.failedHint')}</p> : null}
            {filters[show].length ? <RunTable runs={filters[show]} selected={selected} onToggle={toggle} caption={t('runs.title')} /> : <Empty>{t('runs.noneShown')}</Empty>}
          </>
        ) : (
          <Empty>{t('runs.none')}</Empty>
        )
      ) : list.loading ? (
        <Loading />
      ) : null}
    </>
  );
}
