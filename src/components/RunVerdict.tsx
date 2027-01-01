import { useState, type FormEvent } from 'react';
import { hasCriteria } from '../../server/src/eval/gate.ts';
import { reportText } from '../../server/src/reports/labels.ts';
import { api, type Baseline, type CriteriaRecord, type Run, type RunResult } from '../api';
import { dateTime } from '../format';
import { useI18n } from '../i18n';
import { paths } from '../router';
import { CriteriaForm } from './CriteriaForm';
import { Badge, ErrorNotice, Field, useCan, useLoad, useToast } from './ui';
import { VerdictText } from './Verdict';

/** The verdict of a completed run, the approved baseline of its dataset and endpoint, and their criteria. */
export function RunVerdict({ run, results, reload }: { run: Run; results: RunResult[]; reload: () => void }) {
  const { t, language } = useI18n();
  const toast = useToast();
  const mayWork = useCan()('work');
  const [error, setError] = useState<unknown>(null);
  const { datasetId, endpointId } = run;
  const pair = useLoad(async () => {
    if (!endpointId) return null;
    const [criteria, baselines] = await Promise.all([api.criteria(datasetId, endpointId), api.baselines(datasetId, endpointId)]);
    return { criteria, baselines };
  }, [datasetId, endpointId]);

  async function act(action: () => Promise<unknown>, done: string) {
    setError(null);
    try {
      await action();
      toast(done);
      reload();
      pair.reload();
    } catch (err) {
      setError(err);
    }
  }

  const { verdict, acceptance } = run;
  const against = verdict.baseline?.runId;
  const mayJudge = mayWork && verdict.status === 'not_judged' && pair.data && hasCriteria(pair.data.criteria.criteria);
  return (
    <>
      <ErrorNotice error={error ?? pair.error} />
      <section className="card" aria-labelledby="sec-verdict">
        <h2 id="sec-verdict">{reportText(language, 'verdict')}</h2>
        <VerdictText verdict={verdict} acceptance={acceptance} refs={new Map(results.map((r) => [r.questionId, r.ref || String(r.position)]))}>
          {against && against !== run.id ? (
            <p>
              <a href={paths.compare(against, run.id)}>{t('verdict.compare')}</a>
            </p>
          ) : null}
        </VerdictText>
        {mayJudge ? (
          <button type="button" className="button-secondary" onClick={() => void act(() => api.judgeRun(run.id), t('verdict.judged'))}>
            {t('verdict.judge')}
          </button>
        ) : null}
        {mayWork && acceptance ? (
          <button type="button" className="button-secondary" onClick={() => void act(() => api.removeAcceptance(run.id), t('verdict.acceptanceRemoved'))}>
            {t('verdict.removeAcceptance')}
          </button>
        ) : null}
        {mayWork && verdict.status === 'failed' && !acceptance ? (
          <CommentForm open={t('verdict.accept')} hint={t('verdict.acceptHint')} onSend={(comment) => act(() => api.acceptRun(run.id, comment), t('verdict.acceptedDone'))} />
        ) : null}
      </section>
      {pair.data ? <PairSections run={run} criteria={pair.data.criteria} baselines={pair.data.baselines} mayWork={mayWork} act={act} reload={pair.reload} /> : null}
    </>
  );
}

interface PairProps {
  run: Run;
  criteria: CriteriaRecord;
  baselines: Baseline[];
  mayWork: boolean;
  act: (action: () => Promise<unknown>, done: string) => Promise<void>;
  reload: () => void;
}

function PairSections({ run, criteria, baselines, mayWork, act, reload }: PairProps) {
  const { t, language } = useI18n();
  const current = baselines.find((b) => b.current);
  const earlier = baselines.filter((b) => !b.current);
  const someone = reportText(language, 'someone');
  const describe = (b: Baseline) => (
    <>
      {b.runId && b.runId !== run.id ? <a href={paths.run(b.runId)}>{b.runLabel || run.endpoint.name}</a> : <strong>{b.runLabel || run.endpoint.name}</strong>}
      {' – '}
      {t('baseline.approvedBy', { name: b.approvedBy.name || someone, date: dateTime(b.approvedAt, language), comment: b.comment })}
      {b.endedAt ? ` ${t('baseline.ended', { name: b.endedBy?.name || someone, date: dateTime(b.endedAt, language) })}` : null}
    </>
  );

  function takeAway(b: Baseline) {
    if (window.confirm(t('baseline.removeConfirm'))) void act(() => api.removeBaseline(b.id), t('baseline.removed'));
  }

  return (
    <>
      <section className="card" aria-labelledby="sec-baseline">
        <h2 id="sec-baseline">{t('baseline.title')}</h2>
        <p className="hint">{t('baseline.hint')}</p>
        {current?.runId === run.id ? (
          <p>
            <Badge tone="info">{t('baseline.thisRun')}</Badge>
          </p>
        ) : null}
        <p>{current ? describe(current) : t('baseline.none')}</p>
        {mayWork && current?.runId === run.id ? (
          <button type="button" className="button-secondary" onClick={() => takeAway(current)}>
            {t('baseline.remove')}
          </button>
        ) : null}
        {mayWork && current?.runId !== run.id ? (
          <CommentForm open={t('baseline.approve')} hint={t('baseline.approveHint')} onSend={(comment) => act(() => api.approveBaseline(run.id, comment), t('baseline.approved'))} />
        ) : null}
        {earlier.length ? (
          <details>
            <summary>{t('baseline.history', { count: earlier.length })}</summary>
            <ul>
              {earlier.map((b) => (
                <li key={b.id}>{describe(b)}</li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>
      <section className="card" aria-labelledby="sec-criteria">
        <h2 id="sec-criteria">{t('criteria.title')}</h2>
        <p>{t(hasCriteria(criteria.criteria) ? 'criteria.some' : 'criteria.none', { dataset: run.datasetName, endpoint: run.endpoint.name })}</p>
        <details>
          <summary>{t(mayWork ? 'criteria.change' : 'criteria.show')}</summary>
          <CriteriaForm key={criteria.version} record={criteria} kValues={run.kValues} mayChange={mayWork} onSaved={reload} />
        </details>
      </section>
    </>
  );
}

/** A decision that needs a comment: a button that opens the field for it. */
function CommentForm({ open, hint, onSend }: { open: string; hint: string; onSend: (comment: string) => Promise<void> }) {
  const { t } = useI18n();
  const [shown, setShown] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  if (!shown) {
    return (
      <button type="button" className="button-secondary" onClick={() => setShown(true)}>
        {open}
      </button>
    );
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    await onSend(comment);
    setBusy(false);
  }
  return (
    <form className="form" aria-label={open} onSubmit={submit}>
      <Field label={t('verdict.comment')} hint={hint}>
        {/* The person has just asked for this field. */}
        {(id, describedBy) => <textarea id={id} aria-describedby={describedBy} autoFocus required rows={2} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />}
      </Field>
      <div className="actions">
        <button type="submit" disabled={busy}>
          {open}
        </button>
        <button type="button" className="button-secondary" onClick={() => setShown(false)}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}
