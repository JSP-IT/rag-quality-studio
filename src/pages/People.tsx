import { Fragment, useState, type FormEvent } from 'react';
import { api, type Person, type Role } from '../api';
import { MIN_PASSWORD, SetupForm } from '../components/SetupForm';
import { Tokens } from '../components/Tokens';
import { Badge, Checkbox, ErrorNotice, Field, Loading, Notice, PageHeader, useAppState, useCan, useLoad, useToast } from '../components/ui';
import { useI18n } from '../i18n';

export const ROLES: readonly Role[] = ['viewer', 'auditor', 'operator', 'admin'];

export function People() {
  const { t } = useI18n();
  const { info } = useAppState();
  return (
    <>
      <PageHeader title={t('people.title')}>
        <p className="lead">{t('people.intro')}</p>
      </PageHeader>
      {info.sso ? <Notice>{t(info.signIn === 'sso' ? 'people.ssoOnly' : 'people.sso')}</Notice> : null}
      {info.signIn === 'password' || info.signIn === 'sso' ? (
        <PeopleList />
      ) : (
        <>
          <Notice tone={info.signIn === 'open' ? 'warning' : 'info'}>{info.signIn === 'open' ? t('people.open') : t('people.token')}</Notice>
          <SetupForm needsCode={info.signIn !== 'token'} heading="h2" />
        </>
      )}
      {info.signIn === 'open' ? null : <Tokens />}
      <section className="card" aria-labelledby="levels">
        <h2 id="levels">{t('people.levels')}</h2>
        <dl className="pairs">
          {ROLES.map((role) => (
            <Fragment key={role}>
              <dt>{t(`role.${role}`)}</dt>
              <dd>{t(`role.${role}.text`)}</dd>
            </Fragment>
          ))}
        </dl>
      </section>
    </>
  );
}

type Open = { id: string; what: 'edit' | 'password' } | null;

function PeopleList() {
  const { t } = useI18n();
  const { info, reloadInfo } = useAppState();
  const manage = useCan()('admin');
  const passwords = info.signIn !== 'sso';
  const list = useLoad(() => api.people(), []);
  const [open, setOpen] = useState<Open>(null);

  function done() {
    setOpen(null);
    list.reload();
    // The change can be one's own name or level.
    reloadInfo();
  }

  return (
    <>
      {manage && passwords ? (
        open?.id === 'new' ? (
          <PersonForm person={null} onDone={done} onCancel={() => setOpen(null)} />
        ) : (
          <p>
            <button type="button" onClick={() => setOpen({ id: 'new', what: 'edit' })}>
              {t('people.add')}
            </button>
          </p>
        )
      ) : null}
      <ErrorNotice error={list.error} />
      {list.data ? (
        <div className="table-wrap">
          <table>
            <caption className="visually-hidden">{t('people.title')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('people.name')}</th>
                <th scope="col">{t('people.email')}</th>
                <th scope="col">{t('people.role')}</th>
                <th scope="col">{t('people.state')}</th>
                {manage ? (
                  <th scope="col">
                    <span className="visually-hidden">{t('common.actions')}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {list.data.map((p) =>
                open?.id === p.id ? (
                  <tr key={p.id}>
                    <td colSpan={5}>
                      {open.what === 'edit' ? (
                        <PersonForm person={p} onDone={done} onCancel={() => setOpen(null)} />
                      ) : (
                        <PasswordForm person={p} onDone={done} onCancel={() => setOpen(null)} />
                      )}
                    </td>
                  </tr>
                ) : (
                  <tr key={p.id}>
                    <td>
                      {p.name} {p.id === info.person?.id ? <Badge>{t('people.you')}</Badge> : null}
                    </td>
                    <td>
                      {p.email}
                      {info.sso && p.sso ? <div className="sub">{t('auth.sso')}</div> : null}
                    </td>
                    <td>{t(`role.${p.role}`)}</td>
                    <td>{p.closed ? <Badge tone="warning">{t('people.closed')}</Badge> : <Badge tone="success">{t('people.active')}</Badge>}</td>
                    {manage ? (
                      <td className="row-actions">
                        <button type="button" className="button-ghost" onClick={() => setOpen({ id: p.id, what: 'edit' })} aria-label={t('people.editLabel', { name: p.name })}>
                          {t('common.edit')}
                        </button>
                        {p.id === info.person?.id || !passwords ? null : (
                          <button
                            type="button"
                            className="button-ghost"
                            onClick={() => setOpen({ id: p.id, what: 'password' })}
                            aria-label={t('people.passwordLabel', { name: p.name })}
                          >
                            {t('password.new')}
                          </button>
                        )}
                      </td>
                    ) : null}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      ) : list.loading ? (
        <Loading />
      ) : null}
    </>
  );
}

function PersonForm({ person, onDone, onCancel }: { person: Person | null; onDone: () => void; onCancel: () => void }) {
  const { t } = useI18n();
  const { info } = useAppState();
  const toast = useToast();
  // The provider would write over a change here at the next sign-in.
  const fromProvider = Boolean(info.sso && person?.sso);
  const [name, setName] = useState(person?.name ?? '');
  const [email, setEmail] = useState(person?.email ?? '');
  const [role, setRole] = useState<Role>(person?.role ?? 'viewer');
  const [closed, setClosed] = useState(person?.closed ?? false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (person) await api.updatePerson(person.id, { name, email, role, closed }, person.version);
      else await api.createPerson({ name, email, role, password });
      toast(t('common.saved'));
      onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <form className="card form" onSubmit={save} aria-labelledby="person-form">
      <h2 id="person-form">{person ? person.name : t('people.add')}</h2>
      <ErrorNotice error={error} />
      {fromProvider ? <p>{t('people.fromProvider')}</p> : null}
      <div className="row">
        <Field label={t('people.name')}>
          {(id) => <input id={id} autoComplete="off" disabled={fromProvider} required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label={t('people.email')}>
          {(id) => <input id={id} type="email" autoComplete="off" disabled={fromProvider} required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label={t('people.role')} hint={t(`role.${role}.text`)}>
          {(id, hint) => (
            <select id={id} aria-describedby={hint} disabled={fromProvider} value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`role.${r}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {person ? (
        <Checkbox label={t('people.close')} hint={t('people.closeHint')} checked={closed} onChange={setClosed} />
      ) : (
        <PasswordField value={password} onChange={setPassword} />
      )}
      <Buttons busy={busy} onCancel={onCancel} label={person ? t('common.save') : t('people.add')} />
    </form>
  );
}

function PasswordForm({ person, onDone, onCancel }: { person: Person; onDone: () => void; onCancel: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.resetPassword(person.id, password);
      toast(t('password.changed'));
      onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <form className="card form" onSubmit={save} aria-labelledby="password-form">
      <h2 id="password-form">{t('people.passwordLabel', { name: person.name })}</h2>
      <ErrorNotice error={error} />
      <PasswordField value={password} onChange={setPassword} />
      <Buttons busy={busy} onCancel={onCancel} label={t('common.save')} />
    </form>
  );
}

/** A password that an administrator gives to somebody else, so it is shown while it is typed. */
function PasswordField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useI18n();
  return (
    <Field label={t('password.new')} hint={t('people.passwordHint', { count: MIN_PASSWORD })}>
      {(id, hint) => (
        <input
          id={id}
          aria-describedby={hint}
          className="mono"
          autoComplete="off"
          required
          minLength={MIN_PASSWORD}
          maxLength={200}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

function Buttons({ busy, onCancel, label }: { busy: boolean; onCancel: () => void; label: string }) {
  const { t } = useI18n();
  return (
    <div className="actions">
      <button type="submit" disabled={busy}>
        {label}
      </button>
      <button type="button" className="button-secondary" onClick={onCancel}>
        {t('common.cancel')}
      </button>
    </div>
  );
}
