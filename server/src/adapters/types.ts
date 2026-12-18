// The adapter interfaces. A retrieval adapter asks one question of a RAG system and returns what the evaluation needs:
// the retrieved source ids in rank order, the answer text, the cited source ids and an explicit abstention flag.
// An answer judge gives the optional subjective, model-based score of an answer. See docs/adapters.md.
import type { AdapterKind, Language, RetrievedSource } from '../domain/types.ts';

export interface RetrievalRequest {
  question: string;
  questionId: string;
  questionRef: string;
  language: Language;
  topK: number;
}

export interface AdapterResponse {
  retrieved: RetrievedSource[];
  answer: string | null;
  citedIds: string[];
  /** The response's abstention flag; null when the endpoint has none. */
  abstainedFlag: boolean | null;
  /** Problems with parts of the response that were skipped, such as an item without an id. */
  warnings: string[];
}

export interface RetrievalAdapter {
  readonly kind: AdapterKind;
  query(request: RetrievalRequest, signal?: AbortSignal): Promise<AdapterResponse>;
}

export interface JudgeInput {
  question: string;
  referenceAnswer: string;
  answer: string;
  language: Language;
}

export interface JudgeOutput {
  score: number;
  rationale: string;
}

/** Subjective, model-based answer evaluation. Only used when an administrator and the dataset both allow it. */
export interface AnswerJudge {
  evaluate(input: JudgeInput, signal?: AbortSignal): Promise<JudgeOutput>;
}

/**
 * Error codes of a question that could not be evaluated: timeout, too_large, blocked_address, network, http_status,
 * malformed (not JSON or not the mapped shape), template, not_in_fixture, cancelled, secret_unavailable.
 */
export class AdapterError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
