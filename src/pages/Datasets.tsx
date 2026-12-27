import { useState, type FormEvent } from 'react';
import { api, type Language } from '../api';
import { Badge, Empty, ErrorNotice, Field, Loading, PageHeader, readFile, useCan, useLoad, useToast } from '../components/ui';
import { dateTime, integer } from '../format';
import { useI18n } from '../i18n';
import { navigate, paths } from '../router';

export function Datasets() {
  const { t, language } = useI18n();
  const toast = useToast();
  const mayWork = useCan()('work');
  const list = useLoad(() => api.datasets(), []);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [datasetLanguage, setDatasetLanguage] = useState<Language>(language);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const dataset = await api.createDataset({ name, description, language: datasetLanguage });
      toast(t('common.created'));
      navigate(paths.dataset(dataset.id));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function importFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      const text = await readFile(file);
      let document: unknown;
      try {
        document = JSON.parse(text);
      } catch {
        throw new Error(t('datasets.importNotJson'));
      }
      const dataset = await api.importDataset(document);
      toast(t('datasets.imported', { count: dataset.questionCount }));
      navigate(paths.dataset(dataset.id));
    } catch (err) {
      setError(err);
    }
  }

  return (
    <>
      <PageHeader
        title={t('datasets.title')}
        actions={
          mayWork ? (
            <>
              <button type="button" onClick={() => setCreating((v) => !v)} aria-expanded={creating}>
                {t('datasets.new')}
              </button>
              <label className="button button-secondary file-button">
                {t('datasets.import')}
                <input type="file" accept="application/json,.json" className="visually-hidden" onChange={(e) => void importFile(e.target.files?.[0])} />
              </label>
            </>
          ) : null
        }
      >
        <p className="lead">{t('datasets.intro')}</p>
      </PageHeader>
      <ErrorNotice error={error ?? list.error} />

      {creating ? (
        <form className="card form" onSubmit={create} aria-labelledby="new-dataset">
          <h2 id="new-dataset">{t('datasets.new')}</h2>
          <Field label={t('datasets.name')}>{(id) => <input id={id} required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label={t('datasets.description')}>
            {(id) => <textarea id={id} rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />}
          </Field>
          <Field label={t('datasets.language')} hint={t('datasets.languageHint')}>
            {(id, hint) => (
              <select id={id} aria-describedby={hint} value={datasetLanguage} onChange={(e) => setDatasetLanguage(e.target.value as Language)}>
                <option value="en">English</option>
                <option value="fi">Suomi</option>
              </select>
            )}
          </Field>
          <div className="actions">
            <button type="submit" disabled={busy}>
              {t('common.create')}
            </button>
            <button type="button" className="button-secondary" onClick={() => setCreating(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      ) : null}

      {list.data ? (
        list.data.length ? (
          <div className="table-wrap">
            <table>
              <caption className="visually-hidden">{t('datasets.title')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('datasets.name')}</th>
                  <th scope="col">{t('datasets.language')}</th>
                  <th scope="col" className="num">
                    {t('datasets.questions')}
                  </th>
                  <th scope="col">{t('common.updated')}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <a href={paths.dataset(d.id)}>{d.name}</a> {d.demo ? <Badge tone="info">{t('common.demo')}</Badge> : null}
                      {d.description ? <div className="sub">{d.description}</div> : null}
                    </td>
                    <td>{d.language === 'fi' ? 'Suomi' : 'English'}</td>
                    <td className="num">{integer(d.questionCount, language)}</td>
                    <td>{dateTime(d.updatedAt, language)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>{mayWork ? t('datasets.none') : t('datasets.noneYet')}</Empty>
        )
      ) : list.loading ? (
        <Loading />
      ) : null}
    </>
  );
}
