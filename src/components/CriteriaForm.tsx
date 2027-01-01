import { useState, type FormEvent } from 'react';
import { metricLabel } from '../../server/src/reports/labels.ts';
import { api, type Criteria, type CriteriaRecord } from '../api';
import { useI18n, type MessageKey } from '../i18n';
import { Checkbox, ErrorNotice, Field, useToast } from './ui';

const METRICS = [
  { key: 'recall', label: 'recall@1' },
  { key: 'hitRate', label: 'hit@1' },
  { key: 'mrr', label: 'mrr' },
  { key: 'citationPrecision', label: 'citations.citationPrecision' },
  { key: 'retrievedSupportRate', label: 'citations.retrievedSupportRate' },
] as const;

const shown = (v: number | null) => (v === null ? '' : String(v));
const read = (v: string) => (v.trim() === '' ? null : Number(v));

interface Props {
  record: CriteriaRecord;
  kValues: number[];
  mayChange: boolean;
  onSaved: () => void;
}

/** The acceptance criteria of a dataset and an endpoint. Every one is optional; who may not change them sees them. */
export function CriteriaForm({ record, kValues, mayChange, onSaved }: Props) {
  const { t, language } = useI18n();
  const toast = useToast();
  const c = record.criteria;
  const [k, setK] = useState(shown(c.k));
  const [limits, setLimits] = useState(() => Object.fromEntries(METRICS.map(({ key }) => [key, [shown(c[key].min), shown(c[key].maxDecreasePoints)]])) as Record<(typeof METRICS)[number]['key'], [string, string]>);
  const [failed, setFailed] = useState<[string, string]>([shown(c.errorRate.max), shown(c.errorRate.maxIncreasePoints)]);
  const [maxRegressed, setMaxRegressed] = useState(shown(c.maxRegressed));
  const [critical, setCritical] = useState(c.criticalQuestions);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const ks = [...new Set([...kValues, ...(c.k === null ? [] : [c.k])])].sort((a, b) => a - b);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const limit = (key: (typeof METRICS)[number]['key']) => ({ min: read(limits[key][0]), maxDecreasePoints: read(limits[key][1]) });
    const input: Criteria = {
      k: read(k),
      recall: limit('recall'),
      hitRate: limit('hitRate'),
      mrr: limit('mrr'),
      citationPrecision: limit('citationPrecision'),
      retrievedSupportRate: limit('retrievedSupportRate'),
      errorRate: { max: read(failed[0]), maxIncreasePoints: read(failed[1]) },
      maxRegressed: read(maxRegressed),
      criticalQuestions: critical,
    };
    try {
      await api.setCriteria(record.datasetId, record.endpointId, input, record.version);
      toast(t('common.saved'));
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  /** Two limits of one figure: of the figure itself (0–1) and of its change from the baseline (percentage points). */
  const row = (name: string, values: [string, string], set: (v: [string, string]) => void, texts: [MessageKey, MessageKey]) => (
    <div className="row" role="group" aria-label={name} key={name}>
      {texts.map((text, i) => (
        <Field key={text} label={t(text, { metric: name })}>
          {(id) => (
            <input
              id={id}
              type="number"
              min={0}
              max={i === 0 ? 1 : 100}
              step="any"
              value={values[i]}
              onChange={(e) => set(i === 0 ? [e.target.value, values[1]] : [values[0], e.target.value])}
            />
          )}
        </Field>
      ))}
    </div>
  );

  return (
    <form className="form" onSubmit={submit} aria-label={t('criteria.title')}>
      <ErrorNotice error={error} />
      <p className="hint">{t('criteria.hint')}</p>
      <fieldset className="plain-fieldset" disabled={!mayChange}>
        <Field label={t('criteria.k')} hint={t('criteria.kHint')} className="narrow">
          {(id, hint) => (
            <select id={id} aria-describedby={hint} value={k} onChange={(e) => setK(e.target.value)}>
              <option value="">{t('criteria.kLargest')}</option>
              {ks.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          )}
        </Field>
        {METRICS.map(({ key, label }) =>
          row(metricLabel(language, label).replace(/@1$/, '@k'), limits[key], (v) => setLimits((all) => ({ ...all, [key]: v })), ['criteria.min', 'criteria.maxDecrease']),
        )}
        {row(metricLabel(language, 'errorRate'), failed, setFailed, ['criteria.max', 'criteria.maxIncrease'])}
        <Field label={t('criteria.maxRegressed')}>{(id) => <input id={id} type="number" min={0} step={1} value={maxRegressed} onChange={(e) => setMaxRegressed(e.target.value)} />}</Field>
        <Checkbox label={t('criteria.critical')} hint={t('criteria.criticalHint')} checked={critical} onChange={setCritical} disabled={!mayChange} />
      </fieldset>
      {mayChange ? (
        <div className="actions">
          <button type="submit" disabled={busy}>
            {t('criteria.save')}
          </button>
        </div>
      ) : null}
    </form>
  );
}
