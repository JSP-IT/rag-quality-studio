import { Fragment, useState, type FormEvent } from 'react';
import { api, links, type Judge, type Language, type ServerSettings } from '../api';
import { ErrorNotice, Field, Notice, PageHeader, readFile, useAppState, useCan, useLoad, useToast } from '../components/ui';
import { integer } from '../format';
import { useI18n } from '../i18n';
import { THEMES, type Theme } from '../preferences';

export function Settings() {
  const { t } = useI18n();
  const { info, language, setLanguage, theme, setTheme } = useAppState();
  const can = useCan();
  return (
    <>
      <PageHeader title={t('settings.title')} />
      <section className="card form" aria-labelledby="set-language">
        <h2 id="set-language">{t('settings.appearance')}</h2>
        <Field label={t('settings.language')}>
          {(id) => (
            <select id={id} value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
              <option value="en">English</option>
              <option value="fi">Suomi</option>
            </select>
          )}
        </Field>
        <Field label={t('settings.theme')} hint={t('settings.themeHint')}>
          {(id, hint) => (
            <select id={id} aria-describedby={hint} value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
              {THEMES.map((v) => (
                <option key={v} value={v}>
                  {t(`theme.${v}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
      </section>
      {can('admin') ? <JudgeSettings /> : null}
      {can('admin') ? <Backup /> : null}
      {can('audit') ? <Server /> : null}
      <section className="card" aria-labelledby="set-about">
        <h2 id="set-about">{t('settings.about')}</h2>
        <dl className="pairs">
          <dt>{t('settings.version')}</dt>
          <dd>{info.version}</dd>
          <dt>{t('settings.installation')}</dt>
          <dd>
            <code>{info.installationId}</code>
          </dd>
          <dt>{t('settings.privateNetworks')}</dt>
          <dd>{info.allowPrivateNetworks ? t('settings.privateAllowed') : t('settings.privateBlocked')}</dd>
          <dt>{t('settings.credentials')}</dt>
          <dd>{info.secretsAvailable ? t('settings.credentialsOn') : t('settings.credentialsOff')}</dd>
          <dt>API</dt>
          <dd>
            <a href={links.openApi()}>{t('settings.openApi')}</a>
          </dd>
        </dl>
        <p className="hint">{t('common.disclaimer')}</p>
      </section>
    </>
  );
}

/** What the environment variables say, for administrators and auditors. Secrets are only set or not set. */
function Server() {
  const { t, language } = useI18n();
  const { data, error } = useLoad(() => api.serverSettings(), []);
  const yes = (value: boolean) => (value ? t('common.yes') : t('common.no'));
  const rows = (s: ServerSettings): [string, string][] => [
    ['PUBLIC_URL', s.publicUrl ?? '–'],
    ['ALLOWED_HOSTS', s.allowedHosts.join(', ') || '–'],
    ['TRUST_PROXY', yes(s.trustProxy)],
    ['COOKIE_SECURE', yes(s.cookieSecure)],
    ['ADMIN_TOKEN', s.adminTokenSet ? t('server.set') : t('server.notSet')],
    ['OIDC_ISSUER', s.oidcIssuer ?? '–'],
    ['AUTH_LOCAL_LOGIN', yes(s.localLogin)],
    ['SECRET_KEY', s.secretKeySet ? t('server.set') : t('server.notSet')],
    ['ALLOW_PRIVATE_NETWORKS', yes(s.allowPrivateNetworks)],
    ['ENDPOINT_ALLOW_LIST', s.endpointAllowList.join(', ') || '–'],
    ['MAX_TIMEOUT_MS', integer(s.maxTimeoutMs, language)],
    ['MAX_RESPONSE_BYTES', integer(s.maxResponseBytes, language)],
    ['JUDGE_ENABLED', yes(s.judgeEnabled)],
    ['SUMMARY_ORIGIN', s.summaryOrigin ?? '–'],
    ['AUDIT_RETENTION_DAYS', integer(s.auditRetentionDays, language)],
  ];
  return (
    <section className="card" aria-labelledby="set-server">
      <h2 id="set-server">{t('server.title')}</h2>
      <p>{t('server.intro')}</p>
      <ErrorNotice error={error} />
      {data ? (
        <dl className="pairs">
          {rows(data).map(([name, value]) => (
            <Fragment key={name}>
              <dt>
                <code>{name}</code>
              </dt>
              <dd>{value}</dd>
            </Fragment>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

function JudgeSettings() {
  const { t } = useI18n();
  const { info } = useAppState();
  const toast = useToast();
  const list = useLoad(() => (info.judgeEnabled ? api.judges() : Promise.resolve([] as Judge[])), [info.judgeEnabled]);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [model, setModel] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<unknown>(null);

  if (!info.judgeEnabled) {
    return (
      <section className="card subjective" aria-labelledby="set-judge">
        <h2 id="set-judge">{t('judge.title')}</h2>
        <p>{t('judge.off')}</p>
      </section>
    );
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const judge = await api.createJudge({ name, url, model, timeoutMs: 60000 });
      if (secret) await api.setJudgeSecret(judge.id, secret);
      setName('');
      setUrl('');
      setModel('');
      setSecret('');
      toast(t('common.created'));
      list.reload();
    } catch (err) {
      setError(err);
    }
  }

  async function remove(judge: Judge) {
    if (!window.confirm(t('judge.deleteConfirm', { name: judge.name }))) return;
    try {
      await api.deleteJudge(judge.id, judge.version);
      toast(t('common.deleted'));
      list.reload();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <section className="card subjective" aria-labelledby="set-judge">
      <h2 id="set-judge">{t('judge.title')}</h2>
      <p>{t('judge.intro')}</p>
      <ErrorNotice error={error ?? list.error} />
      {list.data?.length ? (
        <ul className="plain judge-list">
          {list.data.map((j) => (
            <li key={j.id}>
              <strong>{j.name}</strong> · <code>{j.model}</code> · <code className="break">{j.url}</code> ·{' '}
              {j.hasSecret ? t('endpoints.credentialStored') : t('endpoints.credentialNone')}{' '}
              <button type="button" className="button-ghost danger" onClick={() => void remove(j)} aria-label={t('judge.deleteLabel', { name: j.name })}>
                {t('common.delete')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">{t('judge.none')}</p>
      )}
      <form className="form" onSubmit={add} aria-labelledby="judge-add">
        <h3 id="judge-add">{t('judge.add')}</h3>
        <div className="row">
          <Field label={t('judge.name')}>{(id) => <input id={id} required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label={t('judge.model')}>{(id) => <input id={id} required maxLength={200} value={model} onChange={(e) => setModel(e.target.value)} />}</Field>
        </div>
        <Field label={t('judge.url')} hint={t('judge.urlHint')}>
          {(id, hint) => <input id={id} aria-describedby={hint} type="url" required className="mono" value={url} onChange={(e) => setUrl(e.target.value)} />}
        </Field>
        <Field label={t('credential.value')} hint={t('credential.hint')}>
          {(id, hint) => (
            <input
              id={id}
              aria-describedby={hint}
              type="password"
              autoComplete="off"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              disabled={!info.secretsAvailable}
            />
          )}
        </Field>
        {!info.secretsAvailable ? <Notice tone="warning">{t('credential.noKey')}</Notice> : null}
        <div className="actions">
          <button type="submit">{t('judge.add')}</button>
        </div>
      </form>
    </section>
  );
}

function Backup() {
  const { t } = useI18n();
  const { reloadInfo } = useAppState();
  const toast = useToast();
  const [error, setError] = useState<unknown>(null);

  async function importFile(file: File | undefined) {
    if (!file) return;
    if (!window.confirm(t('backup.importConfirm'))) return;
    setError(null);
    try {
      let document: unknown;
      try {
        document = JSON.parse(await readFile(file));
      } catch {
        throw new Error(t('datasets.importNotJson'));
      }
      await api.importInstallation(document);
      toast(t('backup.imported'));
      reloadInfo();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <section className="card" aria-labelledby="set-backup">
      <h2 id="set-backup">{t('backup.title')}</h2>
      <p>{t('backup.intro')}</p>
      <ErrorNotice error={error} />
      <div className="actions">
        <a className="button button-secondary" href={links.installationExport()} download>
          {t('backup.export')}
        </a>
        <label className="button button-secondary file-button">
          {t('backup.import')}
          <input type="file" accept="application/json,.json" className="visually-hidden" onChange={(e) => void importFile(e.target.files?.[0])} />
        </label>
      </div>
    </section>
  );
}
