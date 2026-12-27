import { useEffect, useState, type FormEvent } from 'react';
import { api, links, type Language } from '../api';
import { SetupForm } from '../components/SetupForm';
import { ErrorNotice, Field, Notice, useAppState } from '../components/ui';
import { useI18n } from '../i18n';

/**
 * Shown to callers who are not signed in: making the first administrator, the administrator token, email and password, or
 * single sign-on.
 */
export function SignIn() {
  const { t, language } = useI18n();
  const { info, setLanguage } = useAppState();

  useEffect(() => {
    document.title = `${t('auth.signIn')} – ${t('app.name')}`;
  }, [t]);

  // With no other way in there is nothing to ask. The server says when, so that this never becomes a loop.
  const straight = info.ssoAuto;
  useEffect(() => {
    if (straight) window.location.replace(links.singleSignOn(language));
  }, [straight, language]);

  return (
    <main className="signin" id="main">
      <div>
        <p className="signin-brand">
          <img src="./favicon.svg" alt="" width="40" height="40" />
          <span>{t('app.name')}</span>
        </p>
        {info.signedOut ? <Notice>{t('auth.youSignedOut')}</Notice> : null}
        {info.sso ? (
          <section className="card form signin-sso" aria-label={t('auth.sso')}>
            {info.signIn === 'sso' ? <h1>{t('auth.signIn')}</h1> : null}
            <a className="button" href={links.singleSignOn(language)}>
              {info.sso.providerName ? t('auth.with', { name: info.sso.providerName }) : t('auth.withSso')}
            </a>
          </section>
        ) : null}
        {info.signIn === 'sso' ? null : info.signIn === 'setup' ? <SetupForm needsCode heading="h1" /> : <SignInForm byToken={info.signIn === 'token'} />}
        <Field label={t('settings.language')} className="signin-language">
          {(id) => (
            <select id={id} value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
              <option value="en">English</option>
              <option value="fi">Suomi</option>
            </select>
          )}
        </Field>
      </div>
    </main>
  );
}

function SignInForm({ byToken }: { byToken: boolean }) {
  const { t } = useI18n();
  const { reloadInfo } = useAppState();
  const [email, setEmail] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.signIn(byToken ? { token: secret } : { email, password: secret });
      reloadInfo();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card form" onSubmit={submit} aria-labelledby="signin-title">
      <h1 id="signin-title">{t('auth.signIn')}</h1>
      {byToken ? <p>{t('auth.intro')}</p> : null}
      <ErrorNotice error={error} />
      {byToken ? null : (
        <Field label={t('people.email')}>
          {(id) => <input id={id} type="email" autoComplete="username" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
      )}
      <Field label={byToken ? t('auth.token') : t('password.label')} hint={byToken ? undefined : t('auth.forgotten')}>
        {(id, hint) => (
          <input id={id} aria-describedby={hint} type="password" autoComplete="current-password" required value={secret} onChange={(e) => setSecret(e.target.value)} />
        )}
      </Field>
      <button type="submit" disabled={busy}>
        {t('auth.signIn')}
      </button>
    </form>
  );
}
