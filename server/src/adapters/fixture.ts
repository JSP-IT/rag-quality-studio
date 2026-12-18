// The fixture adapter: deterministic canned responses from a fixture document, for demos, tests and for checking an
// evaluation set before a real endpoint exists. It makes no network requests. Responses use the native integration
// contract's format (docs/integration-contract.md) and go through the same mapping and checks as real responses.
import type { FixtureDocument, FixtureEntry } from '../domain/types.ts';
import { CONTRACT_MAPPING, mapResponse } from './mapping.ts';
import { AdapterError, type AdapterResponse, type RetrievalAdapter, type RetrievalRequest } from './types.ts';

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export class FixtureAdapter implements RetrievalAdapter {
  readonly kind = 'fixture' as const;
  readonly #byRef = new Map<string, FixtureEntry>();
  readonly #byQuestion = new Map<string, FixtureEntry>();
  readonly #fallback: unknown;

  constructor(doc: FixtureDocument) {
    for (const entry of doc.responses) {
      if (entry.match.ref && !this.#byRef.has(entry.match.ref)) this.#byRef.set(entry.match.ref, entry);
      if (entry.match.question && !this.#byQuestion.has(norm(entry.match.question))) this.#byQuestion.set(norm(entry.match.question), entry);
    }
    this.#fallback = doc.fallback;
  }

  async query(request: RetrievalRequest, signal?: AbortSignal): Promise<AdapterResponse> {
    if (signal?.aborted) throw new AdapterError('cancelled', 'The run was cancelled');
    const entry = (request.questionRef ? this.#byRef.get(request.questionRef) : undefined) ?? this.#byQuestion.get(norm(request.question));
    if (!entry) {
      if (this.#fallback !== undefined) return mapResponse(this.#fallback, CONTRACT_MAPPING);
      throw new AdapterError('not_in_fixture', `The fixture has no response for ${request.questionRef || 'this question'}`);
    }
    if (entry.error === 'timeout') throw new AdapterError('timeout', 'Simulated timeout (fixture)');
    if (entry.error === 'http_500') throw new AdapterError('http_status', 'The endpoint answered HTTP 500 (fixture)');
    if (entry.error === 'malformed') throw new AdapterError('malformed', 'The response is not valid JSON (fixture)');
    return mapResponse(entry.response, CONTRACT_MAPPING);
  }
}
