// The client of the server's REST API (/api/v1). Every request that changes something carries the header the server
// requires against cross-site requests; the session cookie is HttpOnly and sent by the browser.
import type {
  AppInfo,
  AuditEntry,
  Baseline,
  Comparison,
  Criteria,
  CriteriaRecord,
  Dataset,
  Endpoint,
  Judge,
  Language,
  Person,
  ProgramToken,
  Question,
  Role,
  Run,
  RunResult,
  ServerSettings,
  TokenRole,
} from '../server/src/domain/types.ts';

export type * from '../server/src/domain/types.ts';

/** Relative to the page, so the app also works behind a reverse proxy under a sub-path. */
export const API = 'api/v1';

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ApiIssue {
  path: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues: ApiIssue[] = [],
  ) {
    super(message);
  }
}

let language: Language = 'en';
/** The language of the server's error messages. */
export function setApiLanguage(value: Language): void {
  language = value;
}

/** Called when the session has ended (401) or the level does not allow something (403): what the page knows is old. */
let onRefused: (signedOut: boolean) => void = () => undefined;
export function setRefusedHandler(handler: (signedOut: boolean) => void): void {
  onRefused = handler;
}

interface Options {
  body?: unknown;
  version?: number;
}

export async function request<T>(method: string, path: string, options: Options = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', 'Accept-Language': language };
  if (method !== 'GET') headers['X-Requested-With'] = 'rag-quality-studio';
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.version !== undefined) headers['If-Match'] = `"${options.version}"`;
  const response = await fetch(`${API}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    credentials: 'same-origin',
  });
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const err = (data ?? {}) as { error?: string; message?: string; issues?: ApiIssue[] };
    if (response.status === 401 && path !== '/session') onRefused(true);
    if (err.error === 'not_allowed') onRefused(false);
    throw new ApiError(response.status, err.error ?? 'internal', err.message ?? response.statusText, err.issues ?? []);
  }
  return data as T;
}

/** Every item of a paged list, following the cursors. */
export async function all<T>(path: string): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  const sep = path.includes('?') ? '&' : '?';
  do {
    const page: Page<T> = await request<Page<T>>('GET', `${path}${sep}limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

export type DatasetBody = Pick<Dataset, 'name' | 'description' | 'language' | 'sourceIdPattern' | 'judgeAuthorised'>;
export type QuestionBody = Pick<Question, 'ref' | 'text' | 'kind' | 'expectedSources' | 'referenceAnswer' | 'tags' | 'notes' | 'critical'>;
export type EndpointBody = Pick<Endpoint, 'name' | 'description' | 'adapter' | 'settings'>;
export type JudgeBody = Pick<Judge, 'name' | 'url' | 'model' | 'timeoutMs'>;
export interface RunBody {
  datasetId: string;
  endpointId: string;
  label: string;
  kValues: number[];
  concurrency: number;
  judgeId: string | null;
}

export interface EndpointTestResult {
  ok: boolean;
  latencyMs: number;
  retrieved?: { id: string; rank: number; score: number | null }[];
  answer?: string | null;
  citedIds?: string[];
  abstainedFlag?: boolean | null;
  abstention?: { detected: boolean; reasons: string[] };
  warnings?: string[];
  errorCode?: string;
  errorMessage?: string;
}

const q = encodeURIComponent;

export const api = {
  info: () => request<AppInfo>('GET', '/info'),
  signIn: (body: { token: string } | { email: string; password: string }) => request<void>('POST', '/session', { body }),
  /** After single sign-on the answer has the address where the browser signs out of it too. */
  signOut: () => request<{ signOutUrl: string } | undefined>('DELETE', '/session'),
  setup: (body: { code: string; name: string; email: string; password: string }) => request<Person>('POST', '/setup', { body }),
  changeOwnPassword: (current: string, password: string) => request<void>('PUT', '/me/password', { body: { current, password } }),

  people: () => all<Person>('/people'),
  createPerson: (body: { name: string; email: string; role: Role; password: string }) => request<Person>('POST', '/people', { body }),
  updatePerson: (id: string, body: Pick<Person, 'name' | 'email' | 'role' | 'closed'>, version: number) => request<Person>('PUT', `/people/${q(id)}`, { body, version }),
  resetPassword: (id: string, password: string) => request<void>('PUT', `/people/${q(id)}/password`, { body: { password } }),
  tokens: () => all<ProgramToken>('/tokens'),
  createToken: (body: { name: string; role: TokenRole; days: number }) => request<ProgramToken & { token: string }>('POST', '/tokens', { body }),
  revokeToken: (id: string) => request<void>('DELETE', `/tokens/${q(id)}`),
  audit: (cursor: string | null) => request<Page<AuditEntry>>('GET', `/audit?limit=50${cursor ? `&cursor=${q(cursor)}` : ''}`),
  serverSettings: () => request<ServerSettings>('GET', '/settings'),

  datasets: () => all<Dataset>('/datasets'),
  dataset: (id: string) => request<Dataset>('GET', `/datasets/${q(id)}`),
  createDataset: (body: Partial<DatasetBody> & { name: string }) => request<Dataset>('POST', '/datasets', { body }),
  updateDataset: (id: string, body: DatasetBody, version: number) => request<Dataset>('PUT', `/datasets/${q(id)}`, { body, version }),
  deleteDataset: (id: string, version: number) => request<void>('DELETE', `/datasets/${q(id)}`, { version }),
  importDataset: (document: unknown) => request<Dataset>('POST', '/datasets/import', { body: document }),
  questions: (datasetId: string) => all<Question>(`/datasets/${q(datasetId)}/questions`),
  createQuestion: (datasetId: string, body: QuestionBody) => request<Question>('POST', `/datasets/${q(datasetId)}/questions`, { body }),
  updateQuestion: (id: string, body: QuestionBody, version: number) => request<Question>('PUT', `/questions/${q(id)}`, { body, version }),
  deleteQuestion: (id: string, version: number) => request<void>('DELETE', `/questions/${q(id)}`, { version }),
  importQuestions: (datasetId: string, csv: string) => request<{ imported: number }>('POST', `/datasets/${q(datasetId)}/questions/import`, { body: { csv } }),

  endpoints: () => all<Endpoint>('/endpoints'),
  endpoint: (id: string) => request<Endpoint>('GET', `/endpoints/${q(id)}`),
  createEndpoint: (body: EndpointBody) => request<Endpoint>('POST', '/endpoints', { body }),
  updateEndpoint: (id: string, body: EndpointBody, version: number) => request<Endpoint>('PUT', `/endpoints/${q(id)}`, { body, version }),
  deleteEndpoint: (id: string, version: number) => request<void>('DELETE', `/endpoints/${q(id)}`, { version }),
  setEndpointSecret: (id: string, secret: string) => request<Endpoint>('PUT', `/endpoints/${q(id)}/secret`, { body: { secret } }),
  removeEndpointSecret: (id: string) => request<Endpoint>('DELETE', `/endpoints/${q(id)}/secret`),
  testEndpoint: (id: string, question: string, questionRef: string) =>
    request<EndpointTestResult>('POST', `/endpoints/${q(id)}/test`, { body: { question, questionRef } }),

  judges: () => all<Judge>('/judges'),
  createJudge: (body: JudgeBody) => request<Judge>('POST', '/judges', { body }),
  deleteJudge: (id: string, version: number) => request<void>('DELETE', `/judges/${q(id)}`, { version }),
  setJudgeSecret: (id: string, secret: string) => request<Judge>('PUT', `/judges/${q(id)}/secret`, { body: { secret } }),

  runs: (datasetId?: string) => all<Run>(datasetId ? `/runs?datasetId=${q(datasetId)}` : '/runs'),
  run: (id: string) => request<Run>('GET', `/runs/${q(id)}`),
  createRun: (body: RunBody) => request<Run>('POST', '/runs', { body }),
  cancelRun: (id: string) => request<Run>('POST', `/runs/${q(id)}/cancel`),
  deleteRun: (id: string) => request<void>('DELETE', `/runs/${q(id)}`),
  results: (id: string) => all<RunResult>(`/runs/${q(id)}/results`),
  comparison: (baseline: string, candidate: string) => request<Comparison>('GET', `/comparisons?baseline=${q(baseline)}&candidate=${q(candidate)}`),

  criteria: (datasetId: string, endpointId: string) => request<CriteriaRecord>('GET', `/datasets/${q(datasetId)}/criteria/${q(endpointId)}`),
  setCriteria: (datasetId: string, endpointId: string, body: Criteria, version: number) =>
    request<CriteriaRecord>('PUT', `/datasets/${q(datasetId)}/criteria/${q(endpointId)}`, { body, version }),
  /** The approval in force and the earlier ones. */
  baselines: (datasetId: string, endpointId: string) => all<Baseline>(`/baselines?datasetId=${q(datasetId)}&endpointId=${q(endpointId)}&history=true`),
  approveBaseline: (runId: string, comment: string) => request<Baseline>('POST', '/baselines', { body: { runId, comment } }),
  removeBaseline: (id: string) => request<void>('DELETE', `/baselines/${q(id)}`),
  judgeRun: (id: string) => request<unknown>('POST', `/runs/${q(id)}/verdict`),
  acceptRun: (id: string, comment: string) => request<unknown>('PUT', `/runs/${q(id)}/acceptance`, { body: { comment } }),
  removeAcceptance: (id: string) => request<unknown>('DELETE', `/runs/${q(id)}/acceptance`),

  loadDemo: (lang: Language) => request<{ datasetId: string; baselineRunId: string; candidateRunId: string }>('POST', '/demo', { body: { language: lang } }),
  removeDemo: () => request<{ datasets: number; endpoints: number }>('DELETE', '/demo'),
  importInstallation: (document: unknown) => request<{ imported: Record<string, number> }>('POST', '/import', { body: document }),
};

/** Download links (GET; the session cookie authorises them). */
export const links = {
  runReport: (id: string, format: 'json' | 'csv' | 'html', lang: Language) => `${API}/runs/${q(id)}/report?format=${format}&lang=${lang}`,
  comparisonReport: (baseline: string, candidate: string, format: 'json' | 'csv' | 'html', lang: Language) =>
    `${API}/comparisons/report?baseline=${q(baseline)}&candidate=${q(candidate)}&format=${format}&lang=${lang}`,
  datasetExport: (id: string, format: 'json' | 'csv', lang: Language) => `${API}/datasets/${q(id)}/export?format=${format}&lang=${lang}`,
  installationExport: () => `${API}/export`,
  /** The address that starts single sign-on, returns to the page that is open, and keeps the language. */
  singleSignOn: (language: Language) => `auth/oidc/login?next=${q(`/${window.location.hash}`)}&lang=${language}`,
  openApi: () => `${API}/openapi.json`,
};
