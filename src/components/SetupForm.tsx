import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorNotice, Field, useAppState, useToast } from './ui';

export const MIN_PASSWORD = 10;

/** A new password, typed twice. `valid` tells whether the two are the same. */
export function useNewPassword() {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  return { password, setPassword, again, setAgain, valid: password === again, clear: () => (setPassword(''), setAgain('')) };
}

export function NewPasswordFields({ value }: { value: ReturnType<typeof useNewPassword> }) {
  const { t } = useI18n();
  return (
    <>
      <Field label={t('password.new')} hint={t('password.hint', { count: MIN_PASSWORD })}>
        {(id, hint) => (
          <input
            id={id}
            aria-describedby={hint}
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD}
            maxLength={200}
            value={value.password}
            onChange={(e) => value.setPassword(e.target.value)}
          />
        )}
      </Field>
      <Field label={t('password.again')}>
        {(id) => <input id={id} type="password" autoComplete="new-password" required maxLength={200} value={value.again} onChange={(e) => value.setAgain(e.target.value)} />}
      </Field>
    </>
  );
}

/** Makes the first administrator, after which everybody signs in. The administrator token replaces the setup code. */
export function SetupForm({ needsCode, heading: Heading }: { needsCode: boolean; heading: 'h1' | 'h2' }) {
  const { t } = useI18n();
  const { reloadInfo } = useAppState();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const password = useNewPassword();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password.valid) return setError(new Error(t('password.different')));
    setBusy(true);
    setError(null);
    try {
      await api.setup({ code, name, email, password: password.password });
      toast(t('setup.done'));
      reloadInfo();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card form" onSubmit={submit} aria-labelledby="setup-title">
      <Heading id="setup-title">{t('setup.title')}</Heading>
      <p>{t('setup.text')}</p>
      <ErrorNotice error={error} />
      {needsCode ? (
        <Field label={t('setup.code')} hint={t('setup.codeHint')}>
          {(id, hint) => (
            <input id={id} aria-describedby={hint} className="mono" autoComplete="off" required maxLength={200} value={code} onChange={(e) => setCode(e.target.value)} />
          )}
        </Field>
      ) : null}
      <Field label={t('people.name')}>{(id) => <input id={id} autoComplete="name" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label={t('people.email')}>
        {(id) => <input id={id} type="email" autoComplete="username" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />}
      </Field>
      <NewPasswordFields value={password} />
      <div className="actions">
        <button type="submit" disabled={busy}>
          {t('setup.make')}
        </button>
      </div>
    </form>
  );
}
