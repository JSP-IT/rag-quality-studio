// The criteria of a verdict in words, the same on the page and in the reports.
import type { Language, Verdict, VerdictCheck } from '../domain/types.ts';
import { metricLabel, reportText } from './labels.ts';

const LOCALES: Record<Language, string> = { en: 'en-GB', fi: 'fi-FI' };
const number = (language: Language, value: number, least: number, most = least) =>
  new Intl.NumberFormat(LOCALES[language], { minimumFractionDigits: least, maximumFractionDigits: most }).format(value);

/** `open_`: a criterion that could not be checked. */
export const VERDICT_TEXTS = {
  en: {
    minimum: '{metric}: {value}; at least {limit} is needed.',
    maximum: '{metric}: {value}; at most {limit} is allowed.',
    max_decrease: '{metric}: {value} percentage points lower than in the approved baseline ({from} → {to}); at most {limit} is allowed.',
    max_increase: '{metric}: {value} percentage points higher than in the approved baseline ({from} → {to}); at most {limit} is allowed.',
    no_decrease: '{metric}: not lower than in the approved baseline ({from} → {to}).',
    no_increase: '{metric}: not higher than in the approved baseline ({from} → {to}).',
    max_regressed: 'Questions that got worse than in the approved baseline: {value}; at most {limit} is allowed.',
    critical_questions: 'Critical questions that failed or got worse: {value}; none is allowed.',
    open_minimum: '{metric}: at least {limit} is needed.',
    open_maximum: '{metric}: at most {limit} is allowed.',
    open_max_decrease: '{metric}: at most {limit} percentage points lower than in the approved baseline.',
    open_max_increase: '{metric}: at most {limit} percentage points higher than in the approved baseline.',
    open_max_regressed: 'Questions that got worse than in the approved baseline: at most {limit} is allowed.',
    open_critical_questions: 'No critical question may fail or be worse than in the approved baseline. None failed, but there was nothing to compare with.',
  },
  fi: {
    minimum: '{metric}: {value}; vaaditaan vähintään {limit}.',
    maximum: '{metric}: {value}; sallitaan enintään {limit}.',
    max_decrease: '{metric}: {value} prosenttiyksikköä pienempi kuin hyväksytyssä perustasossa ({from} → {to}); sallitaan enintään {limit}.',
    max_increase: '{metric}: {value} prosenttiyksikköä suurempi kuin hyväksytyssä perustasossa ({from} → {to}); sallitaan enintään {limit}.',
    no_decrease: '{metric}: ei pienempi kuin hyväksytyssä perustasossa ({from} → {to}).',
    no_increase: '{metric}: ei suurempi kuin hyväksytyssä perustasossa ({from} → {to}).',
    max_regressed: 'Kysymyksiä, joiden tulos heikkeni hyväksytystä perustasosta: {value}; sallitaan enintään {limit}.',
    critical_questions: 'Kriittisiä kysymyksiä, jotka epäonnistuivat tai heikkenivät: {value}; yhtään ei sallita.',
    open_minimum: '{metric}: vaaditaan vähintään {limit}.',
    open_maximum: '{metric}: sallitaan enintään {limit}.',
    open_max_decrease: '{metric}: enintään {limit} prosenttiyksikköä pienempi kuin hyväksytyssä perustasossa.',
    open_max_increase: '{metric}: enintään {limit} prosenttiyksikköä suurempi kuin hyväksytyssä perustasossa.',
    open_max_regressed: 'Kysymyksiä, joiden tulos heikkeni hyväksytystä perustasosta: sallitaan enintään {limit}.',
    open_critical_questions: 'Yksikään kriittinen kysymys ei saa epäonnistua eikä olla heikompi kuin hyväksytyssä perustasossa. Yksikään ei epäonnistunut, mutta vertailukohtaa ei ollut.',
  },
} satisfies Record<Language, Record<string, string>>;

/** One criterion as a sentence, such as "Recall@5: 0.720; at least 0.800 is needed." */
export function checkText(language: Language, c: VerdictCheck): string {
  const change = c.criterion === 'max_decrease' ? 'no_decrease' : c.criterion === 'max_increase' ? 'no_increase' : null;
  const ofQuestions = c.criterion === 'max_regressed' || c.criterion === 'critical_questions';
  const figure = (v: number | null) => (v === null ? '–' : number(language, v, 3));
  // A value that is just over the limit gets more decimals, so that the sentence does not contradict itself.
  const value = (v: number) => {
    if (ofQuestions) return number(language, v, 0);
    const digits = change ? 1 : 3;
    return number(language, v, digits, Math.abs(v - c.limit) < 10 ** -digits || (change && v < 0.05) ? 6 : digits);
  };
  const key = c.value === null ? (`open_${c.criterion}` as const) : change && c.value <= 1e-9 ? change : c.criterion;
  const params: Record<string, string> = {
    metric: c.metric ? metricLabel(language, c.metric) : '',
    value: c.value === null ? '–' : value(c.value),
    limit: number(language, c.limit, ofQuestions || change ? 0 : 3, 6),
    from: figure(c.baselineValue),
    to: figure(c.runValue),
  };
  return VERDICT_TEXTS[language][key].replace(/\{(\w+)\}/g, (m, name: string) => params[name] ?? m);
}

export const verdictLabel = (language: Language, status: Verdict['status']) => reportText(language, status === 'failed' ? 'failedVerdict' : status);
