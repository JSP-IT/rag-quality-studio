import type { ReactNode } from 'react';
import { reportText } from '../../server/src/reports/labels.ts';
import { checkText, verdictLabel } from '../../server/src/reports/verdict.ts';
import type { Acceptance, Verdict, VerdictCheck, VerdictStatus } from '../api';
import { dateTime } from '../format';
import { useI18n } from '../i18n';
import { Badge } from './ui';

const TONE: Record<VerdictStatus, 'success' | 'danger' | 'neutral'> = { passed: 'success', failed: 'danger', not_judged: 'neutral' };

export function VerdictBadge({ status }: { status: VerdictStatus }) {
  const { language } = useI18n();
  return <Badge tone={TONE[status]}>{verdictLabel(language, status)}</Badge>;
}

interface Props {
  verdict: Verdict;
  acceptance: Acceptance | null;
  /** The references of the questions by their ids. */
  refs: Map<string, string>;
  children?: ReactNode;
}

/** The verdict of a run and its reasons in words, the same as in the reports. */
export function VerdictText({ verdict: v, acceptance: a, refs, children }: Props) {
  const { language } = useI18n();
  const list = (title: 'notMet' | 'notChecked' | 'metCriteria', checks: VerdictCheck[]) =>
    checks.length ? (
      <>
        <h3>{reportText(language, title)}</h3>
        <ul>
          {checks.map((c) => (
            <li key={`${c.criterion}-${c.metric ?? ''}`}>
              {checkText(language, c)} {c.questionIds.length ? <code>{c.questionIds.map((id) => refs.get(id) || id).join(', ')}</code> : null}
            </li>
          ))}
        </ul>
      </>
    ) : null;
  return (
    <>
      <p>
        <VerdictBadge status={v.status} /> {v.reason ? reportText(language, v.reason) : null}
      </p>
      <p className="hint">{reportText(language, 'verdictNote')}</p>
      {a ? (
        <p>
          <Badge tone="warning">{reportText(language, 'accepted')}</Badge>
          <br />
          {reportText(language, 'acceptedText', { name: a.acceptedBy.name || reportText(language, 'someone'), date: dateTime(a.acceptedAt, language), comment: a.comment })}
        </p>
      ) : null}
      {list('notMet', v.reasons.filter((c) => c.result === 'not_met'))}
      {list('notChecked', v.reasons.filter((c) => c.result === 'not_checked'))}
      {list('metCriteria', v.met)}
      {v.baseline ? <p>{reportText(language, 'againstBaseline', { name: v.baseline.runLabel || v.baseline.runId, date: dateTime(v.baseline.approvedAt, language) })}</p> : null}
      {v.judgedAt ? <p className="hint">{reportText(language, 'judgedText', { date: dateTime(v.judgedAt, language), version: v.appVersion ?? '–' })}</p> : null}
      {children}
    </>
  );
}
