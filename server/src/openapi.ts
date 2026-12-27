// The OpenAPI 3.1 description of /api/v1, served at /api/v1/openapi.json and written to api/openapi.json by
// `npm run openapi` (CI lints that file with vacuum and the tests check that it matches this module).

import { ROLES } from './domain/roles.ts';
import type { Access } from './security/access.ts';

type Json = Record<string, unknown>;

const ref = (name: string): Json => ({ $ref: `#/components/schemas/${name}` });
const str = (description: string, extra: Json = {}): Json => ({ type: 'string', description, ...extra });
const int = (description: string, extra: Json = {}): Json => ({ type: 'integer', description, ...extra });
const num = (description: string, extra: Json = {}): Json => ({ type: 'number', description, ...extra });
const bool = (description: string): Json => ({ type: 'boolean', description });
const nullable = (schema: Json): Json => ({ oneOf: [schema, { type: 'null' }] });
const arr = (items: Json, description: string, extra: Json = {}): Json => ({ type: 'array', items, description, ...extra });
const obj = (properties: Record<string, Json>, required: string[], description: string, extra: Json = {}): Json => ({
  type: 'object',
  description,
  properties,
  required,
  ...extra,
});
const byK = (description: string): Json => ({ type: 'object', description, additionalProperties: nullable({ type: 'number' }) });

const EXAMPLE_DATASET = {
  id: '3f6c1f2e-8a41-4c55-9b7d-0d2a6c9e4b10',
  name: 'Staff handbook assistant',
  description: 'Questions about the staff handbook of an invented company.',
  language: 'en',
  sourceIdPattern: '[A-Za-z0-9][A-Za-z0-9_.:/#@+-]{0,199}',
  judgeAuthorised: false,
  judgeAuthorisedAt: null,
  demo: false,
  createdBy: null,
  questionCount: 12,
  version: 3,
  createdAt: '2026-12-18T09:00:00.000Z',
  updatedAt: '2026-12-18T09:30:00.000Z',
};

const EXAMPLE_QUESTION = {
  id: '9b2d7e61-1c3a-4f0e-8d5b-6a7c8e9f0a1b',
  datasetId: EXAMPLE_DATASET.id,
  ref: 'q-001',
  text: 'How many days in advance must business travel be approved?',
  kind: 'answerable',
  expectedSources: [
    { id: 'travel-policy#approval', grade: 3 },
    { id: 'travel-policy#overview', grade: 1 },
  ],
  referenceAnswer: 'At least 14 days before departure, by your manager.',
  tags: ['travel'],
  notes: '',
  position: 1,
  version: 1,
  createdAt: '2026-12-18T09:05:00.000Z',
  updatedAt: '2026-12-18T09:05:00.000Z',
};

const EXAMPLE_ERROR = {
  error: 'validation',
  message: 'Some fields are missing or invalid.',
  issues: [{ path: 'expectedSources', message: 'An answerable question needs at least one expected source' }],
};

const role = str('Level: viewer reads, auditor also sees people and the audit log, operator reads and works, admin does everything.', { enum: [...ROLES] });
const personName = str('Name.', { minLength: 1, maxLength: 200 });
const email = str('Email address; upper and lower case are the same.', { format: 'email', maxLength: 254 });
const password = str('At least 10 characters.', { minLength: 10, maxLength: 200 });
const tokenRole = str('Level; never administrator.', { enum: ['viewer', 'auditor', 'operator'] });
const tokenFields = {
  id: str('Stable UUID.', { format: 'uuid' }),
  name: str('What the token is for.'),
  role: tokenRole,
  createdAt: str('When it was made.', { format: 'date-time' }),
  expiresAt: str('When it stops working.', { format: 'date-time' }),
  expired: bool('Whether it has stopped working because of its age.'),
  lastUsedAt: nullable(str('The last use, to the nearest minute; null before the first.', { format: 'date-time' })),
};
const tokenRequired = Object.keys(tokenFields);
const createdBy = nullable(str('The id of the person or of the program token that made it; null when it was made without signing in or with the administrator token.'));

const schemas: Record<string, Json> = {
  Error: obj(
    {
      error: str('Stable error code, never translated.', { examples: ['validation'] }),
      message: str('Message in the language of Accept-Language (fi or en).'),
      detail: str('More detail, in English.'),
      issues: arr(obj({ path: str('The field.'), message: str('What is wrong.') }, ['path', 'message'], 'One invalid field.'), 'The invalid fields.'),
    },
    ['error', 'message'],
    'An error, as the JSP-IT interoperability standard 1.0.0 describes.',
  ),
  AppInfo: obj(
    {
      app: str('The app id.', { const: 'rag-quality-studio' }),
      version: str('The app version.'),
      installationId: str('The installation id; empty for callers that are not signed in.'),
      authRequired: bool('Whether one has to sign in: ADMIN_TOKEN, SETUP_CODE or single sign-on is set, or the first administrator has been made.'),
      authenticated: bool('Whether this caller may use the API.'),
      signIn: str(
        'How people sign in: open (nobody does), setup (the first administrator is still to be made with the setup code), token (with ADMIN_TOKEN, until the first administrator has been made) password, or sso (only single sign-on).',
        { enum: ['open', 'setup', 'token', 'password', 'sso'] },
      ),
      person: nullable(
        obj(
          {
            id: str('Stable UUID.', { format: 'uuid' }),
            name: str('Name.'),
            email: str('Email address.'),
            role,
            sso: bool('Whether the person signs in with single sign-on.'),
            hasPassword: bool('Whether the person has a password here that can be changed.'),
          },
          ['id', 'name', 'email', 'role', 'sso', 'hasPassword'],
          'The person who is signed in.',
        ),
      ),
      program: nullable(
        obj(
          { id: str('Stable UUID.', { format: 'uuid' }), name: str('Name.'), role: tokenRole, expiresAt: str('When the token stops working.', { format: 'date-time' }) },
          ['id', 'name', 'role', 'expiresAt'],
          'The program whose token the request has. A token that is wrong, expired or revoked gives authenticated: false.',
        ),
      ),
      permissions: arr({ type: 'string', enum: ['read', 'work', 'audit', 'admin'] }, 'What the caller may do.'),
      sso: nullable(obj({ providerName: nullable({ type: 'string' }) }, ['providerName'], 'Single sign-on, when it is on, with the name of the provider if one is set.')),
      ssoAuto: bool('For the web interface: go to /auth/oidc/login without asking. True at most once a minute for one browser.'),
      signedOut: bool('Whether this browser has just signed out.'),
      language: str('The language that the sign-in address asked for. Told once, after single sign-on.', { enum: ['en', 'fi'] }),
      judgeEnabled: bool('Whether model-based answer evaluation can be used (JUDGE_ENABLED).'),
      secretsAvailable: bool('Whether credentials can be stored (SECRET_KEY is set).'),
      allowPrivateNetworks: bool('Whether endpoints on private networks and loopback are allowed.'),
    },
    ['app', 'version', 'installationId', 'authRequired', 'authenticated', 'signIn', 'person', 'program', 'permissions', 'sso', 'ssoAuto', 'signedOut', 'judgeEnabled', 'secretsAvailable', 'allowPrivateNetworks'],
    'What the web interface needs to know about this installation.',
  ),
  SessionInput: {
    description: 'Signing in with an email address and a password, or with the administrator token until the first administrator has been made.',
    anyOf: [
      obj({ email: str('Email address.', { maxLength: 254 }), password: str('Password.', { maxLength: 200 }) }, ['email', 'password'], 'A person.'),
      obj({ token: str('The administrator token (ADMIN_TOKEN).', { minLength: 1 }) }, ['token'], 'The administrator token.'),
    ],
  },
  SetupInput: obj(
    { code: str('The setup code; not needed with the administrator token.', { maxLength: 200 }), name: personName, email, password },
    ['name', 'email', 'password'],
    'The first administrator.',
  ),
  PersonInput: obj({ name: personName, email, role, closed: bool('Whether the account is closed.') }, ['name', 'email', 'role'], 'New details of a person.'),
  NewPersonInput: obj({ name: personName, email, role, password }, ['name', 'email', 'role', 'password'], 'A person to add.'),
  Person: obj(
    {
      id: str('Stable UUID.', { format: 'uuid' }),
      email: str('Email address, in lower case.'),
      name: str('Name.'),
      role,
      closed: bool('A closed account cannot sign in.'),
      sso: bool('Signs in with single sign-on: the provider decides the name, the email address and the level at every sign-in.'),
      version: int('Version, also sent as the ETag.', { minimum: 1 }),
      createdAt: str('Created.', { format: 'date-time' }),
      updatedAt: str('Last changed.', { format: 'date-time' }),
    },
    ['id', 'email', 'name', 'role', 'closed', 'sso', 'version', 'createdAt', 'updatedAt'],
    'A person who can sign in.',
  ),
  ProgramToken: obj(tokenFields, tokenRequired, 'A token of a program. The token itself is told only once, when it is made.'),
  NewProgramToken: obj(
    { ...tokenFields, token: str('The token, to be sent as Authorization: Bearer. It is not told again.', { pattern: '^rqs_[A-Za-z0-9_-]{43}$' }) },
    [...tokenRequired, 'token'],
    'A token that was just made.',
  ),
  ProgramTokenInput: obj(
    {
      name: str('What the token is for.', { minLength: 1, maxLength: 200 }),
      role: tokenRole,
      days: { type: 'integer', minimum: 1, maximum: 365, default: 90, description: 'How many days it works.' },
    },
    ['name', 'role'],
    'A new token of a program.',
  ),
  SignOutResult: obj({ signOutUrl: str('Where the browser goes to sign out of single sign-on too.', { format: 'uri' }) }, ['signOutUrl'], 'Signing out of single sign-on.'),
  PasswordInput: obj({ password }, ['password'], 'A new password.'),
  OwnPasswordInput: obj({ current: str('The password that is in use now.', { maxLength: 200 }), password }, ['current', 'password'], 'A new password for oneself.'),
  AuditEntry: obj(
    {
      id: int('Number of the entry; a later entry has a bigger one.'),
      at: str('When.', { format: 'date-time' }),
      actorKind: str('Who: a person, a program with a token of its own, the administrator token (token), anyone while nobody signs in, or a command on the server.', { enum: ['person', 'program', 'token', 'open', 'command'] }),
      actorId: nullable({ type: 'string' }),
      actorName: str('Name of the person at that time.'),
      address: str('Network address of the request.'),
      action: str('What was done, such as dataset.deleted.', { examples: ['dataset.deleted'] }),
      targetId: nullable({ type: 'string' }),
      targetName: str('Name of the target at that time.'),
      details: { type: 'object', description: 'What changed, without passwords, credentials or the text of questions.', additionalProperties: true },
    },
    ['id', 'at', 'actorKind', 'actorId', 'actorName', 'address', 'action', 'targetId', 'targetName', 'details'],
    'An entry of the audit log.',
  ),
  ServerSettings: obj(
    {
      publicUrl: nullable({ type: 'string' }),
      allowedHosts: arr({ type: 'string' }, 'ALLOWED_HOSTS.'),
      trustProxy: bool('TRUST_PROXY.'),
      cookieSecure: bool('Whether the session cookie is sent over HTTPS only.'),
      adminTokenSet: bool('Whether ADMIN_TOKEN is set.'),
      oidcIssuer: nullable({ type: 'string' }),
      localLogin: bool('Whether people can sign in with a password (AUTH_LOCAL_LOGIN).'),
      secretKeySet: bool('Whether SECRET_KEY is set.'),
      allowPrivateNetworks: bool('ALLOW_PRIVATE_NETWORKS.'),
      endpointAllowList: arr({ type: 'string' }, 'ENDPOINT_ALLOW_LIST.'),
      maxTimeoutMs: int('Longest time limit of an endpoint.'),
      maxResponseBytes: int('Biggest response that is read.'),
      judgeEnabled: bool('JUDGE_ENABLED.'),
      auditRetentionDays: int('How long the audit log is kept, in days.'),
      sessionHours: int('How long a session lasts, in hours.'),
    },
    ['publicUrl', 'allowedHosts', 'trustProxy', 'cookieSecure', 'adminTokenSet', 'oidcIssuer', 'localLogin', 'secretKeySet', 'allowPrivateNetworks', 'endpointAllowList', 'maxTimeoutMs', 'maxResponseBytes', 'judgeEnabled', 'auditRetentionDays', 'sessionHours'],
    'The settings of the server, which are environment variables. Values of secrets are never given.',
  ),
  ExpectedSource: obj(
    { id: str('Source identifier as the RAG system returns it.', { minLength: 1, maxLength: 500 }), grade: int('Relevance grade, 3 = most relevant.', { minimum: 1, maximum: 3 }) },
    ['id', 'grade'],
    'A source the system should retrieve.',
  ),
  DatasetInput: obj(
    {
      name: str('Name.', { minLength: 1, maxLength: 200 }),
      description: str('Description.', { maxLength: 2000 }),
      language: str('Language of the questions.', { enum: ['en', 'fi'] }),
      sourceIdPattern: str('Regular expression every cited source id must match as a whole.', { maxLength: 500 }),
      judgeAuthorised: bool('Authorises sending the questions, reference answers and answers of this dataset to a configured model.'),
    },
    ['name'],
    'A dataset to create or replace.',
  ),
  Dataset: obj(
    {
      id: str('Stable UUID.', { format: 'uuid' }),
      name: str('Name.'),
      description: str('Description.'),
      language: str('Language of the questions.', { enum: ['en', 'fi'] }),
      sourceIdPattern: str('Regular expression of valid source ids.'),
      judgeAuthorised: bool('Whether the content may be sent to a configured model.'),
      judgeAuthorisedAt: nullable(str('When the authorisation was given.', { format: 'date-time' })),
      demo: bool('Demo data.'),
      createdBy,
      questionCount: int('Number of questions.', { minimum: 0 }),
      version: int('Version, also sent as the ETag.', { minimum: 1 }),
      createdAt: str('Created.', { format: 'date-time' }),
      updatedAt: str('Last changed.', { format: 'date-time' }),
    },
    ['id', 'name', 'description', 'language', 'sourceIdPattern', 'judgeAuthorised', 'judgeAuthorisedAt', 'demo', 'createdBy', 'questionCount', 'version', 'createdAt', 'updatedAt'],
    'An evaluation dataset.',
  ),
  QuestionInput: obj(
    {
      ref: str('Short stable reference such as q-001; also the key of fixture responses.', { pattern: '^[A-Za-z0-9_.:-]{0,80}$' }),
      text: str('The question.', { minLength: 1, maxLength: 4000 }),
      kind: str('answerable (has expected sources) or abstain (the system should decline).', { enum: ['answerable', 'abstain'] }),
      expectedSources: arr(ref('ExpectedSource'), 'Expected sources; none for abstain.', { maxItems: 100 }),
      referenceAnswer: str('Optional reference answer for the model-based evaluation.', { maxLength: 10000 }),
      tags: arr(str('A tag.', { maxLength: 50 }), 'Tags.', { maxItems: 20 }),
      notes: str('Notes.', { maxLength: 2000 }),
    },
    ['text'],
    'A question to create or replace.',
  ),
  Question: obj(
    {
      id: str('Stable UUID.', { format: 'uuid' }),
      datasetId: str('The dataset.', { format: 'uuid' }),
      ref: str('Reference.'),
      text: str('The question.'),
      kind: str('Kind.', { enum: ['answerable', 'abstain'] }),
      expectedSources: arr(ref('ExpectedSource'), 'Expected sources.'),
      referenceAnswer: str('Reference answer.'),
      tags: arr({ type: 'string' }, 'Tags.'),
      notes: str('Notes.'),
      position: int('Order in the dataset.'),
      version: int('Version, also sent as the ETag.', { minimum: 1 }),
      createdAt: str('Created.', { format: 'date-time' }),
      updatedAt: str('Last changed.', { format: 'date-time' }),
    },
    ['id', 'datasetId', 'ref', 'text', 'kind', 'expectedSources', 'referenceAnswer', 'tags', 'notes', 'position', 'version', 'createdAt', 'updatedAt'],
    'A question of a dataset.',
  ),
  ResponseMapping: obj(
    {
      retrievedPath: str('JSONPath of the retrieved list, for example $.retrieved.'),
      retrievedIdField: str('Path of the source id within an item.'),
      retrievedRankField: str('Path of the rank within an item; empty uses the list order.'),
      retrievedScoreField: str('Path of a score within an item; empty for none.'),
      answerPath: str('JSONPath of the answer text; empty for none.'),
      citedIdsPath: str('JSONPath of the cited ids, for example $.citations[*].id.'),
      abstainedPath: str('JSONPath of a boolean abstention flag; empty for none.'),
    },
    [],
    'Where the REST adapter finds each field (a JSONPath subset: $, .name, [\'name\'], [n], [*]).',
  ),
  AbstentionSettings: obj(
    {
      useFlag: bool('The abstention flag is true.'),
      emptyCitations: bool('The answer cites nothing.'),
      phrases: arr(str('A phrase.', { maxLength: 200 }), 'The answer contains one of these phrases.', { maxItems: 50 }),
    },
    [],
    'How a declined answer is recognised.',
  ),
  RestSettings: obj(
    {
      url: str('URL; placeholders {{question}}, {{questionId}}, {{questionRef}}, {{topK}} and {{language}} are URL-encoded. Only administrators see the query string and the user part, because they may hold a key.'),
      method: str('Method.', { enum: ['POST', 'GET'] }),
      headers: { type: 'object', description: 'Extra headers without credentials. Only administrators see the values; others get "•••", which is refused as a value.', additionalProperties: { type: 'string' } },
      authHeader: str('Header for the stored credential.'),
      authPrefix: str('Text before the credential, such as "Bearer ".'),
      bodyTemplate: str('JSON body with placeholders inside string values.'),
      mapping: ref('ResponseMapping'),
    },
    ['url'],
    'Settings of the generic REST adapter.',
  ),
  FixtureDocument: obj(
    {
      format: str('Format.', { const: 'rag-quality-studio-fixture' }),
      formatVersion: int('Format version.', { const: 1 }),
      responses: arr(
        obj(
          {
            match: obj({ ref: str('Question reference.'), question: str('Exact question text.') }, [], 'Which question the entry answers.'),
            response: { type: 'object', description: 'A response in the native integration contract format.' },
            error: str('A simulated failure.', { enum: ['timeout', 'http_500', 'malformed'] }),
          },
          ['match'],
          'A canned response.',
        ),
        'Canned responses.',
      ),
      fallback: { type: 'object', description: 'Response for questions without an entry.' },
    },
    ['format', 'formatVersion', 'responses'],
    'Deterministic canned responses of the fixture adapter.',
  ),
  EndpointSettings: obj(
    {
      topK: int('Number of sources asked for.', { minimum: 1, maximum: 100 }),
      timeoutMs: int('Time limit of one request.', { minimum: 100 }),
      maxResponseBytes: int('Size limit of one response.', { minimum: 1024 }),
      abstention: ref('AbstentionSettings'),
      rest: nullable(ref('RestSettings')),
      fixture: nullable(ref('FixtureDocument')),
    },
    [],
    'Settings of an endpoint.',
  ),
  EndpointInput: obj(
    {
      name: str('Name.', { minLength: 1, maxLength: 200 }),
      description: str('Description.'),
      adapter: str('Adapter.', { enum: ['rest', 'fixture'] }),
      settings: ref('EndpointSettings'),
    },
    ['name', 'adapter', 'settings'],
    'An endpoint to create or replace.',
  ),
  Endpoint: obj(
    {
      id: str('Stable UUID.', { format: 'uuid' }),
      name: str('Name.'),
      description: str('Description.'),
      adapter: str('Adapter.', { enum: ['rest', 'fixture'] }),
      settings: ref('EndpointSettings'),
      hasSecret: bool('Whether a credential is stored; the credential itself is never returned.'),
      demo: bool('Demo data.'),
      version: int('Version, also sent as the ETag.', { minimum: 1 }),
      createdAt: str('Created.', { format: 'date-time' }),
      updatedAt: str('Last changed.', { format: 'date-time' }),
    },
    ['id', 'name', 'description', 'adapter', 'settings', 'hasSecret', 'demo', 'version', 'createdAt', 'updatedAt'],
    'A RAG endpoint configuration.',
  ),
  SecretInput: obj({ secret: str('The credential; stored encrypted and never returned.', { minLength: 1, maxLength: 8192 }) }, ['secret'], 'A credential.'),
  EndpointTestInput: obj(
    { question: str('A question to send.', { maxLength: 4000 }), questionRef: str('Optional reference (fixture key).') },
    [],
    'A test request.',
  ),
  EndpointTestResult: obj(
    {
      ok: bool('Whether the endpoint answered and the response could be mapped.'),
      latencyMs: int('Time taken.'),
      retrieved: arr(ref('RetrievedSource'), 'Retrieved sources.'),
      answer: nullable({ type: 'string' }),
      citedIds: arr({ type: 'string' }, 'Cited ids.'),
      abstainedFlag: nullable({ type: 'boolean' }),
      abstention: obj({ detected: { type: 'boolean' }, reasons: arr({ type: 'string' }, 'Matched rules.') }, ['detected', 'reasons'], 'Abstention detection.'),
      warnings: arr({ type: 'string' }, 'Skipped parts of the response.'),
      errorCode: str('Why it failed.'),
      errorMessage: str('Redacted error message.'),
    },
    ['ok', 'latencyMs'],
    'The result of a test request.',
  ),
  JudgeInput: obj(
    {
      name: str('Name.', { minLength: 1, maxLength: 200 }),
      url: str('Full URL of an OpenAI-compatible chat completions endpoint. Only administrators see its query string and user part.'),
      model: str('Model name.'),
      timeoutMs: int('Time limit.', { minimum: 1000 }),
    },
    ['name', 'url', 'model'],
    'A judge to create or replace.',
  ),
  Judge: obj(
    {
      id: str('Stable UUID.', { format: 'uuid' }),
      name: str('Name.'),
      url: str('Chat completions URL.'),
      model: str('Model name.'),
      timeoutMs: int('Time limit.'),
      hasSecret: bool('Whether a credential is stored.'),
      version: int('Version, also sent as the ETag.', { minimum: 1 }),
      createdAt: str('Created.', { format: 'date-time' }),
      updatedAt: str('Last changed.', { format: 'date-time' }),
    },
    ['id', 'name', 'url', 'model', 'timeoutMs', 'hasSecret', 'version', 'createdAt', 'updatedAt'],
    'A model used for the optional subjective, model-based answer evaluation.',
  ),
  RunInput: obj(
    {
      datasetId: str('The dataset.'),
      endpointId: str('The endpoint.'),
      label: str('Label, such as "Candidate: reranker v2".', { maxLength: 200 }),
      kValues: arr(int('A cut-off.', { minimum: 1, maximum: 100 }), 'Cut-offs of the @k metrics.', { minItems: 1, maxItems: 10 }),
      concurrency: int('Questions asked at the same time.', { minimum: 1, maximum: 8 }),
      judgeId: nullable(str('A judge for the subjective answer evaluation; needs JUDGE_ENABLED and the dataset authorisation.')),
    },
    ['datasetId', 'endpointId'],
    'A run to start.',
  ),
  RetrievedSource: obj({ id: str('Source id.'), rank: num('Rank, 1 = first.'), score: nullable({ type: 'number' }) }, ['id', 'rank', 'score'], 'A retrieved source.'),
  RunSummary: obj(
    {
      questionCount: int('Questions.'),
      answerableCount: int('Answerable questions.'),
      abstainCount: int('Questions that should be declined.'),
      completed: int('Questions asked.'),
      errors: int('Failed requests.'),
      retrieval: obj(
        {
          kValues: arr({ type: 'integer' }, 'Cut-offs.'),
          evaluated: int('Answerable questions averaged over.'),
          graded: bool('Whether grades above 1 are used.'),
          meanRecall: byK('Mean recall@k.'),
          meanPrecision: byK('Mean precision@k.'),
          hitRate: byK('Hit rate@k.'),
          meanNdcg: byK('Mean nDCG@k.'),
          mrr: nullable({ type: 'number' }),
        },
        ['kValues', 'evaluated', 'graded', 'meanRecall', 'meanPrecision', 'hitRate', 'meanNdcg', 'mrr'],
        'Retrieval quality.',
      ),
      citations: { type: 'object', description: 'Citation checks: counts and rates.', additionalProperties: nullable({ type: 'number' }) },
      abstention: { type: 'object', description: 'Abstention checks: counts and rates.', additionalProperties: nullable({ type: 'number' }) },
      latency: { type: 'object', description: 'Latency in milliseconds.', additionalProperties: nullable({ type: 'number' }) },
      answers: nullable(
        obj(
          { judgeName: { type: 'string' }, model: { type: 'string' }, judged: { type: 'integer' }, errors: { type: 'integer' }, meanScore: nullable({ type: 'number' }) },
          ['judgeName', 'model', 'judged', 'errors', 'meanScore'],
          'Subjective, model-based answer evaluation.',
        ),
      ),
    },
    ['questionCount', 'answerableCount', 'abstainCount', 'completed', 'errors', 'retrieval', 'citations', 'abstention', 'latency', 'answers'],
    'Summary of a run, with retrieval, citations, abstention and the subjective evaluation apart.',
  ),
  Run: obj(
    {
      id: str('Stable UUID.', { format: 'uuid' }),
      datasetId: str('The dataset.'),
      datasetName: str('Dataset name at the start.'),
      endpointId: nullable({ type: 'string' }),
      endpoint: { type: 'object', description: 'The endpoint settings at the start, without the credential.' },
      judgeId: nullable({ type: 'string' }),
      judgeName: nullable({ type: 'string' }),
      label: str('Label.'),
      status: str('Status.', { enum: ['queued', 'running', 'completed', 'failed', 'cancelled'] }),
      kValues: arr({ type: 'integer' }, 'Cut-offs.'),
      concurrency: int('Questions at the same time.'),
      progress: obj({ done: { type: 'integer' }, total: { type: 'integer' } }, ['done', 'total'], 'Progress.'),
      summary: nullable(ref('RunSummary')),
      error: nullable({ type: 'string' }),
      demo: bool('Demo data.'),
      createdBy,
      createdAt: str('Created.', { format: 'date-time' }),
      startedAt: nullable(str('Started.', { format: 'date-time' })),
      finishedAt: nullable(str('Finished.', { format: 'date-time' })),
    },
    ['id', 'datasetId', 'datasetName', 'endpointId', 'endpoint', 'judgeId', 'judgeName', 'label', 'status', 'kValues', 'concurrency', 'progress', 'summary', 'error', 'demo', 'createdBy', 'createdAt', 'startedAt', 'finishedAt'],
    'An evaluation run.',
  ),
  RunResult: obj(
    {
      id: str('Result id.'),
      runId: str('The run.'),
      questionId: str('The question.'),
      position: int('Order.'),
      ref: str('Question reference.'),
      questionText: str('The question at the start of the run.'),
      kind: str('Kind.', { enum: ['answerable', 'abstain'] }),
      expectedSources: arr(ref('ExpectedSource'), 'Expected sources.'),
      status: str('Status.', { enum: ['pending', 'ok', 'error'] }),
      errorCode: nullable({ type: 'string' }),
      errorMessage: nullable({ type: 'string' }),
      latencyMs: nullable({ type: 'integer' }),
      retrieved: arr(ref('RetrievedSource'), 'Retrieved sources in rank order.'),
      answer: nullable({ type: 'string' }),
      citedIds: arr({ type: 'string' }, 'Cited ids.'),
      warnings: arr({ type: 'string' }, 'Skipped parts of the response.'),
      retrieval: nullable({ type: 'object', description: 'Retrieval metrics of the question.' }),
      citations: nullable({ type: 'object', description: 'Citation check of the answer.' }),
      abstention: nullable({ type: 'object', description: 'Abstention check.' }),
      judge: nullable({ type: 'object', description: 'Subjective, model-based verdict.' }),
    },
    ['id', 'runId', 'questionId', 'position', 'ref', 'questionText', 'kind', 'expectedSources', 'status', 'retrieved', 'citedIds', 'warnings'],
    'The result of one question.',
  ),
  Comparison: obj(
    {
      baseline: { type: 'object', description: 'The baseline run.' },
      candidate: { type: 'object', description: 'The candidate run.' },
      datasetId: str('The dataset.'),
      datasetName: str('Dataset name.'),
      kValues: arr({ type: 'integer' }, 'Cut-offs in both runs.'),
      aggregate: arr(
        obj(
          {
            metric: str('Metric key, such as mrr or recall@5.'),
            group: str('Group.', { enum: ['retrieval', 'citations', 'abstention', 'answers', 'operations'] }),
            higherIsBetter: { type: 'boolean' },
            baseline: nullable({ type: 'number' }),
            candidate: nullable({ type: 'number' }),
            delta: nullable({ type: 'number' }),
            change: str('Result.', { enum: ['improved', 'regressed', 'unchanged', 'not_comparable'] }),
          },
          ['metric', 'group', 'higherIsBetter', 'baseline', 'candidate', 'delta', 'change'],
          'A metric of both runs.',
        ),
        'Aggregate deltas.',
      ),
      questions: arr({ type: 'object' }, 'Per-question changes.'),
      counts: { type: 'object', description: 'Questions per status.', additionalProperties: { type: 'integer' } },
    },
    ['baseline', 'candidate', 'datasetId', 'datasetName', 'kValues', 'aggregate', 'questions', 'counts'],
    'Baseline versus candidate.',
  ),
  DemoInput: obj({ language: str('Language of the demo data.', { enum: ['en', 'fi'] }) }, [], 'Demo options.'),
  DemoResult: obj(
    { datasetId: { type: 'string' }, baselineRunId: { type: 'string' }, candidateRunId: { type: 'string' } },
    ['datasetId', 'baselineRunId', 'candidateRunId'],
    'The demo records.',
  ),
  DemoRemoved: obj({ datasets: { type: 'integer' }, endpoints: { type: 'integer' } }, ['datasets', 'endpoints'], 'Removed demo records.'),
  CsvImport: obj({ csv: str('CSV text with English or Finnish headings.', { minLength: 1 }) }, ['csv'], 'Questions as CSV.'),
  ImportCount: obj({ imported: { type: 'integer' } }, ['imported'], 'Number of questions added.'),
  DatasetDocument: obj(
    {
      format: str('Format.', { const: 'rag-quality-studio-dataset' }),
      formatVersion: int('Format version.', { const: 1 }),
      dataset: { type: 'object', description: 'Name, description, language and source id pattern.' },
      questions: arr({ type: 'object' }, 'Questions.'),
    },
    ['format', 'formatVersion', 'dataset', 'questions'],
    'A dataset as a JSON document (docs/export-formats.md).',
  ),
  ExportDocument: obj(
    {
      format: str('Format.', { const: 'rag-quality-studio-export' }),
      formatVersion: int('Format version.', { const: 1 }),
      app: str('App id.'),
      appVersion: str('App version.'),
      exportedAt: str('Time of export.', { format: 'date-time' }),
      users: arr({ type: 'object' }, 'Always empty: people, their passwords and the audit log are not exported.'),
      data: { type: 'object', description: 'Datasets, endpoints, judges and runs, without credentials or demo data.' },
      counts: { type: 'object', description: 'Record counts.', additionalProperties: { type: 'integer' } },
    },
    ['format', 'formatVersion', 'app', 'appVersion', 'exportedAt', 'users', 'data', 'counts'],
    'The whole installation (docs/export-formats.md).',
  ),
  ImportResult: obj({ imported: { type: 'object', description: 'Imported records.', additionalProperties: { type: 'integer' } } }, ['imported'], 'Result of an import.'),
};

const PLURALS: Record<string, string> = { RunResult: 'results', Person: 'people', AuditEntry: 'entries of the audit log' };
for (const name of ['Dataset', 'Question', 'Endpoint', 'Judge', 'Run', 'RunResult', 'Person', 'ProgramToken', 'AuditEntry']) {
  schemas[`${name}Page`] = obj(
    { items: arr(ref(name), 'The page.'), nextCursor: nullable(str('Pass as cursor for the next page; null on the last page.')) },
    ['items', 'nextCursor'],
    `A page of ${PLURALS[name] ?? `${name.toLowerCase()}s`}.`,
  );
}

const errorResponse = (description: string): Json => ({
  description,
  content: { 'application/json': { schema: ref('Error'), examples: { error: { summary: 'An error', value: EXAMPLE_ERROR } } } },
});

const responses: Record<string, Json> = {
  BadRequest: errorResponse('Invalid input (validation, invalid_json, unsupported_format, invalid_csv).'),
  Unauthorized: errorResponse('Sign in first (unauthorized), or the password or token is wrong.'),
  Forbidden: errorResponse('The level of the person does not allow it (not_allowed, not_own_work), the X-Requested-With header is missing on a change that has no bearer token (forbidden), or the host name is not allowed.'),
  NotFound: errorResponse('Not found.'),
  Conflict: errorResponse('Conflicts with the current state (see the code).'),
  PreconditionFailed: errorResponse('If-Match does not match the current version (version_mismatch).'),
  TooLarge: errorResponse('The body is too large.'),
  RateLimited: errorResponse('Too many requests; see Retry-After. Too many wrong passwords, codes or tokens (too_many_attempts): try again after 15 minutes.'),
};

const parameters: Record<string, Json> = {
  Id: { name: 'id', in: 'path', required: true, description: 'The record id.', schema: { type: 'string' } },
  Limit: { name: 'limit', in: 'query', description: 'Page size, 1–200 (default 50).', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 } },
  Cursor: { name: 'cursor', in: 'query', description: 'nextCursor of the previous page.', schema: { type: 'string' } },
  IfMatch: { name: 'If-Match', in: 'header', description: 'The version the change is based on, for example "3".', schema: { type: 'string' } },
  AcceptLanguage: { name: 'Accept-Language', in: 'header', description: 'fi or en: the language of error messages.', schema: { type: 'string' } },
  Lang: { name: 'lang', in: 'query', description: 'Language of a report or file (default from Accept-Language).', schema: { type: 'string', enum: ['en', 'fi'] } },
  Format: { name: 'format', in: 'query', description: 'File format (default json).', schema: { type: 'string', enum: ['json', 'csv', 'html'] } },
  IdempotencyKey: {
    name: 'Idempotency-Key',
    in: 'header',
    description: 'A value of the caller for this run, so that the request can be sent again without starting a second run.',
    schema: { type: 'string', minLength: 1, maxLength: 200, pattern: '^[!-~]+$' },
  },
  XRequestedWith: {
    name: 'X-Requested-With',
    in: 'header',
    description: 'Must be rag-quality-studio on changes that are not authenticated with a bearer token (CSRF protection).',
    schema: { type: 'string', const: 'rag-quality-studio' },
  },
};

const p = (name: string): Json => ({ $ref: `#/components/parameters/${name}` });
const r = (name: string): Json => ({ $ref: `#/components/responses/${name}` });
const etag = { ETag: { description: 'The version, for If-Match.', schema: { type: 'string' } } };

const content = (schema: Json, example?: { summary: string; value: unknown }): Json => ({
  'application/json': { schema, ...(example ? { examples: { example } } : {}) },
});

interface Op {
  id: string;
  tag: string;
  summary: string;
  description: string;
  params?: string[];
  body?: Json;
  bodyExample?: { summary: string; value: unknown };
  status?: string;
  response?: Json;
  responseExample?: { summary: string; value: unknown };
  responseDescription?: string;
  responseHeaders?: Json;
  responseContent?: Json;
  /** A second successful answer. */
  also?: Record<string, Json>;
  errors?: string[];
  security?: Json[];
  /** Who may use it; the tests compare it with what the server asks. Default: `accessOf`. */
  access?: Access;
}

const ADMIN_TAGS = ['endpoints', 'judges', 'admin', 'people'];
const accessOf = (o: Op): Access => o.access ?? (o.security ? 'public' : /^(get|list|export|compare)/.test(o.id) ? 'read' : ADMIN_TAGS.includes(o.tag) ? 'admin' : 'work');
const LEVELS: Record<Access, string> = {
  public: '',
  signedIn: ' Level: any.',
  read: ' Level: any.',
  work: ' Level: operator or administrator.',
  audit: ' Level: auditor or administrator.',
  admin: ' Level: administrator.',
};

function op(o: Op): Json {
  const write = o.body !== undefined || /^(create|update|delete|put|import|test|cancel|post)/.test(o.id);
  const access = accessOf(o);
  const errs = [...(o.errors ?? ['BadRequest', 'Unauthorized', 'Forbidden'])];
  // Every level reads; anything else can be refused because of the level.
  if (!['public', 'signedIn', 'read'].includes(access) && !errs.includes('Forbidden')) errs.push('Forbidden');
  if (!access.startsWith('p') && !errs.includes('Unauthorized')) errs.push('Unauthorized');
  const errorCodes: Record<string, string> = {
    BadRequest: '400',
    Unauthorized: '401',
    Forbidden: '403',
    NotFound: '404',
    Conflict: '409',
    PreconditionFailed: '412',
    TooLarge: '413',
    RateLimited: '429',
  };
  const status = o.status ?? '200';
  const success: Json = { description: o.responseDescription ?? 'Success.' };
  if (o.responseContent) success.content = o.responseContent;
  else if (o.response) success.content = content(o.response, o.responseExample);
  if (o.responseHeaders) success.headers = o.responseHeaders;
  return {
    tags: [o.tag],
    operationId: o.id,
    summary: o.summary,
    description: o.description + LEVELS[access],
    'x-access': access,
    ...(o.security ? { security: o.security } : {}),
    parameters: [...(o.params ?? []).map(p), p('AcceptLanguage'), ...(write ? [p('XRequestedWith')] : [])],
    ...(o.body ? { requestBody: { required: true, description: 'The request body.', content: content(o.body, o.bodyExample) } } : {}),
    responses: Object.fromEntries([[status, success], ...Object.entries(o.also ?? {}), ...errs.map((e) => [errorCodes[e]!, r(e)] as [string, Json]).sort((a, b) => a[0].localeCompare(b[0]))]),
  };
}

const file = (description: string): Json => ({
  description,
  content: {
    'application/json': { schema: { type: 'object' } },
    'text/csv': { schema: { type: 'string' } },
    'text/html': { schema: { type: 'string' } },
  },
});

export function openApiDocument(version: string): Json {
  const paths: Record<string, Json> = {
    '/openapi.json': {
      get: op({
        id: 'getOpenApi',
        tag: 'meta',
        summary: 'This document',
        description: 'The OpenAPI 3.1 description of this API. Needs no signing in.',
        security: [],
        response: { type: 'object' },
        responseDescription: 'The OpenAPI document.',
        errors: [],
      }),
    },
    '/info': {
      get: op({
        id: 'getInfo',
        tag: 'meta',
        summary: 'Installation info',
        description: 'Version, settings that change the interface, who is signed in and what they may do. Needs no signing in.',
        security: [],
        response: ref('AppInfo'),
        errors: [],
      }),
    },
    '/setup': {
      post: op({
        id: 'postSetup',
        tag: 'people',
        summary: 'Make the first administrator',
        description:
          'Needs the setup code (SETUP_CODE, or the one that the server wrote to its log), or the administrator token as a bearer token or a session. Signs the new administrator in. From then on everybody signs in. Refused with 409 already_set_up afterwards. 10 requests a minute.',
        security: [],
        body: ref('SetupInput'),
        bodyExample: { summary: 'The first administrator', value: { code: 'given-in-SETUP_CODE', name: 'Aino Example', email: 'aino@example.com', password: 'a long password' } },
        status: '201',
        response: ref('Person'),
        responseDescription: 'Made and signed in.',
        errors: ['BadRequest', 'Forbidden', 'NotFound', 'Conflict', 'RateLimited'],
      }),
    },
    '/me/password': {
      put: op({
        id: 'putOwnPassword',
        tag: 'people',
        summary: 'Change the own password',
        description: 'Needs the present password (400 current_password). Ends the other sessions of the person.',
        access: 'signedIn',
        body: ref('OwnPasswordInput'),
        status: '204',
        responseDescription: 'Changed.',
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'Conflict', 'RateLimited'],
      }),
    },
    '/people': {
      get: op({ id: 'listPeople', tag: 'people', summary: 'List people', description: 'Newest first, closed accounts too.', access: 'audit', params: ['Limit', 'Cursor'], response: ref('PersonPage') }),
      post: op({
        id: 'createPerson',
        tag: 'people',
        summary: 'Add a person',
        description: 'Nothing is sent by email: give the password to the person yourself. The first administrator is made with POST /setup (409 setup_required).',
        body: ref('NewPersonInput'),
        bodyExample: { summary: 'An auditor', value: { name: 'Eero Example', email: 'eero@example.com', role: 'auditor', password: 'a long password' } },
        status: '201',
        response: ref('Person'),
        responseHeaders: etag,
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'Conflict'],
      }),
    },
    '/people/{id}': {
      parameters: [p('Id')],
      get: op({ id: 'getPerson', tag: 'people', summary: 'Get a person', description: 'One person.', access: 'audit', response: ref('Person'), responseHeaders: etag, errors: ['Unauthorized', 'NotFound'] }),
      put: op({
        id: 'updatePerson',
        tag: 'people',
        summary: 'Change a person',
        description: 'Name, email address, level, and closing or opening the account; all of it takes effect at once. The last administrator who can sign in cannot be closed or given another level (409 last_admin).',
        params: ['IfMatch'],
        body: ref('PersonInput'),
        response: ref('Person'),
        responseHeaders: etag,
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'Conflict', 'PreconditionFailed'],
      }),
    },
    '/people/{id}/password': {
      parameters: [p('Id')],
      put: op({
        id: 'putPersonPassword',
        tag: 'people',
        summary: 'Give a person a new password',
        description: 'Ends the sessions of the person.',
        body: ref('PasswordInput'),
        status: '204',
        responseDescription: 'Changed.',
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound'],
      }),
    },
    '/tokens': {
      get: op({
        id: 'listTokens',
        tag: 'people',
        summary: 'List the tokens of programs',
        description: 'Newest first, also those that have expired. The tokens themselves are not kept.',
        access: 'audit',
        params: ['Limit', 'Cursor'],
        response: ref('ProgramTokenPage'),
      }),
      post: op({
        id: 'createToken',
        tag: 'people',
        summary: 'Make a token for a program',
        description: 'The answer has the token, and it is not told again. While nobody signs in, no tokens are made (409 setup_required).',
        body: ref('ProgramTokenInput'),
        bodyExample: { summary: 'A nightly job', value: { name: 'Nightly job', role: 'operator', days: 90 } },
        status: '201',
        response: ref('NewProgramToken'),
        responseDescription: 'Made.',
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'Conflict'],
      }),
    },
    '/tokens/{id}': {
      parameters: [p('Id')],
      delete: op({
        id: 'deleteToken',
        tag: 'people',
        summary: 'Revoke a token of a program',
        description: 'It works no more from the next request on.',
        status: '204',
        responseDescription: 'Revoked.',
        errors: ['Unauthorized', 'Forbidden', 'NotFound'],
      }),
    },
    '/audit': {
      get: op({
        id: 'listAudit',
        tag: 'people',
        summary: 'The audit log',
        description: 'Who did what, to what and when, newest first. Entries cannot be changed; those older than AUDIT_RETENTION_DAYS are removed.',
        access: 'audit',
        params: ['Limit', 'Cursor'],
        response: ref('AuditEntryPage'),
      }),
    },
    '/settings': {
      get: op({
        id: 'getSettings',
        tag: 'people',
        summary: 'Settings of the server',
        description: 'What the environment variables say, without the values of secrets.',
        access: 'audit',
        response: ref('ServerSettings'),
        errors: ['Unauthorized'],
      }),
    },
    '/session': {
      post: op({
        id: 'postSession',
        tag: 'meta',
        summary: 'Sign in',
        description: 'Starts a session of the web interface (an HttpOnly, SameSite=Strict cookie, 12 hours). After the first administrator has been made, ADMIN_TOKEN is only for programs, as a bearer token, and is refused here (409 token_for_programs). 10 requests a minute, and at most 10 wrong attempts in 15 minutes.',
        security: [],
        body: ref('SessionInput'),
        status: '204',
        responseDescription: 'Signed in.',
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'Conflict', 'RateLimited'],
      }),
      delete: op({
        id: 'deleteSession',
        tag: 'meta',
        summary: 'Sign out',
        description: 'Ends the session of the web interface.',
        security: [],
        status: '204',
        responseDescription: 'Signed out.',
        also: { '200': { description: 'Signed out here. The session came from single sign-on, and the browser signs out of it at this address.', content: content(ref('SignOutResult')) } },
        errors: ['Forbidden'],
      }),
    },
    '/datasets': {
      get: op({
        id: 'listDatasets',
        tag: 'datasets',
        summary: 'List datasets',
        description: 'Newest first.',
        params: ['Limit', 'Cursor'],
        response: ref('DatasetPage'),
        responseExample: { summary: 'One page', value: { items: [EXAMPLE_DATASET], nextCursor: null } },
      }),
      post: op({
        id: 'createDataset',
        tag: 'datasets',
        summary: 'Create a dataset',
        description: 'The authorisation to send content to a model (judgeAuthorised) is off unless given here.',
        body: ref('DatasetInput'),
        bodyExample: { summary: 'A dataset', value: { name: 'Staff handbook assistant', language: 'en' } },
        status: '201',
        response: ref('Dataset'),
        responseExample: { summary: 'The new dataset', value: { ...EXAMPLE_DATASET, version: 1, questionCount: 0 } },
        responseHeaders: etag,
      }),
    },
    '/datasets/import': {
      post: op({
        id: 'importDataset',
        tag: 'datasets',
        summary: 'Import a dataset document',
        description: 'Creates a new dataset with new ids from a rag-quality-studio-dataset document. A newer formatVersion is refused; nothing is written on an invalid document.',
        body: ref('DatasetDocument'),
        status: '201',
        response: ref('Dataset'),
        responseHeaders: etag,
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'TooLarge'],
      }),
    },
    '/datasets/{id}': {
      parameters: [p('Id')],
      get: op({ id: 'getDataset', tag: 'datasets', summary: 'Get a dataset', description: 'One dataset.', response: ref('Dataset'), responseHeaders: etag, errors: ['Unauthorized', 'NotFound'] }),
      put: op({
        id: 'updateDataset',
        tag: 'datasets',
        summary: 'Replace a dataset',
        description: 'Replaces the dataset settings. Send If-Match to refuse a change based on an older version.',
        params: ['IfMatch'],
        body: ref('DatasetInput'),
        response: ref('Dataset'),
        responseHeaders: etag,
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'PreconditionFailed'],
      }),
      delete: op({
        id: 'deleteDataset',
        tag: 'datasets',
        summary: 'Delete a dataset',
        description: 'Deletes the dataset, its questions and its runs. Refused while a run of it is in progress. An operator can delete only a dataset that is their own and has no runs of others (403 not_own_work).',
        params: ['IfMatch'],
        status: '204',
        responseDescription: 'Deleted.',
        errors: ['Unauthorized', 'Forbidden', 'NotFound', 'Conflict', 'PreconditionFailed'],
      }),
    },
    '/datasets/{id}/export': {
      parameters: [p('Id')],
      get: op({
        id: 'exportDataset',
        tag: 'datasets',
        summary: 'Export a dataset',
        description: 'As a rag-quality-studio-dataset JSON document, or its questions as CSV (format=csv) in the language of lang.',
        params: ['Format', 'Lang'],
        responseContent: file('The file, as an attachment.').content as Json,
        responseDescription: 'The file, as an attachment.',
        errors: ['Unauthorized', 'NotFound'],
      }),
    },
    '/datasets/{id}/questions': {
      parameters: [p('Id')],
      get: op({
        id: 'listQuestions',
        tag: 'questions',
        summary: 'List questions',
        description: 'In dataset order.',
        params: ['Limit', 'Cursor'],
        response: ref('QuestionPage'),
        responseExample: { summary: 'One page', value: { items: [EXAMPLE_QUESTION], nextCursor: null } },
        errors: ['BadRequest', 'Unauthorized', 'NotFound'],
      }),
      post: op({
        id: 'createQuestion',
        tag: 'questions',
        summary: 'Add a question',
        description: 'An answerable question needs at least one expected source; an abstention question has none.',
        body: ref('QuestionInput'),
        bodyExample: {
          summary: 'An answerable question',
          value: { ref: 'q-001', text: EXAMPLE_QUESTION.text, kind: 'answerable', expectedSources: EXAMPLE_QUESTION.expectedSources },
        },
        status: '201',
        response: ref('Question'),
        responseExample: { summary: 'The new question', value: EXAMPLE_QUESTION },
        responseHeaders: etag,
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'Conflict'],
      }),
    },
    '/datasets/{id}/questions/import': {
      parameters: [p('Id')],
      post: op({
        id: 'importQuestions',
        tag: 'questions',
        summary: 'Import questions from CSV',
        description: 'Adds every row or none. Columns are listed in docs/export-formats.md.',
        body: ref('CsvImport'),
        status: '201',
        response: ref('ImportCount'),
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'Conflict', 'TooLarge'],
      }),
    },
    '/questions/{id}': {
      parameters: [p('Id')],
      get: op({ id: 'getQuestion', tag: 'questions', summary: 'Get a question', description: 'One question.', response: ref('Question'), responseHeaders: etag, errors: ['Unauthorized', 'NotFound'] }),
      put: op({
        id: 'updateQuestion',
        tag: 'questions',
        summary: 'Replace a question',
        description: 'Send If-Match to refuse a change based on an older version. Past runs keep the question as it was.',
        params: ['IfMatch'],
        body: ref('QuestionInput'),
        response: ref('Question'),
        responseHeaders: etag,
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'Conflict', 'PreconditionFailed'],
      }),
      delete: op({
        id: 'deleteQuestion',
        tag: 'questions',
        summary: 'Delete a question',
        description: 'Past runs keep their copy of the question.',
        params: ['IfMatch'],
        status: '204',
        responseDescription: 'Deleted.',
        errors: ['Unauthorized', 'Forbidden', 'NotFound', 'PreconditionFailed'],
      }),
    },
    '/endpoints': {
      get: op({ id: 'listEndpoints', tag: 'endpoints', summary: 'List endpoints', description: 'Newest first. Credentials are never returned.', params: ['Limit', 'Cursor'], response: ref('EndpointPage') }),
      post: op({
        id: 'createEndpoint',
        tag: 'endpoints',
        summary: 'Create an endpoint',
        description: 'A REST endpoint (URL, request template and response mapping) or a fixture endpoint (canned responses). The address is checked against SSRF rules again when each request is made.',
        body: ref('EndpointInput'),
        status: '201',
        response: ref('Endpoint'),
        responseHeaders: etag,
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'TooLarge'],
      }),
    },
    '/endpoints/{id}': {
      parameters: [p('Id')],
      get: op({ id: 'getEndpoint', tag: 'endpoints', summary: 'Get an endpoint', description: 'One endpoint, without its credential.', response: ref('Endpoint'), responseHeaders: etag, errors: ['Unauthorized', 'NotFound'] }),
      put: op({
        id: 'updateEndpoint',
        tag: 'endpoints',
        summary: 'Replace an endpoint',
        description: 'The stored credential is kept. Send If-Match to refuse a change based on an older version.',
        params: ['IfMatch'],
        body: ref('EndpointInput'),
        response: ref('Endpoint'),
        responseHeaders: etag,
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'PreconditionFailed', 'TooLarge'],
      }),
      delete: op({
        id: 'deleteEndpoint',
        tag: 'endpoints',
        summary: 'Delete an endpoint',
        description: 'Past runs keep a copy of its settings. Refused while a run uses it.',
        params: ['IfMatch'],
        status: '204',
        responseDescription: 'Deleted.',
        errors: ['Unauthorized', 'Forbidden', 'NotFound', 'Conflict', 'PreconditionFailed'],
      }),
    },
    '/endpoints/{id}/secret': {
      parameters: [p('Id')],
      put: op({
        id: 'putEndpointSecret',
        tag: 'endpoints',
        summary: 'Store the credential',
        description: 'Encrypted with SECRET_KEY (AES-256-GCM) and never returned; 409 secret_key_missing without SECRET_KEY.',
        body: ref('SecretInput'),
        response: ref('Endpoint'),
        responseHeaders: etag,
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'Conflict'],
      }),
      delete: op({
        id: 'deleteEndpointSecret',
        tag: 'endpoints',
        summary: 'Remove the credential',
        description: 'Deletes the stored credential.',
        response: ref('Endpoint'),
        responseHeaders: etag,
        errors: ['Unauthorized', 'Forbidden', 'NotFound'],
      }),
    },
    '/endpoints/{id}/test': {
      parameters: [p('Id')],
      post: op({
        id: 'testEndpoint',
        tag: 'endpoints',
        summary: 'Send a test question',
        description: 'Sends one question and shows how the response maps. Failures are answered with ok false, a code and a redacted message. 30 requests a minute.',
        body: ref('EndpointTestInput'),
        response: ref('EndpointTestResult'),
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'RateLimited'],
      }),
    },
    '/judges': {
      get: op({ id: 'listJudges', tag: 'judges', summary: 'List judges', description: 'Models for the optional subjective, model-based answer evaluation.', params: ['Limit', 'Cursor'], response: ref('JudgePage') }),
      post: op({
        id: 'createJudge',
        tag: 'judges',
        summary: 'Create a judge',
        description: 'An OpenAI-compatible chat completions endpoint. Refused with 409 judge_disabled unless JUDGE_ENABLED is on.',
        body: ref('JudgeInput'),
        status: '201',
        response: ref('Judge'),
        responseHeaders: etag,
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'Conflict'],
      }),
    },
    '/judges/{id}': {
      parameters: [p('Id')],
      get: op({ id: 'getJudge', tag: 'judges', summary: 'Get a judge', description: 'One judge, without its credential.', response: ref('Judge'), responseHeaders: etag, errors: ['Unauthorized', 'NotFound'] }),
      put: op({
        id: 'updateJudge',
        tag: 'judges',
        summary: 'Replace a judge',
        description: 'Send If-Match to refuse a change based on an older version.',
        params: ['IfMatch'],
        body: ref('JudgeInput'),
        response: ref('Judge'),
        responseHeaders: etag,
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'Conflict', 'PreconditionFailed'],
      }),
      delete: op({
        id: 'deleteJudge',
        tag: 'judges',
        summary: 'Delete a judge',
        description: 'Past runs keep its name.',
        params: ['IfMatch'],
        status: '204',
        responseDescription: 'Deleted.',
        errors: ['Unauthorized', 'Forbidden', 'NotFound', 'PreconditionFailed'],
      }),
    },
    '/judges/{id}/secret': {
      parameters: [p('Id')],
      put: op({
        id: 'putJudgeSecret',
        tag: 'judges',
        summary: 'Store the credential',
        description: 'Encrypted with SECRET_KEY and never returned.',
        body: ref('SecretInput'),
        response: ref('Judge'),
        responseHeaders: etag,
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'Conflict'],
      }),
      delete: op({ id: 'deleteJudgeSecret', tag: 'judges', summary: 'Remove the credential', description: 'Deletes the stored credential.', response: ref('Judge'), responseHeaders: etag, errors: ['Unauthorized', 'Forbidden', 'NotFound'] }),
    },
    '/runs': {
      get: op({
        id: 'listRuns',
        tag: 'runs',
        summary: 'Run history',
        description: 'Newest first; datasetId narrows to one dataset.',
        params: ['Limit', 'Cursor'],
        response: ref('RunPage'),
      }),
      post: op({
        id: 'createRun',
        tag: 'runs',
        summary: 'Start a run',
        description:
          'Takes a snapshot of the dataset and asks every question in the background; poll the run for progress. A judge needs JUDGE_ENABLED (409 judge_disabled) and the dataset authorisation (409 judge_not_authorised). With an Idempotency-Key that the same person or program has used for the same content, the answer is 200 and the run that it started; with other content it is 409 idempotency_key_reused. The key is kept as long as the run.',
        params: ['IdempotencyKey'],
        body: ref('RunInput'),
        bodyExample: { summary: 'A run', value: { datasetId: EXAMPLE_DATASET.id, endpointId: '5d0c9a1e-2b3f-4c6d-8e7f-9a0b1c2d3e4f', label: 'Candidate: reranker v2', kValues: [1, 3, 5, 10] } },
        status: '202',
        response: ref('Run'),
        responseDescription: 'The queued run.',
        also: { '200': { description: 'The run that the same Idempotency-Key started earlier, as it is now.', content: content(ref('Run')) } },
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'Conflict'],
      }),
    },
    '/runs/{id}': {
      parameters: [p('Id')],
      get: op({ id: 'getRun', tag: 'runs', summary: 'Get a run', description: 'Status, progress and, when finished, the summary.', response: ref('Run'), errors: ['Unauthorized', 'NotFound'] }),
      delete: op({
        id: 'deleteRun',
        tag: 'runs',
        summary: 'Delete a run',
        description: 'Refused while the run is in progress. An operator can delete only their own runs (403 not_own_work).',
        status: '204',
        responseDescription: 'Deleted.',
        errors: ['Unauthorized', 'Forbidden', 'NotFound', 'Conflict'],
      }),
    },
    '/runs/{id}/cancel': {
      parameters: [p('Id')],
      post: op({
        id: 'cancelRun',
        tag: 'runs',
        summary: 'Cancel a run',
        description: 'Stops asking questions; the summary covers the questions already answered.',
        response: ref('Run'),
        errors: ['Unauthorized', 'Forbidden', 'NotFound', 'Conflict'],
      }),
    },
    '/runs/{id}/results': {
      parameters: [p('Id')],
      get: op({
        id: 'listRunResults',
        tag: 'runs',
        summary: 'Results of a run',
        description: 'One per question, in dataset order.',
        params: ['Limit', 'Cursor'],
        response: ref('RunResultPage'),
        errors: ['BadRequest', 'Unauthorized', 'NotFound'],
      }),
    },
    '/runs/{id}/report': {
      parameters: [p('Id')],
      get: op({
        id: 'getRunReport',
        tag: 'reports',
        summary: 'Run report',
        description: 'JSON, CSV or a self-contained HTML report with retrieval, citation, abstention and (when used) subjective answer evaluation in separate sections.',
        params: ['Format', 'Lang'],
        responseContent: file('The report, as an attachment.').content as Json,
        responseDescription: 'The report, as an attachment.',
        errors: ['BadRequest', 'Unauthorized', 'NotFound', 'Conflict'],
      }),
    },
    '/comparisons': {
      get: op({
        id: 'compareRuns',
        tag: 'reports',
        summary: 'Compare two runs',
        description: 'Baseline versus candidate of the same dataset: aggregate deltas and per-question changes with regressions.',
        params: ['Baseline', 'Candidate'],
        response: ref('Comparison'),
        errors: ['BadRequest', 'Unauthorized', 'NotFound', 'Conflict'],
      }),
    },
    '/comparisons/report': {
      get: op({
        id: 'getComparisonReport',
        tag: 'reports',
        summary: 'Comparison report',
        description: 'The comparison as JSON, CSV or self-contained HTML.',
        params: ['Baseline', 'Candidate', 'Format', 'Lang'],
        responseContent: file('The report, as an attachment.').content as Json,
        responseDescription: 'The report, as an attachment.',
        errors: ['BadRequest', 'Unauthorized', 'NotFound', 'Conflict'],
      }),
    },
    '/demo': {
      post: op({
        id: 'createDemo',
        tag: 'admin',
        summary: 'Load the demo',
        description: 'Creates an invented dataset, two fixture endpoints and a finished baseline and candidate run, in the given language. An earlier demo is removed first.',
        body: ref('DemoInput'),
        status: '201',
        response: ref('DemoResult'),
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'RateLimited'],
      }),
      delete: op({ id: 'deleteDemo', tag: 'admin', summary: 'Remove the demo', description: 'Deletes every demo record.', response: ref('DemoRemoved'), errors: ['Unauthorized', 'Forbidden', 'Conflict'] }),
    },
    '/export': {
      get: op({
        id: 'exportInstallation',
        tag: 'admin',
        access: 'admin',
        summary: 'Export everything',
        description: 'All datasets, endpoints, judges and runs as one rag-quality-studio-export document, without credentials, people, the audit log or demo data.',
        response: ref('ExportDocument'),
        errors: ['Unauthorized'],
      }),
    },
    '/import': {
      post: op({
        id: 'importInstallation',
        tag: 'admin',
        summary: 'Import everything',
        description: 'Imports an export into an empty installation, all or nothing, keeping ids. Credentials must be stored again.',
        body: ref('ExportDocument'),
        response: ref('ImportResult'),
        errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'Conflict', 'TooLarge'],
      }),
    },
  };

  return {
    openapi: '3.1.0',
    info: {
      title: 'RAG Quality Studio API',
      version,
      summary: 'Evaluation datasets, RAG endpoint adapters, runs, comparisons and reports.',
      description:
        'The versioned API of RAG Quality Studio. It follows the JSP-IT interoperability standard 1.0.0: stable UUIDs, cursor pages, errors with a stable code and a message in the language of Accept-Language, ETag and If-Match on records, and unknown request fields ignored. A program sends ADMIN_TOKEN as a bearer token, which gives the rights of an administrator; people sign in to the web interface. Until ADMIN_TOKEN, SETUP_CODE or single sign-on is set or the first administrator has been made, the API needs no credentials: keep it on localhost. Metric scores describe retrieval and citation behaviour; they do not prove that answers are factually accurate.',
      license: { name: 'MIT', identifier: 'MIT' },
      contact: { name: 'RAG Quality Studio', url: 'https://github.com/JSP-IT/rag-quality-studio' },
    },
    servers: [{ url: '/api/v1', description: 'This installation.' }],
    security: [{ bearer: [] }, { session: [] }, {}],
    tags: [
      { name: 'meta', description: 'This document, installation info and sessions.' },
      { name: 'people', description: 'People and their levels, the audit log and the settings of the server. With only single sign-on (AUTH_LOCAL_LOGIN=false) there are no passwords, and setting them and adding people is refused with 404 local_login_off.' },
      { name: 'datasets', description: 'Evaluation datasets.' },
      { name: 'questions', description: 'Questions with expected sources.' },
      { name: 'endpoints', description: 'RAG endpoints: the REST and fixture adapters.' },
      { name: 'judges', description: 'Optional models for the subjective, model-based answer evaluation.' },
      { name: 'runs', description: 'Evaluation runs and their results.' },
      { name: 'reports', description: 'Reports and baseline versus candidate comparisons.' },
      { name: 'admin', description: 'Demo data, export and import.' },
    ],
    paths,
    components: {
      schemas,
      responses,
      parameters: {
        ...parameters,
        Baseline: { name: 'baseline', in: 'query', required: true, description: 'The baseline run id.', schema: { type: 'string' } },
        Candidate: { name: 'candidate', in: 'query', required: true, description: 'The candidate run id.', schema: { type: 'string' } },
      },
      securitySchemes: {
        bearer: { type: 'http', scheme: 'bearer', description: 'A token of a program (rqs_…) with the rights of its level, or the administrator token (ADMIN_TOKEN), when set, with every right. A token that is wrong, expired or revoked is refused with 401, also where nobody has to sign in.' },
        session: { type: 'apiKey', in: 'cookie', name: 'rqs_session', description: 'The session of the web interface.' },
      },
    },
  };
}
