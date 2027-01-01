import { reportText } from '../../server/src/reports/labels.ts';
import type { Run, RunStatus } from '../api';
import { atLargestK, dateTime, integer, metric } from '../format';
import { useI18n, type MessageKey } from '../i18n';
import { paths } from '../router';
import { Badge } from './ui';
import { VerdictBadge } from './Verdict';

export const STATUS_TONE: Record<RunStatus, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  queued: 'neutral',
  running: 'info',
  completed: 'success',
  failed: 'danger',
  cancelled: 'warning',
};

export function RunStatusBadge({ status }: { status: RunStatus }) {
  const { t } = useI18n();
  return <Badge tone={STATUS_TONE[status]}>{t(`runStatus.${status}` as MessageKey)}</Badge>;
}

export function runName(run: Run): string {
  return run.label || run.endpoint.name;
}

interface Props {
  runs: Run[];
  /** Selection for comparisons: the chosen run ids, in the order chosen. */
  selected?: string[];
  onToggle?: (run: Run) => void;
  caption: string;
}

/** A list of runs with their headline figures; retrieval, citations and abstention stay in separate columns. */
export function RunTable({ runs, selected, onToggle, caption }: Props) {
  const { t, language } = useI18n();
  return (
    <div className="table-wrap">
      <table>
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {onToggle ? <th scope="col">{t('runs.select')}</th> : null}
            <th scope="col">{t('runs.run')}</th>
            <th scope="col">{t('runs.dataset')}</th>
            <th scope="col">{t('runs.status')}</th>
            <th scope="col">{reportText(language, 'verdict')}</th>
            <th scope="col" className="num">
              MRR
            </th>
            <th scope="col" className="num">
              {t('runs.recallAtK')}
            </th>
            <th scope="col" className="num">
              {t('runs.citationIssues')}
            </th>
            <th scope="col" className="num">
              {t('runs.abstentionAccuracy')}
            </th>
            <th scope="col" className="num">
              {t('runs.errors')}
            </th>
            <th scope="col">{t('runs.created')}</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => {
            const s = run.summary;
            const k = run.kValues[run.kValues.length - 1];
            const finished = run.status === 'completed' || run.status === 'cancelled';
            return (
              <tr key={run.id}>
                {onToggle ? (
                  <td>
                    <input
                      type="checkbox"
                      aria-label={t('runs.selectRun', { name: runName(run) })}
                      checked={selected?.includes(run.id) ?? false}
                      disabled={!finished}
                      onChange={() => onToggle(run)}
                    />
                  </td>
                ) : null}
                <td>
                  <a href={paths.run(run.id)}>{runName(run)}</a>
                  {run.label && run.label !== run.endpoint.name ? <div className="sub">{run.endpoint.name}</div> : null}
                  {run.approvedBaseline ? (
                    <div>
                      <Badge tone="info">{t('baseline.title')}</Badge>
                    </div>
                  ) : null}
                </td>
                <td>{run.datasetName}</td>
                <td>
                  <RunStatusBadge status={run.status} />
                  {run.status === 'running' || run.status === 'queued' ? (
                    <div className="sub">
                      {run.progress.done}/{run.progress.total}
                    </div>
                  ) : null}
                </td>
                <td>
                  {run.status !== 'completed' || run.verdict.reason === 'no_criteria' ? '–' : <VerdictBadge status={run.verdict.status} />}
                  {run.acceptance ? <div className="sub">{t('runs.accepted')}</div> : null}
                </td>
                <td className="num">{metric(s?.retrieval.mrr, language)}</td>
                <td className="num">
                  {metric(atLargestK(s?.retrieval.meanRecall, run.kValues), language)}
                  {s ? <span className="sub-inline"> @{k}</span> : null}
                </td>
                <td className="num">{integer(s?.citations.questionsWithIssues, language)}</td>
                <td className="num">{metric(s?.abstention.accuracy, language)}</td>
                <td className="num">{integer(s?.errors, language)}</td>
                <td>{dateTime(run.createdAt, language)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
