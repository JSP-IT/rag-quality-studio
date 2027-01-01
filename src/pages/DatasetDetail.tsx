import { useState, type FormEvent } from 'react';
import { kindLabel, reportText } from '../../server/src/reports/labels.ts';
import { api, links, type Dataset, type Language, type Question, type QuestionBody } from '../api';
import { QuestionForm } from '../components/QuestionForm';
import { Badge, Checkbox, Empty, ErrorNotice, Field, Loading, Notice, PageHeader, readFile, useAppState, useCan, useCanDelete, useLoad, useToast } from '../components/ui';
import { dateTime } from '../format';
import { useI18n } from '../i18n';
import { navigate, paths } from '../router';

export function DatasetDetail({ id }: { id: string }) {
  const { t } = useI18n();
  const data = useLoad(async () => {
    const [dataset, questions] = await Promise.all([api.dataset(id), api.questions(id)]);
    return { dataset, questions };
  }, [id]);

  if (!data.data) {
    return (
      <>
        <h1>{t('datasets.title')}</h1>
        {data.loading ? <Loading /> : <ErrorNotice error={data.error} />}
      </>
    );
  }
  return <DatasetView dataset={data.data.dataset} questions={data.data.questions} reload={data.reload} />;
}

function DatasetView({ dataset, questions, reload }: { dataset: Dataset; questions: Question[]; reload: () => void }) {
  const { t, language } = useI18n();
  const toast = useToast();
  const mayWork = useCan()('work');
  const mayDelete = useCanDelete(dataset);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  async function saveQuestion(question: Question | null, body: QuestionBody) {
    if (question) await api.updateQuestion(question.id, body, question.version);
    else await api.createQuestion(dataset.id, body);
    toast(t('common.saved'));
    setEditing(null);
    reload();
  }

  async function removeQuestion(question: Question) {
    if (!window.confirm(t('questions.deleteConfirm', { ref: question.ref || question.position }))) return;
    setError(null);
    try {
      await api.deleteQuestion(question.id, question.version);
      toast(t('common.deleted'));
      reload();
    } catch (err) {
      setError(err);
    }
  }

  async function importCsv(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      const result = await api.importQuestions(dataset.id, await readFile(file));
      toast(t('questions.imported', { count: result.imported }));
      reload();
    } catch (err) {
      setError(err);
    }
  }

  async function removeDataset() {
    if (!window.confirm(t('datasets.deleteConfirm', { name: dataset.name }))) return;
    setError(null);
    try {
      await api.deleteDataset(dataset.id, dataset.version);
      toast(t('common.deleted'));
      navigate(paths.datasets());
    } catch (err) {
      setError(err);
    }
  }

  return (
    <>
      <PageHeader
        title={
          <>
            {dataset.name} {dataset.demo ? <Badge tone="info">{t('common.demo')}</Badge> : null}
          </>
        }
        actions={
          <>
            {mayWork ? (
              <a className="button" href={paths.newRun(dataset.id)}>
                {t('datasets.run')}
              </a>
            ) : null}
            <a className="button button-secondary" href={links.datasetExport(dataset.id, 'json', language)} download>
              {t('datasets.exportJson')}
            </a>
            <a className="button button-secondary" href={links.datasetExport(dataset.id, 'csv', language)} download>
              {t('datasets.exportCsv')}
            </a>
          </>
        }
      >
        {dataset.description ? <p className="lead">{dataset.description}</p> : null}
        <p className="meta">
          <a href={paths.datasets()}>{t('datasets.back')}</a> · {t('common.updated')} {dateTime(dataset.updatedAt, language)}
        </p>
      </PageHeader>
      <ErrorNotice error={error} />

      <section aria-labelledby="questions-heading">
        <div className="section-header">
          <h2 id="questions-heading">{t('questions.title', { count: questions.length })}</h2>
          {mayWork ? (
            <div className="actions">
              <button type="button" onClick={() => setEditing('new')} disabled={editing === 'new'}>
                {t('questions.add')}
              </button>
              <label className="button button-secondary file-button">
                {t('questions.importCsv')}
                <input type="file" accept="text/csv,.csv" className="visually-hidden" onChange={(e) => void importCsv(e.target.files?.[0])} />
              </label>
            </div>
          ) : null}
        </div>
        {mayWork ? <p className="hint">{t('questions.csvHint')}</p> : null}
        {editing === 'new' ? <QuestionForm question={null} onSave={(body) => saveQuestion(null, body)} onCancel={() => setEditing(null)} /> : null}
        {questions.length ? (
          <div className="table-wrap">
            <table>
              <caption className="visually-hidden">{t('questions.caption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('questions.ref')}</th>
                  <th scope="col">{t('questions.text')}</th>
                  <th scope="col">{t('questions.kind')}</th>
                  <th scope="col">{t('questions.expected')}</th>
                  <th scope="col">{t('questions.tags')}</th>
                  {mayWork ? (
                    <th scope="col">
                      <span className="visually-hidden">{t('common.actions')}</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {questions.map((q) =>
                  editing === q.id ? (
                    <tr key={q.id}>
                      <td colSpan={6}>
                        <QuestionForm question={q} onSave={(body) => saveQuestion(q, body)} onCancel={() => setEditing(null)} />
                      </td>
                    </tr>
                  ) : (
                    <tr key={q.id}>
                      <td>
                        <code>{q.ref || '–'}</code>
                      </td>
                      <td>{q.text}</td>
                      <td>
                        <Badge tone={q.kind === 'abstain' ? 'warning' : 'neutral'}>{kindLabel(language, q.kind)}</Badge> {q.critical ? <Badge tone="info">{reportText(language, 'critical')}</Badge> : null}
                      </td>
                      <td>
                        {q.expectedSources.length ? (
                          <ul className="plain">
                            {q.expectedSources.map((s) => (
                              <li key={s.id}>
                                <code>{s.id}</code>
                                {s.grade > 1 ? <span className="sub-inline"> ({t('questions.gradeShort', { grade: s.grade })})</span> : null}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          '–'
                        )}
                      </td>
                      <td>{q.tags.join(', ') || '–'}</td>
                      {mayWork ? (
                        <td className="row-actions">
                          <button type="button" className="button-ghost" onClick={() => setEditing(q.id)} aria-label={t('questions.editLabel', { ref: q.ref || q.position })}>
                            {t('common.edit')}
                          </button>
                          <button
                            type="button"
                            className="button-ghost danger"
                            onClick={() => void removeQuestion(q)}
                            aria-label={t('questions.deleteLabel', { ref: q.ref || q.position })}
                          >
                            {t('common.delete')}
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>{mayWork ? t('questions.none') : t('questions.noneYet')}</Empty>
        )}
      </section>

      <DatasetSettings dataset={dataset} onSaved={reload} />

      {mayDelete ? (
        <section className="card danger-zone" aria-labelledby="delete-dataset">
          <h2 id="delete-dataset">{t('datasets.deleteTitle')}</h2>
          <p>{t('datasets.deleteText')}</p>
          <button type="button" className="button-danger" onClick={() => void removeDataset()}>
            {t('datasets.delete')}
          </button>
        </section>
      ) : null}
    </>
  );
}

function DatasetSettings({ dataset, onSaved }: { dataset: Dataset; onSaved: () => void }) {
  const { t, language } = useI18n();
  const { info } = useAppState();
  const mayWork = useCan()('work');
  const toast = useToast();
  const [name, setName] = useState(dataset.name);
  const [description, setDescription] = useState(dataset.description);
  const [datasetLanguage, setDatasetLanguage] = useState<Language>(dataset.language);
  const [pattern, setPattern] = useState(dataset.sourceIdPattern);
  const [judgeAuthorised, setJudgeAuthorised] = useState(dataset.judgeAuthorised);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.updateDataset(dataset.id, { name, description, language: datasetLanguage, sourceIdPattern: pattern, judgeAuthorised }, dataset.version);
      toast(t('common.saved'));
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card form" onSubmit={save} aria-labelledby="dataset-settings">
      <h2 id="dataset-settings">{t('datasets.settings')}</h2>
      <ErrorNotice error={error} />
      <fieldset className="plain-fieldset" disabled={!mayWork}>
        <Field label={t('datasets.name')}>{(id) => <input id={id} required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('datasets.description')}>
          {(id) => <textarea id={id} rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />}
        </Field>
        <div className="row">
          <Field label={t('datasets.language')} hint={t('datasets.languageHint')}>
            {(id, hint) => (
              <select id={id} aria-describedby={hint} value={datasetLanguage} onChange={(e) => setDatasetLanguage(e.target.value as Language)}>
                <option value="en">English</option>
                <option value="fi">Suomi</option>
              </select>
            )}
          </Field>
          <Field label={t('datasets.pattern')} hint={t('datasets.patternHint')}>
            {(id, hint) => <input id={id} aria-describedby={hint} className="mono" required maxLength={500} value={pattern} onChange={(e) => setPattern(e.target.value)} />}
          </Field>
        </div>
        {info.judgeEnabled ? (
          <fieldset>
            <legend>{t('judge.title')}</legend>
            <Checkbox label={t('datasets.judgeAuthorise')} hint={t('datasets.judgeAuthoriseHint')} checked={judgeAuthorised} onChange={setJudgeAuthorised} />
            {dataset.judgeAuthorised && dataset.judgeAuthorisedAt ? (
              <p className="hint">{t('datasets.judgeAuthorisedAt', { date: dateTime(dataset.judgeAuthorisedAt, language) })}</p>
            ) : null}
          </fieldset>
        ) : dataset.judgeAuthorised ? (
          <Notice>{t('datasets.judgeAuthorisedButOff')}</Notice>
        ) : null}
      </fieldset>
      {mayWork ? (
        <div className="actions">
          <button type="submit" disabled={busy}>
            {t('common.save')}
          </button>
        </div>
      ) : null}
    </form>
  );
}
