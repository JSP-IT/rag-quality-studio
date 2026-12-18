import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorNotice, Field, useAppState } from '../components/ui';
import { useI18n } from '../i18n';

/** Shown when the server requires the administrator token (ADMIN_TOKEN). */
export function SignIn() {
  const { t } = useI18n();
  const { reloadInfo } = useAppState();
  const [token, setToken] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.signIn(token);
      reloadInfo();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <main className="signin" id="main">
      <form className="card form" onSubmit={submit} aria-labelledby="signin-title">
        <img src="./favicon.svg" alt="" width="40" height="40" />
        <h1 id="signin-title">{t('app.name')}</h1>
        <p>{t('auth.intro')}</p>
        <ErrorNotice error={error} />
        <Field label={t('auth.token')}>
          {(id) => <input id={id} type="password" autoComplete="current-password" required value={token} onChange={(e) => setToken(e.target.value)} />}
        </Field>
        <button type="submit" disabled={busy}>
          {t('auth.signIn')}
        </button>
      </form>
    </main>
  );
}
