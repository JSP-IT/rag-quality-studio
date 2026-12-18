// Deterministic abstention detection and the outcome of an expected abstention test case. See docs/metrics.md.
//
// An answer counts as declined when any rule that is on matches:
//   flag             – the response's abstention flag is true
//   empty_citations  – the answer cites nothing
//   phrase:<phrase>  – the answer contains the phrase; case, Unicode compatibility forms, curly apostrophes and
//                      runs of white space are ignored
// Outcomes: correct_abstention (expected and declined), missed_abstention (expected, but answered), false_abstention
// (an answerable question declined), answered (an answerable question answered).
import type { AbstentionCheck, AbstentionOutcome, AbstentionSettings, QuestionKind } from '../domain/types.ts';

export function normaliseText(text: string): string {
  return text.normalize('NFKC').replace(/[\u2018\u2019\u02BC]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
}

export interface AbstentionInput {
  answer: string | null;
  citedIds: readonly string[];
  abstainedFlag: boolean | null;
}

export function detectAbstention(input: AbstentionInput, settings: AbstentionSettings): { detected: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (settings.useFlag && input.abstainedFlag === true) reasons.push('flag');
  if (settings.emptyCitations && input.citedIds.length === 0) reasons.push('empty_citations');
  const answer = input.answer === null ? '' : normaliseText(input.answer);
  if (answer) {
    for (const phrase of settings.phrases) {
      const p = normaliseText(phrase);
      if (p && answer.includes(p)) reasons.push(`phrase:${phrase.trim()}`);
    }
  }
  return { detected: reasons.length > 0, reasons };
}

export function abstentionOutcome(expected: boolean, detected: boolean): AbstentionOutcome {
  if (expected) return detected ? 'correct_abstention' : 'missed_abstention';
  return detected ? 'false_abstention' : 'answered';
}

export function checkAbstention(kind: QuestionKind, input: AbstentionInput, settings: AbstentionSettings): AbstentionCheck {
  const expected = kind === 'abstain';
  const { detected, reasons } = detectAbstention(input, settings);
  return { expected, detected, reasons, outcome: abstentionOutcome(expected, detected) };
}

export const isCorrectOutcome = (o: AbstentionOutcome) => o === 'correct_abstention' || o === 'answered';
