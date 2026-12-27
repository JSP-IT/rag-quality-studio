import { useState, type FormEvent } from 'react';
import { api, type AppInfo } from '../api';
import { NewPasswordFields, useNewPassword } from '../components/SetupForm';
import { ErrorNotice, Field, PageHeader, useAppState, useToast } from '../components/ui';
import { useI18n } from '../i18n';

/** The person's own account: who they are here, and the password. */
export function Account({ person }: { person: NonNullable<AppInfo['person']> }) {
  const { t } = useI18n();
  const { info } = useAppState();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const password = useNewPassword();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!password.valid) return setError(new Error(t('password.different')));
    setBusy(true);
    setError(null);
    try {
      await api.changeOwnPassword(current, password.password);
      setCurrent('');
      password.clear();
      toast(t('password.changed'));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title={t('account.title')} />
      <section className="card" aria-labelledby="account-who">
        <h2 id="account-who">{person.name}</h2>
        <dl className="pairs">
          <dt>{t('people.email')}</dt>
          <dd>{person.email}</dd>
          {info.sso && person.sso ? (
            <>
              <dt>{t('auth.signIn')}</dt>
              <dd>{info.sso.providerName ?? t('auth.sso')}</dd>
            </>
          ) : null}
          <dt>{t('people.role')}</dt>
          <dd>
            {t(`role.${person.role}`)}
            <div className="sub">{t(`role.${person.role}.text`)}</div>
          </dd>
        </dl>
      </section>
      {person.hasPassword ? (
        <form className="card form" onSubmit={save} aria-labelledby="account-password">
          <h2 id="account-password">{t('password.change')}</h2>
          <p>{t('password.changeText')}</p>
          <ErrorNotice error={error} />
          <Field label={t('password.current')}>
            {(id) => <input id={id} type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />}
          </Field>
          <NewPasswordFields value={password} />
          <div className="actions">
            <button type="submit" disabled={busy}>
              {t('password.change')}
            </button>
          </div>
        </form>
      ) : (
        <p>{t('account.noPassword')}</p>
      )}
    </>
  );
}
