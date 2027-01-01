import { useState, type FormEvent } from 'react';
import type { ExpectedSource, Question, QuestionBody, QuestionKind } from '../api';
import { useI18n } from '../i18n';
import { Checkbox, ErrorNotice, Field } from './ui';

interface Props {
  question: Question | null;
  onSave: (body: QuestionBody) => Promise<void>;
  onCancel: () => void;
}

/** Adds or edits a question: an answerable question lists its expected sources, an abstention question has none. */
export function QuestionForm({ question, onSave, onCancel }: Props) {
  const { t } = useI18n();
  const [ref, setRef] = useState(question?.ref ?? '');
  const [text, setText] = useState(question?.text ?? '');
  const [kind, setKind] = useState<QuestionKind>(question?.kind ?? 'answerable');
  const [sources, setSources] = useState<ExpectedSource[]>(question?.expectedSources.length ? question.expectedSources : [{ id: '', grade: 1 }]);
  const [referenceAnswer, setReferenceAnswer] = useState(question?.referenceAnswer ?? '');
  const [tags, setTags] = useState((question?.tags ?? []).join(', '));
  const [notes, setNotes] = useState(question?.notes ?? '');
  const [critical, setCritical] = useState(question?.critical ?? false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const setSource = (index: number, change: Partial<ExpectedSource>) => setSources((list) => list.map((s, i) => (i === index ? { ...s, ...change } : s)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSave({
        ref: ref.trim(),
        text,
        kind,
        expectedSources: kind === 'answerable' ? sources.filter((s) => s.id.trim() !== '').map((s) => ({ id: s.id.trim(), grade: s.grade })) : [],
        referenceAnswer,
        tags: tags
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
        notes,
        critical,
      });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  const headingId = question ? `edit-${question.id}` : 'new-question';
  return (
    <form className="card form" onSubmit={submit} aria-labelledby={headingId}>
      <h3 id={headingId}>{question ? t('questions.edit', { ref: question.ref || question.position }) : t('questions.add')}</h3>
      <ErrorNotice error={error} />
      <div className="row">
        <Field label={t('questions.ref')} hint={t('questions.refHint')} className="narrow">
          {(id, hint) => <input id={id} aria-describedby={hint} maxLength={80} pattern="[A-Za-z0-9_.:\-]*" value={ref} onChange={(e) => setRef(e.target.value)} />}
        </Field>
        <Field label={t('questions.kind')}>
          {(id) => (
            <select id={id} value={kind} onChange={(e) => setKind(e.target.value as QuestionKind)}>
              <option value="answerable">{t('kind.answerable')}</option>
              <option value="abstain">{t('kind.abstain')}</option>
            </select>
          )}
        </Field>
      </div>
      <Field label={t('questions.text')}>{(id) => <textarea id={id} required rows={2} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />}</Field>

      {kind === 'answerable' ? (
        <fieldset>
          <legend>{t('questions.expected')}</legend>
          <p className="hint">{t('questions.expectedHint')}</p>
          {sources.map((source, index) => (
            <div className="row source-row" key={index}>
              <Field label={t('questions.sourceId', { n: index + 1 })}>
                {(id) => <input id={id} maxLength={500} value={source.id} onChange={(e) => setSource(index, { id: e.target.value })} />}
              </Field>
              <Field label={t('questions.grade')} className="narrow">
                {(id) => (
                  <select id={id} value={source.grade} onChange={(e) => setSource(index, { grade: Number(e.target.value) })}>
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                    <option value={3}>3</option>
                  </select>
                )}
              </Field>
              <button
                type="button"
                className="button-ghost"
                onClick={() => setSources((list) => (list.length > 1 ? list.filter((_, i) => i !== index) : [{ id: '', grade: 1 }]))}
                aria-label={t('questions.removeSource', { n: index + 1 })}
              >
                {t('common.remove')}
              </button>
            </div>
          ))}
          <button type="button" className="button-secondary" onClick={() => setSources((list) => [...list, { id: '', grade: 1 }])}>
            {t('questions.addSource')}
          </button>
        </fieldset>
      ) : (
        <p className="hint">{t('questions.abstainHint')}</p>
      )}

      <Field label={t('questions.referenceAnswer')} hint={t('questions.referenceAnswerHint')}>
        {(id, hint) => <textarea id={id} aria-describedby={hint} rows={2} maxLength={10000} value={referenceAnswer} onChange={(e) => setReferenceAnswer(e.target.value)} />}
      </Field>
      <div className="row">
        <Field label={t('questions.tags')} hint={t('questions.tagsHint')}>
          {(id, hint) => <input id={id} aria-describedby={hint} value={tags} onChange={(e) => setTags(e.target.value)} />}
        </Field>
        <Field label={t('questions.notes')}>{(id) => <input id={id} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
      </div>
      <Checkbox label={t('questions.critical')} hint={t('questions.criticalHint')} checked={critical} onChange={setCritical} />
      <div className="actions">
        <button type="submit" disabled={busy}>
          {t('common.save')}
        </button>
        <button type="button" className="button-secondary" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}
