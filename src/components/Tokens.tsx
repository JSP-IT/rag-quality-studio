import { useState, type FormEvent } from 'react';
import { api, type ProgramToken, type TokenRole } from '../api';
import { dateTime } from '../format';
import { useI18n } from '../i18n';
import { Badge, Empty, ErrorNotice, Field, Loading, Notice, useCan, useLoad, useToast } from './ui';

const TOKEN_ROLES: readonly TokenRole[] = ['viewer', 'auditor', 'operator'];
const DAYS = [30, 90, 180, 365];

/** The tokens of programs: administrators make and revoke them, auditors see them. */
export function Tokens() {
  const { t, language } = useI18n();
  const manage = useCan()('admin');
  const toast = useToast();
  const list = useLoad(() => api.tokens(), []);
  const [adding, setAdding] = useState(false);
  const [made, setMade] = useState<{ name: string; token: string } | null>(null);
  const [error, setError] = useState<unknown>(null);

  async function revoke(p: ProgramToken) {
    if (!window.confirm(t('tokens.revokeConfirm', { name: p.name }))) return;
    setError(null);
    try {
      await api.revokeToken(p.id);
      toast(t('tokens.revoked'));
      list.reload();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <section className="card" aria-labelledby="tokens">
      <h2 id="tokens">{t('tokens.title')}</h2>
      <p>{t('tokens.intro')}</p>
      <ErrorNotice error={error ?? list.error} />
      {made ? <MadeToken made={made} onClose={() => setMade(null)} /> : null}
      {adding ? (
        <TokenForm
          onCancel={() => setAdding(false)}
          onMade={(value) => {
            setAdding(false);
            setMade(value);
            list.reload();
          }}
        />
      ) : manage && !made ? (
        <p>
          <button type="button" onClick={() => setAdding(true)}>
            {t('tokens.make')}
          </button>
        </p>
      ) : null}
      {list.data?.length ? (
        <div className="table-wrap">
          <table>
            <caption className="visually-hidden">{t('tokens.title')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('tokens.name')}</th>
                <th scope="col">{t('people.role')}</th>
                <th scope="col">{t('tokens.expires')}</th>
                <th scope="col">{t('tokens.lastUsed')}</th>
                {manage ? (
                  <th scope="col">
                    <span className="visually-hidden">{t('common.actions')}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {list.data.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{t(`role.${p.role}`)}</td>
                  <td>
                    {dateTime(p.expiresAt, language)} {p.expired ? <Badge tone="warning">{t('tokens.expired')}</Badge> : null}
                  </td>
                  <td>{p.lastUsedAt ? dateTime(p.lastUsedAt, language) : t('tokens.neverUsed')}</td>
                  {manage ? (
                    <td className="row-actions">
                      <button type="button" className="button-ghost danger" onClick={() => void revoke(p)} aria-label={t('tokens.revokeLabel', { name: p.name })}>
                        {t('tokens.revoke')}
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : list.data ? (
        <Empty>{t('tokens.none')}</Empty>
      ) : list.loading ? (
        <Loading />
      ) : null}
    </section>
  );
}

/** The token is in the memory of this page only until it is closed. */
function MadeToken({ made, onClose }: { made: { name: string; token: string }; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  return (
    <Notice tone="warning">
      <Field label={t('tokens.made', { name: made.name })} hint={t('tokens.once')}>
        {(id, hint) => <input id={id} aria-describedby={hint} className="mono" readOnly value={made.token} onFocus={(e) => e.target.select()} />}
      </Field>
      <div className="actions">
        {/* Browsers allow the clipboard only with https or on this computer. */}
        {navigator.clipboard ? (
          <button
            type="button"
            onClick={() =>
              void navigator.clipboard.writeText(made.token).then(
                () => toast(t('tokens.copied')),
                () => undefined,
              )
            }
          >
            {t('tokens.copy')}
          </button>
        ) : null}
        <button type="button" className="button-secondary" onClick={onClose}>
          {t('tokens.close')}
        </button>
      </div>
    </Notice>
  );
}

function TokenForm({ onMade, onCancel }: { onMade: (made: { name: string; token: string }) => void; onCancel: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [role, setRole] = useState<TokenRole>('viewer');
  const [days, setDays] = useState(90);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onMade(await api.createToken({ name, role, days }));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={save} aria-label={t('tokens.make')}>
      <ErrorNotice error={error} />
      <div className="row">
        <Field label={t('tokens.name')} hint={t('tokens.nameHint')}>
          {(id, hint) => <input id={id} aria-describedby={hint} autoComplete="off" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label={t('tokens.role')} hint={t(`role.${role}.text`)}>
          {(id, hint) => (
            <select id={id} aria-describedby={hint} value={role} onChange={(e) => setRole(e.target.value as TokenRole)}>
              {TOKEN_ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`role.${r}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('tokens.validFor')}>
          {(id) => (
            <select id={id} value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {t('tokens.days', { count: d })}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <div className="actions">
        <button type="submit" disabled={busy}>
          {t('tokens.make')}
        </button>
        <button type="button" className="button-secondary" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}
