// The data model of RAG Quality Studio, shared by the server and (as types only) the web client. It keeps retrieval
// evaluation, citation checks, abstention checks and the optional subjective answer evaluation apart, as the reports
// do. This file must stay free of runtime imports: the web client imports its types.

import type { Permission, Role } from './roles.ts';

export type { Permission, Role };

export type Language = 'en' | 'fi';
export const LANGUAGES: readonly Language[] = ['en', 'fi'];

/** An answerable question has expected sources; an abstention question expects the system to decline. */
export type QuestionKind = 'answerable' | 'abstain';

/** A source the system should retrieve for a question. Grade 1–3 (3 = most relevant) for graded relevance. */
export interface ExpectedSource {
  id: string;
  grade: number;
}

export interface Dataset {
  id: string;
  name: string;
  description: string;
  language: Language;
  /** Regular expression every cited source id must match; ids that do not match are malformed citations. */
  sourceIdPattern: string;
  /**
   * The explicit authorisation to send this dataset's questions, reference answers and the system's answers to a
   * configured model for subjective answer evaluation. Off by default.
   */
  judgeAuthorised: boolean;
  judgeAuthorisedAt: string | null;
  demo: boolean;
  /** The person or the program that made it; null when it was made without signing in, with the administrator token or before 0.2.0. */
  createdBy: string | null;
  questionCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface Question {
  id: string;
  datasetId: string;
  /** A short stable reference of the dataset's author, such as q-001; also the key of fixture responses. */
  ref: string;
  text: string;
  kind: QuestionKind;
  expectedSources: ExpectedSource[];
  /** Optional reference answer, used only by the subjective answer evaluation. */
  referenceAnswer: string;
  tags: string[];
  notes: string;
  /** Marked by a person: criteria can demand that none of these questions fails or gets worse. */
  critical: boolean;
  position: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type AdapterKind = 'rest' | 'fixture';

/** Where the REST adapter finds each field in the endpoint's JSON response (a small JSONPath subset). */
export interface ResponseMapping {
  /** The list of retrieved sources, for example $.retrieved or $.data.hits[*]. */
  retrievedPath: string;
  /** Field of each retrieved item with its source id (a path relative to the item, such as id or meta.docId). */
  retrievedIdField: string;
  /** Field with the rank (1 = first); empty uses the order of the list. */
  retrievedRankField: string;
  /** Field with a score, shown in reports only; empty for none. */
  retrievedScoreField: string;
  /** The answer text; empty when the endpoint only retrieves. */
  answerPath: string;
  /** The cited source ids, for example $.citations[*].id. */
  citedIdsPath: string;
  /** An explicit abstention flag (true when the system declined to answer); empty for none. */
  abstainedPath: string;
}

/** How a declined answer is recognised. Every rule that is on counts; the check is deterministic. */
export interface AbstentionSettings {
  /** The response's abstention flag (ResponseMapping.abstainedPath) is true. */
  useFlag: boolean;
  /** The answer has no citations. */
  emptyCitations: boolean;
  /** The answer contains one of these phrases (case and extra spaces ignored). */
  phrases: string[];
}

export interface RestSettings {
  url: string;
  method: 'POST' | 'GET';
  /** Extra request headers without secrets (secrets go to the stored credential). */
  headers: Record<string, string>;
  /** The header that carries the stored credential, for example Authorization or X-Api-Key. */
  authHeader: string;
  /** Text before the credential in that header, for example "Bearer ". */
  authPrefix: string;
  /** JSON request body with placeholders {{question}}, {{questionId}}, {{questionRef}}, {{topK}}, {{language}}. */
  bodyTemplate: string;
  mapping: ResponseMapping;
}

export interface EndpointSettings {
  /** Number of sources asked for ({{topK}}); the metrics use the k values of the run. */
  topK: number;
  timeoutMs: number;
  maxResponseBytes: number;
  abstention: AbstentionSettings;
  rest: RestSettings | null;
  /** Fixture adapter: the canned responses (see docs/adapters.md). */
  fixture: FixtureDocument | null;
}

export interface Endpoint {
  id: string;
  name: string;
  description: string;
  adapter: AdapterKind;
  settings: EndpointSettings;
  /** Whether a credential is stored. The credential itself is never returned. */
  hasSecret: boolean;
  demo: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** A canned response of the fixture adapter, in the native integration contract's response format. */
export interface FixtureEntry {
  /** The question's ref (preferred) or its exact text. */
  match: { ref?: string; question?: string };
  response?: unknown;
  /** Simulated failures for tests and demos. */
  error?: 'timeout' | 'http_500' | 'malformed';
}

export interface FixtureDocument {
  format: 'rag-quality-studio-fixture';
  formatVersion: 1;
  responses: FixtureEntry[];
  /** Response for questions without an entry; without it such questions fail with not_in_fixture. */
  fallback?: unknown;
}

/** An OpenAI-compatible chat completions endpoint used for the optional subjective answer evaluation. */
export interface Judge {
  id: string;
  name: string;
  /** The full chat completions URL, for example https://llm.example.com/v1/chat/completions. */
  url: string;
  model: string;
  timeoutMs: number;
  hasSecret: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type RunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface RetrievedSource {
  id: string;
  rank: number;
  score: number | null;
}

/** Retrieval metrics of one question; keyed by k ("1", "3", ...). Null where a metric does not apply. */
export interface RetrievalScores {
  expectedCount: number;
  relevantRetrieved: number;
  firstRelevantRank: number | null;
  reciprocalRank: number | null;
  recall: Record<string, number | null>;
  precision: Record<string, number | null>;
  hit: Record<string, number | null>;
  ndcg: Record<string, number | null>;
}

export interface CitationCheck {
  cited: string[];
  /** Cited ids that do not match the dataset's source id pattern. */
  malformed: string[];
  /** Cited ids that the system did not retrieve for this question. */
  notRetrieved: string[];
  /** Cited ids that are not expected sources of the question. */
  notExpected: string[];
  /** Expected sources that the answer did not cite. */
  missingExpected: string[];
  /** The system answered (did not decline) without citing anything. */
  noCitations: boolean;
  issueCount: number;
}

export type AbstentionOutcome = 'correct_abstention' | 'missed_abstention' | 'false_abstention' | 'answered';

export interface AbstentionCheck {
  expected: boolean;
  detected: boolean;
  /** Why the answer counts as declined: flag, empty_citations, phrase:<phrase>. */
  reasons: string[];
  outcome: AbstentionOutcome;
}

/** Subjective, model-based: a score from 1 to 5 given by a language model, with its rationale. */
export interface JudgeVerdict {
  score: number | null;
  rationale: string;
  error: string | null;
}

export interface RunResult {
  id: string;
  runId: string;
  questionId: string;
  position: number;
  ref: string;
  questionText: string;
  kind: QuestionKind;
  /** Whether the question was marked as critical when the run was started. */
  critical: boolean;
  expectedSources: ExpectedSource[];
  status: 'pending' | 'ok' | 'error';
  errorCode: string | null;
  errorMessage: string | null;
  latencyMs: number | null;
  retrieved: RetrievedSource[];
  answer: string | null;
  citedIds: string[];
  warnings: string[];
  retrieval: RetrievalScores | null;
  citations: CitationCheck | null;
  abstention: AbstentionCheck | null;
  judge: JudgeVerdict | null;
}

export interface RetrievalSummary {
  kValues: number[];
  /** Answerable questions, the ones the retrieval metrics are averaged over. */
  evaluated: number;
  graded: boolean;
  meanRecall: Record<string, number | null>;
  meanPrecision: Record<string, number | null>;
  hitRate: Record<string, number | null>;
  meanNdcg: Record<string, number | null>;
  mrr: number | null;
}

export interface CitationSummary {
  /** Questions with a response, the ones the citation checks cover. */
  evaluated: number;
  citedTotal: number;
  malformed: number;
  notRetrieved: number;
  notExpected: number;
  missingExpected: number;
  answersWithoutCitations: number;
  questionsWithIssues: number;
  /** Share of cited ids that are expected sources (answerable questions). */
  citationPrecision: number | null;
  /** Share of cited ids that were retrieved for the question. */
  retrievedSupportRate: number | null;
}

export interface AbstentionSummary {
  evaluated: number;
  expectedAbstentions: number;
  correctAbstentions: number;
  missedAbstentions: number;
  falseAbstentions: number;
  answered: number;
  precision: number | null;
  recall: number | null;
  accuracy: number | null;
}

export interface LatencySummary {
  meanMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
}

/** Subjective, model-based answer evaluation of a run; null when the run did not use a judge. */
export interface AnswerSummary {
  judgeName: string;
  model: string;
  judged: number;
  errors: number;
  meanScore: number | null;
}

export interface RunSummary {
  questionCount: number;
  answerableCount: number;
  abstainCount: number;
  completed: number;
  errors: number;
  retrieval: RetrievalSummary;
  citations: CitationSummary;
  abstention: AbstentionSummary;
  latency: LatencySummary;
  answers: AnswerSummary | null;
}

export interface RunEndpointSnapshot {
  id: string;
  name: string;
  adapter: AdapterKind;
  /** The settings at the start of the run, without the credential; a fixture is left out. */
  settings: Omit<EndpointSettings, 'fixture'> & { fixture: null };
}

/** The limits of one figure. The minimum is on the scale of the figure (0–1); a point of decrease is 0.01 on it. */
export interface MetricLimit {
  min: number | null;
  maxDecreasePoints: number | null;
}

/** What a run of a dataset with an endpoint has to reach. Every part is optional. A model's score is never one of them. */
export interface Criteria {
  /** The k of recall and hit rate; null: the largest k of the run. */
  k: number | null;
  recall: MetricLimit;
  hitRate: MetricLimit;
  mrr: MetricLimit;
  /** Share of cited ids that are expected sources. */
  citationPrecision: MetricLimit;
  /** Share of cited ids that were retrieved for the question. */
  retrievedSupportRate: MetricLimit;
  /** Share of failed requests, 0–1. */
  errorRate: { max: number | null; maxIncreasePoints: number | null };
  /** How many questions may have regressed from the approved baseline. */
  maxRegressed: number | null;
  /** No critical question may fail, or be worse than in the approved baseline. */
  criticalQuestions: boolean;
}

/** The criteria of a dataset and an endpoint. Version 0: none have been saved. */
export interface CriteriaRecord {
  datasetId: string;
  endpointId: string;
  criteria: Criteria;
  version: number;
  updatedAt: string | null;
}

/** Who approved or accepted. The name stays as it was; it is empty when nobody signs in. */
export interface Decider {
  id: string | null;
  name: string;
}

/** A run that a person approved as the baseline of its dataset and endpoint. An approval that has ended stays as history. */
export interface Baseline {
  id: string;
  datasetId: string;
  endpointId: string;
  /** Null when the run was deleted after the approval had ended. */
  runId: string | null;
  runLabel: string;
  runCreatedAt: string;
  comment: string;
  approvedBy: Decider;
  approvedAt: string;
  current: boolean;
  /** When another run was approved instead, or the approval was taken away. */
  endedAt: string | null;
  endedBy: Decider | null;
}

export type Criterion = 'minimum' | 'maximum' | 'max_decrease' | 'max_increase' | 'max_regressed' | 'critical_questions';

/** One criterion and what the run had. */
export interface VerdictCheck {
  criterion: Criterion;
  /** mrr, recall@5, hit@5, citations.citationPrecision, citations.retrievedSupportRate or errorRate; null for the criteria of questions. */
  metric: string | null;
  result: 'met' | 'not_met' | 'not_checked';
  /** Of max_decrease and max_increase in percentage points, of max_regressed and critical_questions a number of questions. */
  limit: number;
  /** What is compared with the limit, in the same unit; null when it is not known. */
  value: number | null;
  /** The figure of the run and of the baseline, for the criteria of figures. */
  runValue: number | null;
  baselineValue: number | null;
  /** The questions that count, at most the first 100; `value` tells how many there are. */
  questionIds: string[];
}

export type VerdictStatus = 'passed' | 'failed' | 'not_judged';
/** Why a run has not been judged. `is_baseline`: the run is the approved baseline itself. `not_measured`: a figure is missing. */
export type NotJudgedReason = 'no_criteria' | 'no_baseline' | 'is_baseline' | 'not_measured' | 'run_not_completed';

/** Whether a run met the criteria, as they were when it was judged. It does not prove that the answers are right. */
export interface Verdict {
  status: VerdictStatus;
  reason: NotJudgedReason | null;
  /** The criteria that were not met or could not be checked. */
  reasons: VerdictCheck[];
  met: VerdictCheck[];
  judgedAt: string | null;
  /** What the verdict is based on: these do not change afterwards. */
  criteria: Criteria | null;
  criteriaVersion: number | null;
  baseline: { id: string; runId: string; runLabel: string; approvedAt: string } | null;
  datasetVersion: number | null;
  datasetUpdatedAt: string | null;
  endpointVersion: number | null;
  appVersion: string | null;
}

/** A person accepted a run knowingly although it did not meet the criteria. The verdict stays as it is. */
export interface Acceptance {
  comment: string;
  acceptedBy: Decider;
  acceptedAt: string;
}

export interface Run {
  id: string;
  datasetId: string;
  datasetName: string;
  /** The versions at the start of the run; null in runs of earlier versions. Changing a question changes only the time of the dataset. */
  datasetVersion: number | null;
  datasetUpdatedAt: string | null;
  endpointId: string | null;
  endpointVersion: number | null;
  endpoint: RunEndpointSnapshot;
  judgeId: string | null;
  judgeName: string | null;
  label: string;
  status: RunStatus;
  kValues: number[];
  concurrency: number;
  progress: { done: number; total: number };
  summary: RunSummary | null;
  verdict: Verdict;
  acceptance: Acceptance | null;
  /** Whether the run is now the approved baseline of its dataset and endpoint. */
  approvedBaseline: boolean;
  error: string | null;
  demo: boolean;
  /** The person or the program that started it; null as in Dataset. */
  createdBy: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export type MetricGroup = 'retrieval' | 'citations' | 'abstention' | 'answers' | 'operations';
export type Change = 'improved' | 'regressed' | 'unchanged' | 'not_comparable';

export interface MetricDelta {
  /** Stable metric key, such as mrr, recall@5, citations.notRetrieved, abstention.accuracy, answers.meanScore. */
  metric: string;
  group: MetricGroup;
  higherIsBetter: boolean;
  baseline: number | null;
  candidate: number | null;
  delta: number | null;
  change: Change;
}

export type QuestionChangeStatus = 'regressed' | 'improved' | 'mixed' | 'unchanged' | 'only_baseline' | 'only_candidate';

export interface QuestionSide {
  status: RunResult['status'];
  reciprocalRank: number | null;
  firstRelevantRank: number | null;
  recall: Record<string, number | null>;
  citationIssues: number | null;
  abstentionOutcome: AbstentionOutcome | null;
  judgeScore: number | null;
}

export interface QuestionComparison {
  questionId: string;
  ref: string;
  text: string;
  kind: QuestionKind;
  critical: boolean;
  baseline: QuestionSide | null;
  candidate: QuestionSide | null;
  /** Reason codes: rr_down, rr_up, recall_down@k, recall_up@k, citations_worse, citations_better, abstention_worse, abstention_better, error_new, error_fixed. */
  reasons: string[];
  status: QuestionChangeStatus;
}

export interface RunRef {
  id: string;
  label: string;
  endpointName: string;
  createdAt: string;
}

export interface Comparison {
  baseline: RunRef;
  candidate: RunRef;
  datasetId: string;
  datasetName: string;
  kValues: number[];
  aggregate: MetricDelta[];
  questions: QuestionComparison[];
  counts: Record<QuestionChangeStatus, number>;
  /** Of the candidate. It was judged against the approved baseline, which may be another run than the one compared here. */
  verdict: Verdict;
  acceptance: Acceptance | null;
}

/** How this installation lets people in: nobody signs in, the first administrator is missing, or what is asked for. */
export type SignInMode = 'open' | 'setup' | 'token' | 'password' | 'sso';

export interface Person {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** A closed account cannot sign in. Its name stays in the audit log. */
  closed: boolean;
  /** Signs in with single sign-on: the provider decides the name, the email address and the level at every sign-in. */
  sso: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** The levels that a token of a program can have. */
export type TokenRole = Exclude<Role, 'admin'>;

/** A token of a program. The token itself is told only once, when it is made. */
export interface ProgramToken {
  id: string;
  name: string;
  role: TokenRole;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
  /** To the nearest minute; null before the first use. */
  lastUsedAt: string | null;
}

/** Who did something: a person, a program with a token of its own, the administrator token, anyone while nobody signs in, or a command on the server. */
export type ActorKind = 'person' | 'program' | 'token' | 'open' | 'command';

export interface AuditEntry {
  id: number;
  at: string;
  actorKind: ActorKind;
  actorId: string | null;
  actorName: string;
  /** The network address that the request came from. */
  address: string;
  action: string;
  targetId: string | null;
  targetName: string;
  details: Record<string, string | number | string[]>;
}

/** The settings of the server, without secrets. */
export interface ServerSettings {
  publicUrl: string | null;
  allowedHosts: string[];
  trustProxy: boolean;
  cookieSecure: boolean;
  adminTokenSet: boolean;
  /** The issuer of single sign-on; null without it. */
  oidcIssuer: string | null;
  localLogin: boolean;
  secretKeySet: boolean;
  allowPrivateNetworks: boolean;
  endpointAllowList: string[];
  maxTimeoutMs: number;
  maxResponseBytes: number;
  judgeEnabled: boolean;
  auditRetentionDays: number;
  sessionHours: number;
  /** The one other origin whose pages may read the summary; null: none. */
  summaryOrigin: string | null;
}

/** One figure for a start page: what it means is in `key`, and `path` shows the same things in this application. */
export interface SummaryItem {
  key: 'runs.running' | 'quality.hit' | 'questions.regressed' | 'verdict.failed';
  value: number;
  /** `percent` is from 0 to 100. */
  unit: 'count' | 'percent';
  of?: number;
  attention: boolean;
  path: string;
}

export interface Summary {
  version: 1;
  items: SummaryItem[];
  /** The tokens of programs that work and when they end, only for administrators. */
  keys?: { key: 'programToken'; name: string; expiresOn: string; path: string }[];
}

export interface AppInfo {
  app: 'rag-quality-studio';
  version: string;
  installationId: string;
  authRequired: boolean;
  authenticated: boolean;
  signIn: SignInMode;
  /** The signed-in person; null without signing in and with the administrator token. */
  person: { id: string; name: string; email: string; role: Role; sso: boolean; hasPassword: boolean } | null;
  /** The program, when the request has its token. */
  program: { id: string; name: string; role: TokenRole; expiresAt: string } | null;
  /** What the caller may do; the page hides the rest. */
  permissions: readonly Permission[];
  /** Single sign-on, when it is on; the name of the provider if the settings give one. */
  sso: { providerName: string | null } | null;
  /** The page goes to single sign-on by itself: there is no other way in, and it has not just been there. */
  ssoAuto: boolean;
  /** The person has just signed out. */
  signedOut: boolean;
  /** The language that the sign-in address asked for; told once, after signing in. */
  language?: Language;
  judgeEnabled: boolean;
  secretsAvailable: boolean;
  allowPrivateNetworks: boolean;
}
