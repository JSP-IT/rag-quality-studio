// Texts of the downloadable reports, in English and Finnish.
import type { Language } from '../domain/types.ts';

export const REPORT_TEXTS = {
  en: {
    runTitle: 'RAG evaluation report',
    compareTitle: 'Baseline versus candidate',
    notice:
      'These figures measure retrieval and citation behaviour against the expected sources recorded in the dataset. They do not prove that any answer is factually accurate, complete or safe.',
    dataset: 'Dataset',
    endpoint: 'Endpoint',
    adapter: 'Adapter',
    run: 'Run',
    status: 'Status',
    created: 'Created',
    finished: 'Finished',
    questions: 'Questions',
    answerable: 'Answerable',
    abstain: 'Should be declined',
    failed: 'Failed requests',
    kValues: 'k values',
    generated: 'Generated',
    appVersion: 'RAG Quality Studio',
    retrieval: '1. Retrieval quality',
    retrievalNote: 'Averaged over {n} answerable questions. A failed request counts as retrieving nothing.',
    citations: '2. Citation checks',
    citationsNote: 'Over {n} questions with a response. Cited ids are checked against the dataset, the retrieved sources and the id pattern.',
    abstention: '3. Abstention checks',
    abstentionNote: 'Over {n} questions with a response. Declined answers are detected by the rules of the endpoint: {rules}.',
    answers: '4. Answer evaluation (subjective, model-based)',
    answersNote:
      'Scores from 1 to 5 given by the language model {model} ({judge}). They are the opinion of a model, not a measurement, and are kept apart from the deterministic checks above.',
    noAnswers: 'Not used in this run: model-based answer evaluation is off unless an administrator turns it on and the dataset authorises it.',
    answersCompareNote:
      'Mean scores from 1 to 5 given by language models. They are the opinion of a model, not a measurement, and never decide whether a question regressed.',
    perQuestion: '5. Questions',
    operations: 'Operations',
    metric: 'Metric',
    value: 'Value',
    baseline: 'Baseline',
    candidate: 'Candidate',
    delta: 'Change',
    change: 'Result',
    improved: 'Improved',
    regressed: 'Regression',
    unchanged: 'Unchanged',
    mixed: 'Mixed',
    not_comparable: 'Not comparable',
    only_baseline: 'Only in baseline',
    only_candidate: 'Only in candidate',
    ref: 'Ref',
    question: 'Question',
    kind: 'Kind',
    firstRelevant: 'First relevant rank',
    rr: 'RR',
    retrieved: 'Retrieved (top)',
    expected: 'Expected',
    cited: 'Cited',
    issues: 'Citation issues',
    abstained: 'Declined',
    outcome: 'Abstention outcome',
    judgeScore: 'Model score (subjective)',
    error: 'Error',
    yes: 'yes',
    no: 'no',
    none: '–',
    reasons: 'Changes',
    method: 'How the figures are calculated',
    methodText:
      'Recall@k = relevant sources in the top k ÷ all relevant sources. Precision@k = relevant sources in the top k ÷ k. Hit rate@k = share of questions with at least one relevant source in the top k. RR = 1 ÷ rank of the first relevant source (0 when none was retrieved); MRR is its mean. nDCG@k uses the gain 2^grade − 1 and the discount log2(rank + 1). See docs/metrics.md.',
    regressionsTitle: 'Questions with regressions',
    countsLine: '{regressed} regressed, {improved} improved, {mixed} mixed, {unchanged} unchanged',
  },
  fi: {
    runTitle: 'RAG-arviointiraportti',
    compareTitle: 'Perustaso ja ehdokas',
    notice:
      'Nämä luvut kuvaavat haun ja lähdeviittausten toimintaa aineistoon kirjattuihin odotettuihin lähteisiin verrattuna. Ne eivät todista, että mikään vastaus olisi paikkansapitävä, täydellinen tai turvallinen.',
    dataset: 'Aineisto',
    endpoint: 'Päätepiste',
    adapter: 'Sovitin',
    run: 'Ajo',
    status: 'Tila',
    created: 'Luotu',
    finished: 'Valmistui',
    questions: 'Kysymyksiä',
    answerable: 'Vastattavia',
    abstain: 'Kieltäytyminen odotettu',
    failed: 'Epäonnistuneita pyyntöjä',
    kValues: 'k-arvot',
    generated: 'Luotu',
    appVersion: 'RAG-laadunvarmistus',
    retrieval: '1. Haun laatu',
    retrievalNote: 'Keskiarvo {n} vastattavasta kysymyksestä. Epäonnistunut pyyntö lasketaan niin, ettei mitään löytynyt.',
    citations: '2. Lähdeviittausten tarkistukset',
    citationsNote: '{n} kysymystä, joihin saatiin vastaus. Viitatut tunnisteet verrataan aineistoon, haettuihin lähteisiin ja tunnisteen muotoon.',
    abstention: '3. Kieltäytymisen tarkistukset',
    abstentionNote: '{n} kysymystä, joihin saatiin vastaus. Kieltäytyminen tunnistetaan päätepisteen säännöillä: {rules}.',
    answers: '4. Vastausten arviointi (subjektiivinen, mallipohjainen)',
    answersNote:
      'Kielimallin {model} ({judge}) antamat pisteet 1–5. Ne ovat mallin mielipide eivätkä mittaus, ja ne pidetään erillään yllä olevista deterministisistä tarkistuksista.',
    noAnswers: 'Ei käytössä tässä ajossa: mallipohjainen arviointi on pois päältä, ellei ylläpitäjä ota sitä käyttöön ja aineisto salli sitä.',
    answersCompareNote:
      'Kielimallien antamien pisteiden (1–5) keskiarvot. Ne ovat mallin mielipide eivätkä mittaus, eivätkä ne koskaan ratkaise, heikkenikö kysymyksen tulos.',
    perQuestion: '5. Kysymykset',
    operations: 'Toiminta',
    metric: 'Mittari',
    value: 'Arvo',
    baseline: 'Perustaso',
    candidate: 'Ehdokas',
    delta: 'Muutos',
    change: 'Tulos',
    improved: 'Parani',
    regressed: 'Heikkeni',
    unchanged: 'Ei muutosta',
    mixed: 'Sekalainen',
    not_comparable: 'Ei vertailukelpoinen',
    only_baseline: 'Vain perustasossa',
    only_candidate: 'Vain ehdokkaassa',
    ref: 'Viite',
    question: 'Kysymys',
    kind: 'Tyyppi',
    firstRelevant: 'Ensimmäisen osuvan sija',
    rr: 'RR',
    retrieved: 'Haetut (kärki)',
    expected: 'Odotetut',
    cited: 'Viitatut',
    issues: 'Viittausongelmia',
    abstained: 'Kieltäytyi',
    outcome: 'Kieltäytymisen tulos',
    judgeScore: 'Mallin pisteet (subjektiivinen)',
    error: 'Virhe',
    yes: 'kyllä',
    no: 'ei',
    none: '–',
    reasons: 'Muutokset',
    method: 'Miten luvut lasketaan',
    methodText:
      'Recall@k = osuvat lähteet k:n kärjessä ÷ kaikki osuvat lähteet. Precision@k = osuvat lähteet k:n kärjessä ÷ k. Osumaosuus@k = niiden kysymysten osuus, joilla k:n kärjessä on ainakin yksi osuva lähde. RR = 1 ÷ ensimmäisen osuvan lähteen sija (0, jos mitään ei löytynyt); MRR on sen keskiarvo. nDCG@k käyttää hyötyä 2^arvosana − 1 ja vaimennusta log2(sija + 1). Katso docs/metrics.md.',
    regressionsTitle: 'Kysymykset, joissa tulos heikkeni',
    countsLine: '{regressed} heikkeni, {improved} parani, {mixed} sekalaisia, {unchanged} ennallaan',
  },
} satisfies Record<Language, Record<string, string>>;

export type ReportTextKey = keyof (typeof REPORT_TEXTS)['en'];

export function reportText(language: Language, key: ReportTextKey, params: Record<string, string | number> = {}): string {
  return REPORT_TEXTS[language][key].replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

const METRIC_LABELS: Record<Language, Record<string, string>> = {
  en: {
    mrr: 'MRR (mean reciprocal rank)',
    recall: 'Recall@{k}',
    precision: 'Precision@{k}',
    hit: 'Hit rate@{k}',
    ndcg: 'nDCG@{k}',
    'citations.citationPrecision': 'Cited sources that are expected',
    'citations.retrievedSupportRate': 'Cited sources that were retrieved',
    'citations.citedTotal': 'Cited ids',
    'citations.malformed': 'Malformed cited ids',
    'citations.notRetrieved': 'Cited ids not retrieved',
    'citations.notExpected': 'Cited ids not expected',
    'citations.missingExpected': 'Expected sources not cited',
    'citations.answersWithoutCitations': 'Answers without citations',
    'citations.questionsWithIssues': 'Questions with citation issues',
    'abstention.expectedAbstentions': 'Questions that should be declined',
    'abstention.correctAbstentions': 'Correctly declined',
    'abstention.missedAbstentions': 'Answered although it should decline',
    'abstention.falseAbstentions': 'Declined an answerable question',
    'abstention.accuracy': 'Abstention accuracy',
    'abstention.recall': 'Abstention recall',
    'abstention.precision': 'Abstention precision',
    errors: 'Failed requests',
    'latency.p50Ms': 'Median latency (ms)',
    'latency.p95Ms': '95th percentile latency (ms)',
    'answers.meanScore': 'Mean model score (subjective)',
    'answers.judged': 'Answers scored',
    'answers.errors': 'Scoring failures',
  },
  fi: {
    mrr: 'MRR (käänteisen sijan keskiarvo)',
    recall: 'Recall@{k}',
    precision: 'Precision@{k}',
    hit: 'Osumaosuus@{k}',
    ndcg: 'nDCG@{k}',
    'citations.citationPrecision': 'Viitatuista odotettuja',
    'citations.retrievedSupportRate': 'Viitatuista haettuja',
    'citations.citedTotal': 'Viitattuja tunnisteita',
    'citations.malformed': 'Virheellisiä viitetunnisteita',
    'citations.notRetrieved': 'Viitattuja, joita ei haettu',
    'citations.notExpected': 'Viitattuja, joita ei odotettu',
    'citations.missingExpected': 'Odotettuja, joihin ei viitattu',
    'citations.answersWithoutCitations': 'Vastauksia ilman viitteitä',
    'citations.questionsWithIssues': 'Kysymyksiä, joissa viittausongelmia',
    'abstention.expectedAbstentions': 'Kysymyksiä, joista pitäisi kieltäytyä',
    'abstention.correctAbstentions': 'Kieltäytyi oikein',
    'abstention.missedAbstentions': 'Vastasi, vaikka pitäisi kieltäytyä',
    'abstention.falseAbstentions': 'Kieltäytyi vastattavasta kysymyksestä',
    'abstention.accuracy': 'Kieltäytymisen tarkkuus',
    'abstention.recall': 'Kieltäytymisen kattavuus',
    'abstention.precision': 'Kieltäytymisen täsmällisyys',
    errors: 'Epäonnistuneita pyyntöjä',
    'latency.p50Ms': 'Viiveen mediaani (ms)',
    'latency.p95Ms': 'Viiveen 95. persentiili (ms)',
    'answers.meanScore': 'Mallin pisteiden keskiarvo (subjektiivinen)',
    'answers.judged': 'Pisteytettyjä vastauksia',
    'answers.errors': 'Pisteytyksen virheitä',
  },
};

/** The label of a metric key such as mrr, recall@5 or citations.malformed. */
export function metricLabel(language: Language, metric: string): string {
  const at = /^(recall|precision|hit|ndcg)@(\d+)$/.exec(metric);
  if (at) return METRIC_LABELS[language][at[1]!]!.replace('{k}', at[2]!);
  return METRIC_LABELS[language][metric] ?? metric;
}

const OUTCOMES: Record<Language, Record<string, string>> = {
  en: { correct_abstention: 'Correctly declined', missed_abstention: 'Should have declined', false_abstention: 'Declined wrongly', answered: 'Answered' },
  fi: { correct_abstention: 'Kieltäytyi oikein', missed_abstention: 'Olisi pitänyt kieltäytyä', false_abstention: 'Kieltäytyi turhaan', answered: 'Vastasi' },
};
export const outcomeLabel = (language: Language, outcome: string | null) => (outcome ? (OUTCOMES[language][outcome] ?? outcome) : '–');

const KINDS: Record<Language, Record<string, string>> = {
  en: { answerable: 'Answerable', abstain: 'Should be declined' },
  fi: { answerable: 'Vastattava', abstain: 'Kieltäytyminen' },
};
export const kindLabel = (language: Language, kind: string) => KINDS[language][kind] ?? kind;

const REASONS: Record<Language, Record<string, string>> = {
  en: {
    rr_down: 'first relevant source ranked lower',
    rr_up: 'first relevant source ranked higher',
    recall_down: 'recall@{k} down',
    recall_up: 'recall@{k} up',
    citations_worse: 'more citation issues',
    citations_better: 'fewer citation issues',
    abstention_worse: 'abstention now wrong',
    abstention_better: 'abstention now right',
    error_new: 'request now fails',
    error_fixed: 'request no longer fails',
  },
  fi: {
    rr_down: 'ensimmäinen osuva lähde alempana',
    rr_up: 'ensimmäinen osuva lähde ylempänä',
    recall_down: 'recall@{k} laski',
    recall_up: 'recall@{k} nousi',
    citations_worse: 'enemmän viittausongelmia',
    citations_better: 'vähemmän viittausongelmia',
    abstention_worse: 'kieltäytyminen nyt väärin',
    abstention_better: 'kieltäytyminen nyt oikein',
    error_new: 'pyyntö epäonnistuu nyt',
    error_fixed: 'pyyntö ei enää epäonnistu',
  },
};
export function reasonLabel(language: Language, reason: string): string {
  const m = /^(recall_down|recall_up)@(\d+)$/.exec(reason);
  if (m) return REASONS[language][m[1]!]!.replace('{k}', m[2]!);
  return REASONS[language][reason] ?? reason;
}

const RULES: Record<Language, { flag: string; empty: string; phrases: string; none: string }> = {
  en: { flag: 'the response flag', empty: 'no citations', phrases: 'phrases', none: 'none' },
  fi: { flag: 'vastauksen lippu', empty: 'ei viitteitä', phrases: 'fraasit', none: 'ei sääntöjä' },
};
export function abstentionRules(language: Language, s: { useFlag: boolean; emptyCitations: boolean; phrases: string[] }): string {
  const r = RULES[language];
  const parts: string[] = [];
  if (s.useFlag) parts.push(r.flag);
  if (s.emptyCitations) parts.push(r.empty);
  if (s.phrases.length) parts.push(`${r.phrases} “${s.phrases.join('”, “')}”`);
  return parts.length ? parts.join(', ') : r.none;
}
