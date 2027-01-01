// Validation of everything the API accepts. Unknown fields are dropped; every field is checked for type and length.
import { z } from 'zod';
import { parsePath, PathError } from '../adapters/json-path.ts';
import { DEFAULT_SOURCE_ID_PATTERN, sourceIdRegExp } from '../eval/citations.ts';
import { CONTRACT_MAPPING } from '../adapters/mapping.ts';
import { DEFAULT_K_VALUES } from '../eval/retrieval.ts';
import { MIN_PASSWORD_LENGTH } from '../security/password.ts';
import { DEFAULT_DAYS, MAX_DAYS } from '../services/tokens.ts';
import { HIDDEN } from './address.ts';
import { ROLES } from './roles.ts';
import type { Person } from './types.ts';

const text = (max: number) => z.string().max(max);
const name = z.string().trim().min(1).max(200);

export const RESOURCE_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
export const QUESTION_REF = /^[A-Za-z0-9_.:-]{0,80}$/;

export const datasetInput = z.object({
  name,
  description: text(2000).default(''),
  language: z.enum(['en', 'fi']).default('en'),
  sourceIdPattern: text(500)
    .default(DEFAULT_SOURCE_ID_PATTERN)
    .refine((p) => p.trim() !== '' && sourceIdRegExp(p) !== null, 'Not a valid regular expression'),
  judgeAuthorised: z.boolean().default(false),
});
export type DatasetInput = z.infer<typeof datasetInput>;

const expectedSource = z.object({
  id: z.string().trim().min(1).max(500),
  grade: z.number().int().min(1).max(3).default(1),
});

export const questionInput = z
  .object({
    ref: z.string().trim().regex(QUESTION_REF, 'Letters, digits and _ . : - only, at most 80').default(''),
    text: z.string().trim().min(1).max(4000),
    kind: z.enum(['answerable', 'abstain']).default('answerable'),
    expectedSources: z.array(expectedSource).max(100).default([]),
    referenceAnswer: text(10_000).default(''),
    tags: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
    notes: text(2000).default(''),
    critical: z.boolean().default(false),
  })
  .superRefine((q, ctx) => {
    if (q.kind === 'answerable' && q.expectedSources.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['expectedSources'], message: 'An answerable question needs at least one expected source' });
    }
    if (q.kind === 'abstain' && q.expectedSources.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['expectedSources'], message: 'An abstention question has no expected sources' });
    }
    const ids = q.expectedSources.map((e) => e.id);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: ['expectedSources'], message: 'Each expected source only once' });
  });
export type QuestionInput = z.infer<typeof questionInput>;

const jsonPath = (optional: boolean) =>
  text(200).refine((p) => {
    if (p.trim() === '') return optional;
    try {
      parsePath(p);
      return true;
    } catch (err) {
      if (err instanceof PathError) return false;
      throw err;
    }
  }, 'Not a supported path ($, .name, [\'name\'], [n], [*])');

export const mappingInput = z.object({
  retrievedPath: jsonPath(false).default(CONTRACT_MAPPING.retrievedPath),
  retrievedIdField: jsonPath(false).default(CONTRACT_MAPPING.retrievedIdField),
  retrievedRankField: jsonPath(true).default(CONTRACT_MAPPING.retrievedRankField),
  retrievedScoreField: jsonPath(true).default(CONTRACT_MAPPING.retrievedScoreField),
  answerPath: jsonPath(true).default(CONTRACT_MAPPING.answerPath),
  citedIdsPath: jsonPath(true).default(CONTRACT_MAPPING.citedIdsPath),
  abstainedPath: jsonPath(true).default(CONTRACT_MAPPING.abstainedPath),
});

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'cookie', 'authorization', 'proxy-authorization', 'te', 'upgrade']);

export const DEFAULT_BODY_TEMPLATE = JSON.stringify(
  { contract: 'rag-evaluation/1', question: '{{question}}', questionId: '{{questionId}}', topK: '{{topK}}', language: '{{language}}' },
  null,
  2,
);

export const restInput = z
  .object({
    url: z.string().trim().min(1).max(2000).refine((u) => /^https?:\/\//i.test(u), 'Must start with http:// or https://'),
    method: z.enum(['POST', 'GET']).default('POST'),
    headers: z
      .record(z.string(), z.string().max(1000))
      .default({})
      .refine((h) => Object.keys(h).length <= 20, 'At most 20 headers')
      .refine((h) => Object.keys(h).every((k) => HEADER_NAME.test(k) && !FORBIDDEN_HEADERS.has(k.toLowerCase())), 'Invalid or reserved header name; put credentials in the stored credential')
      .refine((h) => Object.values(h).every((v) => !/[\r\n\0]/.test(v)), 'Header values cannot contain line breaks')
      // What someone below administrator has copied must not replace the real value.
      .refine((h) => !Object.values(h).some((v) => v.trim() === HIDDEN), `${HIDDEN} stands for a value that is not shown; give the value itself`),
    authHeader: z
      .string()
      .trim()
      .max(100)
      .refine((h) => h === '' || HEADER_NAME.test(h), 'Invalid header name')
      .default('Authorization'),
    authPrefix: z.string().max(50).refine((v) => !/[\r\n\0]/.test(v), 'No line breaks').default('Bearer '),
    bodyTemplate: z.string().max(20_000).default(DEFAULT_BODY_TEMPLATE),
    mapping: mappingInput.default(CONTRACT_MAPPING),
  })
  .superRefine((r, ctx) => {
    if (r.method === 'POST') {
      try {
        JSON.parse(r.bodyTemplate);
      } catch {
        ctx.addIssue({ code: 'custom', path: ['bodyTemplate'], message: 'The body template must be valid JSON' });
      }
    }
  });

const fixtureEntry = z
  .object({
    match: z.object({ ref: z.string().max(80).optional(), question: z.string().max(4000).optional() }),
    response: z.unknown().optional(),
    error: z.enum(['timeout', 'http_500', 'malformed']).optional(),
  })
  .refine((e) => Boolean(e.match.ref || e.match.question), 'Each entry needs match.ref or match.question')
  .refine((e) => e.error !== undefined || (e.response !== null && typeof e.response === 'object'), 'Each entry needs a response object or an error');

export const fixtureDocument = z.object({
  format: z.literal('rag-quality-studio-fixture'),
  formatVersion: z.literal(1),
  responses: z.array(fixtureEntry).max(5000),
  fallback: z.unknown().optional(),
});

export const DEFAULT_ABSTENTION = { useFlag: true, emptyCitations: false, phrases: [] as string[] };

export const endpointInput = z
  .object({
    name,
    description: text(2000).default(''),
    adapter: z.enum(['rest', 'fixture']),
    settings: z.object({
      topK: z.number().int().min(1).max(100).default(10),
      timeoutMs: z.number().int().min(100).max(600_000).default(30_000),
      maxResponseBytes: z.number().int().min(1024).max(50 * 1024 * 1024).default(2 * 1024 * 1024),
      abstention: z
        .object({
          useFlag: z.boolean().default(true),
          emptyCitations: z.boolean().default(false),
          phrases: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
        })
        .default(DEFAULT_ABSTENTION),
      rest: restInput.nullable().default(null),
      fixture: fixtureDocument.nullable().default(null),
    }),
  })
  .superRefine((e, ctx) => {
    if (e.adapter === 'rest' && !e.settings.rest) ctx.addIssue({ code: 'custom', path: ['settings', 'rest'], message: 'A REST endpoint needs REST settings' });
    if (e.adapter === 'fixture' && !e.settings.fixture) ctx.addIssue({ code: 'custom', path: ['settings', 'fixture'], message: 'A fixture endpoint needs a fixture document' });
  })
  .transform((e) => ({
    ...e,
    settings: { ...e.settings, rest: e.adapter === 'rest' ? e.settings.rest : null, fixture: e.adapter === 'fixture' ? e.settings.fixture : null },
  }));
export type EndpointInput = z.infer<typeof endpointInput>;

export const judgeInput = z.object({
  name,
  url: z.string().trim().min(1).max(2000).refine((u) => /^https?:\/\//i.test(u), 'Must start with http:// or https://'),
  model: z.string().trim().min(1).max(200),
  timeoutMs: z.number().int().min(1000).max(600_000).default(60_000),
});
export type JudgeInputBody = z.infer<typeof judgeInput>;

export const secretInput = z.object({ secret: z.string().min(1).max(8192).refine((v) => !/[\r\n\0]/.test(v), 'No line breaks') });

export const runInput = z.object({
  datasetId: z.string().regex(RESOURCE_ID),
  endpointId: z.string().regex(RESOURCE_ID),
  label: text(200).default(''),
  kValues: z
    .array(z.number().int().min(1).max(100))
    .min(1)
    .max(10)
    .default(DEFAULT_K_VALUES)
    .transform((ks) => [...new Set(ks)].sort((a, b) => a - b)),
  concurrency: z.number().int().min(1).max(8).default(2),
  judgeId: z.string().regex(RESOURCE_ID).nullable().default(null),
});
export type RunInput = z.infer<typeof runInput>;

const share = z.number().min(0).max(1).nullable().default(null);
const points = z.number().min(0).max(100).nullable().default(null);
const metricLimit = z.object({ min: share, maxDecreasePoints: points }).default({ min: null, maxDecreasePoints: null });
export const criteriaInput = z.object({
  k: z.number().int().min(1).max(100).nullable().default(null),
  recall: metricLimit,
  hitRate: metricLimit,
  mrr: metricLimit,
  citationPrecision: metricLimit,
  retrievedSupportRate: metricLimit,
  errorRate: z.object({ max: share, maxIncreasePoints: points }).default({ max: null, maxIncreasePoints: null }),
  maxRegressed: z.number().int().min(0).max(5000).nullable().default(null),
  criticalQuestions: z.boolean().default(false),
});

const comment = z.string().trim().min(1).max(2000);
export const baselineInput = z.object({ runId: z.string().regex(RESOURCE_ID), comment });
export const acceptanceInput = z.object({ comment });

// Lower case always, so that an address is one person whichever way it is typed.
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const password = z.string().min(MIN_PASSWORD_LENGTH).max(200);
const personName = z.string().trim().min(1).max(120);
const role = z.enum(ROLES as [Person['role'], ...Person['role'][]]);

export const setupInput = z.object({ code: z.string().max(200).default(''), name: personName, email, password });
export const signInInput = z.union([z.object({ token: z.string().min(1).max(1000) }), z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200) })]);
export const newPersonInput = z.object({ name: personName, email, role, password });
export const tokenInput = z.object({
  name: personName,
  role: z.enum(['viewer', 'auditor', 'operator']),
  days: z.number().int().min(1).max(MAX_DAYS).default(DEFAULT_DAYS),
});
export const personInput = z.object({ name: personName, email, role, closed: z.boolean().default(false) });
export const passwordInput = z.object({ password });
export const ownPasswordInput = z.object({ current: z.string().max(200), password });
