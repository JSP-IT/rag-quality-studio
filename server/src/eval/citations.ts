// Citation identifier validation of one answer. Pure; see docs/metrics.md.
//
// Every cited id is checked once (duplicates are ignored):
//   malformed     – does not match the dataset's source id pattern (the whole id must match)
//   notRetrieved  – well-formed, but not among the sources retrieved for this question
//   notExpected   – well-formed, but not an expected source (for an abstention question: every citation)
// and for the answer as a whole:
//   missingExpected – expected sources the answer did not cite (only when the system answered)
//   noCitations     – the system answered (non-empty answer, not declined) without citing anything
// issueCount = malformed + notRetrieved + notExpected + (noCitations ? 1 : 0); missing expected citations are reported
// but are not issues, because an answer does not have to cite every relevant source.
import type { CitationCheck, ExpectedSource, QuestionKind, RetrievedSource } from '../domain/types.ts';
import { relevantGrades } from './retrieval.ts';

export const DEFAULT_SOURCE_ID_PATTERN = '[A-Za-z0-9][A-Za-z0-9_.:/#@+-]{0,199}';

/** The pattern as a regular expression that must match the whole id; null when the pattern is not valid. */
export function sourceIdRegExp(pattern: string): RegExp | null {
  try {
    return new RegExp(`^(?:${pattern})$`, 'u');
  } catch {
    return null;
  }
}

export interface CitationInput {
  kind: QuestionKind;
  expectedSources: readonly ExpectedSource[];
  retrieved: readonly RetrievedSource[];
  answer: string | null;
  citedIds: readonly string[];
  abstained: boolean;
}

export function checkCitations(input: CitationInput, idPattern: RegExp): CitationCheck {
  const cited: string[] = [];
  for (const id of input.citedIds) if (!cited.includes(id)) cited.push(id);
  const retrieved = new Set(input.retrieved.map((r) => r.id));
  const expected = input.kind === 'answerable' ? relevantGrades(input.expectedSources) : new Map<string, number>();

  const malformed = cited.filter((id) => id.trim() === '' || !idPattern.test(id));
  const wellFormed = cited.filter((id) => !malformed.includes(id));
  const notRetrieved = wellFormed.filter((id) => !retrieved.has(id));
  const notExpected = wellFormed.filter((id) => !expected.has(id));
  const answered = !input.abstained && input.answer !== null && input.answer.trim() !== '';
  const missingExpected = answered && input.kind === 'answerable' ? [...expected.keys()].filter((id) => !cited.includes(id)) : [];
  const noCitations = answered && cited.length === 0;
  return {
    cited,
    malformed,
    notRetrieved,
    notExpected,
    missingExpected,
    noCitations,
    issueCount: malformed.length + notRetrieved.length + notExpected.length + (noCitations ? 1 : 0),
  };
}
