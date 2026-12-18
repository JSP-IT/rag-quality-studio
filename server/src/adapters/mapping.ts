// Turns an endpoint's JSON response into what the evaluation needs, through the configured mapping. The response is
// untrusted: only the mapped fields are read, values are type-checked, ids and texts are length-limited, and anything
// that does not fit is skipped with a warning (or fails the question when nothing usable is left).
import type { ResponseMapping, RetrievedSource } from '../domain/types.ts';
import { PathError, selectList, selectOne } from './json-path.ts';
import { AdapterError, type AdapterResponse } from './types.ts';

/** The mapping of the native integration contract (docs/integration-contract.md); also the fixture format. */
export const CONTRACT_MAPPING: ResponseMapping = {
  retrievedPath: '$.retrieved',
  retrievedIdField: 'id',
  retrievedRankField: 'rank',
  retrievedScoreField: 'score',
  answerPath: '$.answer',
  citedIdsPath: '$.citations[*].id',
  abstainedPath: '$.abstained',
};

export const LIMITS = {
  retrievedItems: 1000,
  citedIds: 500,
  idLength: 500,
  answerLength: 20_000,
  warnings: 20,
};

/** A source id as text: strings as they are, finite numbers as text; anything else is not an id. */
function idOf(value: unknown): string | null {
  if (typeof value === 'string') return value.trim().slice(0, LIMITS.idLength);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function path<T>(fn: () => T, field: string): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof PathError) throw new AdapterError('mapping', `${field}: ${err.message}`);
    throw err;
  }
}

/** Parses a response body as JSON. */
export function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new AdapterError('malformed', 'The response is not valid JSON');
  }
}

export function mapResponse(body: unknown, mapping: ResponseMapping): AdapterResponse {
  if (body === null || typeof body !== 'object') throw new AdapterError('malformed', 'The response is not a JSON object or list');
  const warnings: string[] = [];
  const warn = (w: string) => warnings.length < LIMITS.warnings && warnings.push(w);

  // Retrieved sources, in rank order, each id once (its best rank).
  const items = path(() => selectList(mapping.retrievedPath, body), 'retrievedPath');
  // A missing list is a malformed response; an empty list is a valid answer that retrieved nothing.
  const containerPath = mapping.retrievedPath.trim().replace(/(\[\*\]|\.\*)$/, '');
  if (items.length === 0 && containerPath !== '' && containerPath !== '$' && selectOne(containerPath, body) === undefined) {
    throw new AdapterError('malformed', `The response has no ${containerPath}`);
  }
  if (items.length > LIMITS.retrievedItems) warn(`Only the first ${LIMITS.retrievedItems} retrieved items were read`);
  const candidates: { id: string; rank: number; score: number | null; order: number }[] = [];
  items.slice(0, LIMITS.retrievedItems).forEach((item, index) => {
    const id = idOf(path(() => selectOne(mapping.retrievedIdField, item), 'retrievedIdField'));
    if (!id) {
      warn(`Retrieved item ${index + 1} has no usable id`);
      return;
    }
    let rank = index + 1;
    if (mapping.retrievedRankField.trim()) {
      const r = path(() => selectOne(mapping.retrievedRankField, item), 'retrievedRankField');
      if (typeof r === 'number' && Number.isFinite(r) && r >= 0) rank = r;
      else if (r !== undefined) warn(`Retrieved item ${index + 1} has an invalid rank; its position was used`);
    }
    let score: number | null = null;
    if (mapping.retrievedScoreField.trim()) {
      const s = path(() => selectOne(mapping.retrievedScoreField, item), 'retrievedScoreField');
      if (typeof s === 'number' && Number.isFinite(s)) score = s;
    }
    candidates.push({ id, rank, score, order: index });
  });
  candidates.sort((a, b) => a.rank - b.rank || a.order - b.order);
  const seen = new Set<string>();
  const retrieved: RetrievedSource[] = [];
  for (const c of candidates) {
    if (seen.has(c.id)) {
      warn(`Source ${c.id} was retrieved more than once; its best rank was used`);
      continue;
    }
    seen.add(c.id);
    // Ranks are renumbered 1, 2, 3 ... in the order given, so that gaps or ties in the endpoint's ranks do not
    // change the metrics.
    retrieved.push({ id: c.id, rank: retrieved.length + 1, score: c.score });
  }

  let answer: string | null = null;
  if (mapping.answerPath.trim()) {
    const a = path(() => selectOne(mapping.answerPath, body), 'answerPath');
    if (typeof a === 'string') answer = a.slice(0, LIMITS.answerLength);
    else if (a !== undefined && a !== null) warn('The answer is not text and was ignored');
  }

  const citedIds: string[] = [];
  if (mapping.citedIdsPath.trim()) {
    const values = path(() => selectList(mapping.citedIdsPath, body), 'citedIdsPath');
    for (const v of values.slice(0, LIMITS.citedIds)) {
      const id = idOf(v);
      // A citation that is not text is kept as its JSON, so that the citation check reports it as malformed.
      citedIds.push(id ?? JSON.stringify(v ?? null).slice(0, LIMITS.idLength));
    }
    if (values.length > LIMITS.citedIds) warn(`Only the first ${LIMITS.citedIds} citations were read`);
  }

  let abstainedFlag: boolean | null = null;
  if (mapping.abstainedPath.trim()) {
    const f = path(() => selectOne(mapping.abstainedPath, body), 'abstainedPath');
    if (typeof f === 'boolean') abstainedFlag = f;
    else if (f !== undefined && f !== null) warn('The abstention flag is not true or false and was ignored');
  }

  return { retrieved, answer, citedIds, abstainedFlag, warnings };
}
