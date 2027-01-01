import { useEffect, useState } from 'react';
import { api, type AuditEntry } from '../api';
import { Empty, ErrorNotice, Loading, PageHeader } from '../components/ui';
import { dateTime } from '../format';
import { useI18n, type MessageKey, type Translate } from '../i18n';
import { en } from '../i18n/en';

const known = (key: string): key is MessageKey => key in en;

/** What an entry tells besides who, what and when: levels, counts, names. */
export function detailText(entry: AuditEntry, t: Translate): string {
  const { from, to, ...rest } = entry.details;
  const named = (prefix: string, value: unknown) => (known(`${prefix}.${value}`) ? t(`${prefix}.${value}` as MessageKey) : String(value));
  const parts = from || to ? [`${named('role', from)} → ${named('role', to)}`] : [];
  for (const [key, value] of Object.entries(rest)) {
    const label = known(`audit.detail.${key}`) ? t(`audit.detail.${key}` as MessageKey) : key;
    const text =
      key === 'role' || key === 'method' || key === 'reason'
        ? named(key === 'role' ? 'role' : `audit.${key}`, value)
        : key === 'verdict'
          ? named('audit.verdict', value)
          : key === 'modelEvaluation'
            ? t(value === 'allowed' ? 'audit.allowed' : 'audit.notAllowed')
            : Array.isArray(value)
              ? value.map((v) => (entry.action === 'person.changed' ? named('audit.field', v) : v)).join(', ')
              : String(value);
    parts.push(`${label}: ${text}`);
  }
  return parts.join('; ');
}

function who(entry: AuditEntry, t: Translate): string {
  if (entry.actorKind === 'program') return t('audit.actor.program', { name: entry.actorName });
  return entry.actorKind === 'person' ? entry.actorName : t(`audit.actor.${entry.actorKind}`);
}

export function AuditLog() {
  const { t, language } = useI18n();
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);

  async function load(cursor: string | null) {
    setLoading(true);
    try {
      const page = await api.audit(cursor);
      setEntries((old) => (cursor ? [...old, ...page.items] : page.items));
      setNext(page.nextCursor);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => void load(null), []);

  return (
    <>
      <PageHeader
        title={t('audit.title')}
        actions={
          <button type="button" className="button-secondary" disabled={loading} onClick={() => void load(null)}>
            {t('audit.reload')}
          </button>
        }
      >
        <p className="lead">{t('audit.intro')}</p>
      </PageHeader>
      <ErrorNotice error={error} />
      {entries.length ? (
        <div className="table-wrap">
          <table>
            <caption className="visually-hidden">{t('audit.title')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('audit.when')}</th>
                <th scope="col">{t('audit.who')}</th>
                <th scope="col">{t('audit.what')}</th>
                <th scope="col">{t('audit.target')}</th>
                <th scope="col">{t('audit.details')}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="nowrap">{dateTime(e.at, language)}</td>
                  <td>
                    {who(e, t)}
                    {e.address ? <div className="sub">{e.address}</div> : null}
                  </td>
                  <td>{known(`audit.${e.action}`) ? t(`audit.${e.action}` as MessageKey) : <code>{e.action}</code>}</td>
                  <td>{e.targetName || '–'}</td>
                  <td>{detailText(e, t) || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : loading ? null : (
        <Empty>{t('audit.none')}</Empty>
      )}
      {loading ? <Loading /> : null}
      {next && !loading ? (
        <button type="button" className="button-secondary" onClick={() => void load(next)}>
          {t('audit.more')}
        </button>
      ) : null}
    </>
  );
}
