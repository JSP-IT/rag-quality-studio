import { useState, type FormEvent } from 'react';
import { api, type AdapterKind, type Endpoint, type EndpointBody, type EndpointTestResult, type ResponseMapping } from '../api';
import { Badge, Checkbox, ErrorNotice, Field, Loading, Notice, PageHeader, readFile, useAppState, useCan, useLoad, useToast } from '../components/ui';
import { integer } from '../format';
import { useI18n, type MessageKey } from '../i18n';
import { navigate, paths } from '../router';

// The native integration contract (docs/integration-contract.md); the server uses the same defaults.
const CONTRACT_MAPPING: ResponseMapping = {
  retrievedPath: '$.retrieved',
  retrievedIdField: 'id',
  retrievedRankField: 'rank',
  retrievedScoreField: 'score',
  answerPath: '$.answer',
  citedIdsPath: '$.citations[*].id',
  abstainedPath: '$.abstained',
};
const DEFAULT_BODY_TEMPLATE = JSON.stringify(
  { contract: 'rag-evaluation/1', question: '{{question}}', questionId: '{{questionId}}', topK: '{{topK}}', language: '{{language}}' },
  null,
  2,
);
const EMPTY_FIXTURE = JSON.stringify({ format: 'rag-quality-studio-fixture', formatVersion: 1, responses: [] }, null, 2);

const MAPPING_FIELDS: { key: keyof ResponseMapping; label: MessageKey; hint: MessageKey }[] = [
  { key: 'retrievedPath', label: 'mapping.retrievedPath', hint: 'mapping.retrievedPathHint' },
  { key: 'retrievedIdField', label: 'mapping.retrievedIdField', hint: 'mapping.retrievedIdFieldHint' },
  { key: 'retrievedRankField', label: 'mapping.retrievedRankField', hint: 'mapping.retrievedRankFieldHint' },
  { key: 'retrievedScoreField', label: 'mapping.retrievedScoreField', hint: 'mapping.optionalHint' },
  { key: 'answerPath', label: 'mapping.answerPath', hint: 'mapping.optionalHint' },
  { key: 'citedIdsPath', label: 'mapping.citedIdsPath', hint: 'mapping.citedIdsPathHint' },
  { key: 'abstainedPath', label: 'mapping.abstainedPath', hint: 'mapping.optionalHint' },
];

/** Others than administrators get the settings without what may hold a key. When the level changes, they are loaded again, so that
    the form never saves what was left out. */
export function EndpointEdit({ id }: { id: string | null }) {
  const manage = useCan()('admin');
  return <LoadedEndpoint key={String(manage)} id={id} />;
}

function LoadedEndpoint({ id }: { id: string | null }) {
  const { t } = useI18n();
  const data = useLoad(() => (id ? api.endpoint(id) : Promise.resolve(null)), [id]);
  if (id && !data.data) {
    return (
      <>
        <h1>{t('endpoints.title')}</h1>
        {data.loading ? <Loading /> : <ErrorNotice error={data.error} />}
      </>
    );
  }
  return <EndpointForm endpoint={data.data} reload={data.reload} />;
}

function headersToText(headers: Record<string, string>): string {
  return Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

function textToHeaders(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf(':');
    if (line.trim() === '') continue;
    if (i <= 0) headers[line.trim()] = '';
    else headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return headers;
}

function EndpointForm({ endpoint, reload }: { endpoint: Endpoint | null; reload: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const manage = useCan()('admin');
  const s = endpoint?.settings;
  const [name, setName] = useState(endpoint?.name ?? '');
  const [description, setDescription] = useState(endpoint?.description ?? '');
  const [adapter, setAdapter] = useState<AdapterKind>(endpoint?.adapter ?? 'rest');
  const [url, setUrl] = useState(s?.rest?.url ?? '');
  const [method, setMethod] = useState<'POST' | 'GET'>(s?.rest?.method ?? 'POST');
  const [headers, setHeaders] = useState(headersToText(s?.rest?.headers ?? {}));
  const [authHeader, setAuthHeader] = useState(s?.rest?.authHeader ?? 'Authorization');
  const [authPrefix, setAuthPrefix] = useState(s?.rest?.authPrefix ?? 'Bearer ');
  const [bodyTemplate, setBodyTemplate] = useState(s?.rest?.bodyTemplate ?? DEFAULT_BODY_TEMPLATE);
  const [mapping, setMapping] = useState<ResponseMapping>(s?.rest?.mapping ?? CONTRACT_MAPPING);
  const [fixture, setFixture] = useState(s?.fixture ? JSON.stringify(s.fixture, null, 2) : EMPTY_FIXTURE);
  const [topK, setTopK] = useState(String(s?.topK ?? 10));
  const [timeoutMs, setTimeoutMs] = useState(String(s?.timeoutMs ?? 30000));
  const [maxBytes, setMaxBytes] = useState(String(s?.maxResponseBytes ?? 2 * 1024 * 1024));
  const [useFlag, setUseFlag] = useState(s?.abstention.useFlag ?? true);
  const [emptyCitations, setEmptyCitations] = useState(s?.abstention.emptyCitations ?? false);
  const [phrases, setPhrases] = useState((s?.abstention.phrases ?? []).join('\n'));
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      let fixtureDocument = null;
      if (adapter === 'fixture') {
        try {
          fixtureDocument = JSON.parse(fixture) as Endpoint['settings']['fixture'];
        } catch {
          throw new Error(t('endpoints.fixtureNotJson'));
        }
      }
      const body: EndpointBody = {
        name,
        description,
        adapter,
        settings: {
          topK: Number(topK),
          timeoutMs: Number(timeoutMs),
          maxResponseBytes: Number(maxBytes),
          abstention: {
            useFlag,
            emptyCitations,
            phrases: phrases
              .split('\n')
              .map((p) => p.trim())
              .filter(Boolean),
          },
          rest: adapter === 'rest' ? { url, method, headers: textToHeaders(headers), authHeader, authPrefix, bodyTemplate, mapping } : null,
          fixture: fixtureDocument,
        },
      };
      if (endpoint) {
        await api.updateEndpoint(endpoint.id, body, endpoint.version);
        toast(t('common.saved'));
        reload();
      } else {
        const created = await api.createEndpoint(body);
        toast(t('common.created'));
        navigate(paths.endpoint(created.id));
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!endpoint || !window.confirm(t('endpoints.deleteConfirm', { name: endpoint.name }))) return;
    setError(null);
    try {
      await api.deleteEndpoint(endpoint.id, endpoint.version);
      toast(t('common.deleted'));
      navigate(paths.endpoints());
    } catch (err) {
      setError(err);
    }
  }

  async function loadFixtureFile(file: File | undefined) {
    if (file) setFixture(await readFile(file));
  }

  return (
    <>
      <PageHeader
        title={
          endpoint ? (
            <>
              {endpoint.name} {endpoint.demo ? <Badge tone="info">{t('common.demo')}</Badge> : null}
            </>
          ) : (
            t('endpoints.new')
          )
        }
      >
        <p className="meta">
          <a href={paths.endpoints()}>{t('endpoints.back')}</a>
        </p>
        {manage ? null : <p className="meta">{t('endpoints.readOnly')}</p>}
      </PageHeader>

      <form className="form" onSubmit={save} aria-label={t('endpoints.settings')}>
        <ErrorNotice error={error} />
        <fieldset className="plain-fieldset" disabled={!manage}>
          <section className="card" aria-labelledby="ep-basic">
            <h2 id="ep-basic">{t('endpoints.basics')}</h2>
            <Field label={t('endpoints.name')}>{(id) => <input id={id} required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            <Field label={t('endpoints.description')}>
              {(id) => <textarea id={id} rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />}
            </Field>
            <fieldset>
              <legend>{t('endpoints.adapter')}</legend>
              <div className="radio">
                <input type="radio" id="adapter-rest" name="adapter" checked={adapter === 'rest'} onChange={() => setAdapter('rest')} />
                <label htmlFor="adapter-rest">{t('endpoints.adapterRest')}</label>
              </div>
              <div className="radio">
                <input type="radio" id="adapter-fixture" name="adapter" checked={adapter === 'fixture'} onChange={() => setAdapter('fixture')} />
                <label htmlFor="adapter-fixture">{t('endpoints.adapterFixture')}</label>
              </div>
              <p className="hint">{adapter === 'rest' ? t('endpoints.adapterRestHint') : t('endpoints.adapterFixtureHint')}</p>
            </fieldset>
          </section>

          {adapter === 'rest' ? (
            <>
              <section className="card" aria-labelledby="ep-request">
                <h2 id="ep-request">{t('endpoints.request')}</h2>
                <div className="row">
                  <Field label={t('endpoints.url')} hint={t(manage ? 'endpoints.urlHint' : 'endpoints.urlCut')} className="grow">
                    {(id, hint) => (
                      <input id={id} aria-describedby={hint} type="url" required maxLength={2000} className="mono" value={url} onChange={(e) => setUrl(e.target.value)} />
                    )}
                  </Field>
                  <Field label={t('endpoints.method')} className="narrow">
                    {(id) => (
                      <select id={id} value={method} onChange={(e) => setMethod(e.target.value as 'POST' | 'GET')}>
                        <option value="POST">POST</option>
                        <option value="GET">GET</option>
                      </select>
                    )}
                  </Field>
                </div>
                {method === 'POST' ? (
                  <Field label={t('endpoints.bodyTemplate')} hint={t('endpoints.bodyTemplateHint')}>
                    {(id, hint) => <textarea id={id} aria-describedby={hint} rows={8} className="mono" value={bodyTemplate} onChange={(e) => setBodyTemplate(e.target.value)} />}
                  </Field>
                ) : null}
                <Field label={t('endpoints.headers')} hint={t(manage ? 'endpoints.headersHint' : 'endpoints.headersHidden')}>
                  {(id, hint) => <textarea id={id} aria-describedby={hint} rows={3} className="mono" value={headers} onChange={(e) => setHeaders(e.target.value)} />}
                </Field>
                <div className="row">
                  <Field label={t('endpoints.authHeader')} hint={t('endpoints.authHeaderHint')}>
                    {(id, hint) => <input id={id} aria-describedby={hint} className="mono" maxLength={100} value={authHeader} onChange={(e) => setAuthHeader(e.target.value)} />}
                  </Field>
                  <Field label={t('endpoints.authPrefix')} hint={t('endpoints.authPrefixHint')}>
                    {(id, hint) => <input id={id} aria-describedby={hint} className="mono" maxLength={50} value={authPrefix} onChange={(e) => setAuthPrefix(e.target.value)} />}
                  </Field>
                </div>
              </section>

              <section className="card" aria-labelledby="ep-mapping">
                <h2 id="ep-mapping">{t('mapping.title')}</h2>
                <p className="hint">{t('mapping.intro')}</p>
                <div className="grid-fields">
                  {MAPPING_FIELDS.map((f) => (
                    <Field key={f.key} label={t(f.label)} hint={t(f.hint)}>
                      {(id, hint) => (
                        <input
                          id={id}
                          aria-describedby={hint}
                          className="mono"
                          maxLength={200}
                          value={mapping[f.key]}
                          onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value }))}
                        />
                      )}
                    </Field>
                  ))}
                </div>
                <button type="button" className="button-secondary" onClick={() => setMapping(CONTRACT_MAPPING)}>
                  {t('mapping.reset')}
                </button>
              </section>
            </>
          ) : (
            <section className="card" aria-labelledby="ep-fixture">
              <h2 id="ep-fixture">{t('endpoints.fixture')}</h2>
              <Field label={t('endpoints.fixtureDocument')} hint={t('endpoints.fixtureHint')}>
                {(id, hint) => <textarea id={id} aria-describedby={hint} rows={14} className="mono" value={fixture} onChange={(e) => setFixture(e.target.value)} />}
              </Field>
              <label className="button button-secondary file-button">
                {t('endpoints.fixtureFile')}
                <input type="file" accept="application/json,.json" className="visually-hidden" onChange={(e) => void loadFixtureFile(e.target.files?.[0])} />
              </label>
            </section>
          )}

          <section className="card" aria-labelledby="ep-limits">
            <h2 id="ep-limits">{t('endpoints.limits')}</h2>
            <div className="row">
              <Field label={t('endpoints.topK')} hint={t('endpoints.topKHint')}>
                {(id, hint) => <input id={id} aria-describedby={hint} type="number" min={1} max={100} required value={topK} onChange={(e) => setTopK(e.target.value)} />}
              </Field>
              <Field label={t('endpoints.timeout')}>
                {(id) => <input id={id} type="number" min={100} max={600000} step={100} required value={timeoutMs} onChange={(e) => setTimeoutMs(e.target.value)} />}
              </Field>
              <Field label={t('endpoints.maxBytes')}>
                {(id) => <input id={id} type="number" min={1024} max={52428800} required value={maxBytes} onChange={(e) => setMaxBytes(e.target.value)} />}
              </Field>
            </div>
          </section>

          <section className="card" aria-labelledby="ep-abstention">
            <h2 id="ep-abstention">{t('abstention.title')}</h2>
            <p className="hint">{t('abstention.intro')}</p>
            <Checkbox label={t('abstention.useFlag')} checked={useFlag} onChange={setUseFlag} />
            <Checkbox label={t('abstention.emptyCitations')} checked={emptyCitations} onChange={setEmptyCitations} />
            <Field label={t('abstention.phrases')} hint={t('abstention.phrasesHint')}>
              {(id, hint) => <textarea id={id} aria-describedby={hint} rows={3} value={phrases} onChange={(e) => setPhrases(e.target.value)} />}
            </Field>
          </section>
        </fieldset>
        {manage ? (
          <div className="actions">
            <button type="submit" disabled={busy}>
              {endpoint ? t('common.save') : t('common.create')}
            </button>
          </div>
        ) : null}
      </form>

      {manage && endpoint && endpoint.adapter === 'rest' ? <CredentialPanel endpoint={endpoint} onChanged={reload} /> : null}
      {manage && endpoint ? <TestPanel endpoint={endpoint} /> : null}
      {manage && endpoint ? (
        <section className="card danger-zone" aria-labelledby="ep-delete">
          <h2 id="ep-delete">{t('endpoints.deleteTitle')}</h2>
          <p>{t('endpoints.deleteText')}</p>
          <button type="button" className="button-danger" onClick={() => void remove()}>
            {t('endpoints.delete')}
          </button>
        </section>
      ) : null}
    </>
  );
}

function CredentialPanel({ endpoint, onChanged }: { endpoint: Endpoint; onChanged: () => void }) {
  const { t } = useI18n();
  const { info } = useAppState();
  const toast = useToast();
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<unknown>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.setEndpointSecret(endpoint.id, secret);
      setSecret('');
      toast(t('credential.saved'));
      onChanged();
    } catch (err) {
      setError(err);
    }
  }

  async function remove() {
    setError(null);
    try {
      await api.removeEndpointSecret(endpoint.id);
      toast(t('credential.removed'));
      onChanged();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <form className="card form" onSubmit={save} aria-labelledby="ep-credential">
      <h2 id="ep-credential">{t('credential.title')}</h2>
      <p>{endpoint.hasSecret ? t('credential.stored', { header: endpoint.settings.rest?.authHeader ?? '' }) : t('credential.none')}</p>
      {!info.secretsAvailable ? <Notice tone="warning">{t('credential.noKey')}</Notice> : null}
      <ErrorNotice error={error} />
      <Field label={t('credential.value')} hint={t('credential.hint')}>
        {(id, hint) => (
          <input
            id={id}
            aria-describedby={hint}
            type="password"
            autoComplete="off"
            required
            maxLength={8192}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            disabled={!info.secretsAvailable}
          />
        )}
      </Field>
      <div className="actions">
        <button type="submit" disabled={!info.secretsAvailable}>
          {endpoint.hasSecret ? t('credential.replace') : t('credential.save')}
        </button>
        {endpoint.hasSecret ? (
          <button type="button" className="button-secondary" onClick={() => void remove()}>
            {t('credential.remove')}
          </button>
        ) : null}
      </div>
    </form>
  );
}

function TestPanel({ endpoint }: { endpoint: Endpoint }) {
  const { t, language } = useI18n();
  const [question, setQuestion] = useState('');
  const [questionRef, setQuestionRef] = useState(endpoint.settings.fixture?.responses[0]?.match.ref ?? '');
  const [result, setResult] = useState<EndpointTestResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function run(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api.testEndpoint(endpoint.id, question.trim() || t('test.defaultQuestion'), questionRef.trim()));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="ep-test">
      <h2 id="ep-test">{t('test.title')}</h2>
      <p className="hint">{t('test.intro')}</p>
      <form className="form" onSubmit={run}>
        <div className="row">
          <Field label={t('test.question')} className="grow">
            {(id) => <input id={id} maxLength={4000} placeholder={t('test.defaultQuestion')} value={question} onChange={(e) => setQuestion(e.target.value)} />}
          </Field>
          <Field label={t('test.ref')} hint={t('test.refHint')} className="narrow">
            {(id, hint) => <input id={id} aria-describedby={hint} maxLength={80} value={questionRef} onChange={(e) => setQuestionRef(e.target.value)} />}
          </Field>
        </div>
        <div className="actions">
          <button type="submit" disabled={busy}>
            {busy ? t('test.running') : t('test.run')}
          </button>
        </div>
      </form>
      <ErrorNotice error={error} />
      {result ? (
        <div className="test-result" role="status">
          {result.ok ? (
            <>
              <p>
                <Badge tone="success">{t('test.ok')}</Badge> {t('test.latency', { ms: integer(result.latencyMs, language) })}
              </p>
              <dl className="pairs">
                <dt>{t('test.retrieved')}</dt>
                <dd>
                  {result.retrieved?.length ? (
                    <ol className="compact">
                      {result.retrieved.map((r) => (
                        <li key={r.id}>
                          <code>{r.id}</code>
                          {r.score !== null ? <span className="sub-inline"> ({r.score})</span> : null}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    '–'
                  )}
                </dd>
                <dt>{t('test.answer')}</dt>
                <dd className="answer">{result.answer ?? '–'}</dd>
                <dt>{t('test.cited')}</dt>
                <dd>{result.citedIds?.length ? result.citedIds.map((c) => <code key={c}>{c} </code>) : '–'}</dd>
                <dt>{t('test.abstained')}</dt>
                <dd>{result.abstention?.detected ? `${t('common.yes')} (${result.abstention.reasons.join(', ')})` : t('common.no')}</dd>
                {result.warnings?.length ? (
                  <>
                    <dt>{t('test.warnings')}</dt>
                    <dd>{result.warnings.join(', ')}</dd>
                  </>
                ) : null}
              </dl>
            </>
          ) : (
            <Notice tone="error">
              <p>
                <strong>{t('test.failed')}</strong> <code>{result.errorCode}</code>
              </p>
              <p>{result.errorMessage}</p>
            </Notice>
          )}
        </div>
      ) : null}
    </section>
  );
}
