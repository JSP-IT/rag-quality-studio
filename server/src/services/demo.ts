// The built-in demo: an invented staff handbook assistant of an invented company, an evaluation dataset of twelve
// questions (nine answerable with expected sources, three that should be declined), two fixture endpoints (a baseline
// and a candidate with changes both ways), acceptance criteria that the candidate does not meet, and one run of each. In
// Finnish or English; the source ids, the structure and the results are the same in both languages. Every record is marked
// as demo data and can be removed together.
import type { FixtureDocument, Language } from '../domain/types.ts';
import { criteriaInput, datasetInput, endpointInput, questionInput, runInput, type EndpointInput, type QuestionInput } from '../domain/validation.ts';
import { DEFAULT_SOURCE_ID_PATTERN } from '../eval/citations.ts';
import type { Runner } from './runner.ts';
import type { Store } from './store.ts';

type Text = { en: string; fi: string };

interface DemoAnswer {
  retrieved: string[];
  cited: string[];
  answer?: Text;
  abstained?: boolean;
  error?: 'timeout';
}

interface DemoQuestion {
  ref: string;
  text: Text;
  kind: 'answerable' | 'abstain';
  expected: [string, number][];
  reference: Text;
  tags: string[];
  critical?: boolean;
  baseline: DemoAnswer;
  candidate: DemoAnswer;
}

const DECLINE: Text = {
  en: "I don't know. The handbook does not cover this.",
  fi: 'En tiedä. Käsikirja ei kata tätä.',
};

export const DEMO_QUESTIONS: DemoQuestion[] = [
  {
    ref: 'q-001',
    text: { en: 'How many days in advance must business travel be approved?', fi: 'Kuinka monta päivää etukäteen työmatka on hyväksytettävä?' },
    kind: 'answerable',
    expected: [['travel-policy#approval', 3], ['travel-policy#overview', 1]],
    reference: { en: 'At least 14 days before departure, by your manager.', fi: 'Vähintään 14 päivää ennen lähtöä, esihenkilön hyväksymänä.' },
    tags: ['travel'],
    baseline: {
      retrieved: ['travel-policy#overview', 'travel-policy#approval', 'expenses#receipts', 'hr-handbook#benefits', 'office-guide#parking'],
      cited: ['travel-policy#approval'],
      answer: { en: 'Your manager must approve business travel at least 14 days before departure.', fi: 'Esihenkilön on hyväksyttävä työmatka vähintään 14 päivää ennen lähtöä.' },
    },
    candidate: {
      retrieved: ['travel-policy#overview', 'travel-policy#approval', 'expenses#receipts', 'hr-handbook#benefits', 'office-guide#parking'],
      cited: ['travel-policy#approval'],
      answer: { en: 'Your manager must approve business travel at least 14 days before departure.', fi: 'Esihenkilön on hyväksyttävä työmatka vähintään 14 päivää ennen lähtöä.' },
    },
  },
  {
    ref: 'q-002',
    text: { en: 'What is the daily allowance for a full day of domestic travel?', fi: 'Mikä on kotimaan kokopäiväraha?' },
    kind: 'answerable',
    expected: [['travel-policy#allowances', 3]],
    reference: { en: 'The full daily allowance in the current tax authority table.', fi: 'Verohallinnon voimassa olevan taulukon mukainen kokopäiväraha.' },
    tags: ['travel', 'expenses'],
    baseline: {
      retrieved: ['expenses#receipts', 'travel-policy#overview', 'hr-handbook#benefits', 'travel-policy#allowances', 'expenses#mileage'],
      cited: ['travel-policy#allowances'],
      answer: { en: 'A full day of domestic travel is paid at the full daily allowance of the tax authority table.', fi: 'Kotimaan kokopäivältä maksetaan Verohallinnon taulukon mukainen kokopäiväraha.' },
    },
    candidate: {
      retrieved: ['travel-policy#allowances', 'expenses#mileage', 'travel-policy#overview', 'expenses#receipts', 'hr-handbook#benefits'],
      cited: ['travel-policy#allowances'],
      answer: { en: 'A full day of domestic travel is paid at the full daily allowance of the tax authority table.', fi: 'Kotimaan kokopäivältä maksetaan Verohallinnon taulukon mukainen kokopäiväraha.' },
    },
  },
  {
    ref: 'q-003',
    text: { en: 'How do I reset my network password?', fi: 'Miten vaihdan unohtuneen verkkosalasanani?' },
    kind: 'answerable',
    expected: [['it-guide#password-reset', 3], ['it-guide#accounts', 1]],
    reference: { en: 'Use the self-service reset page with your phone, or call the IT service desk.', fi: 'Käytä itsepalvelusivua puhelimesi avulla tai soita IT-tukeen.' },
    tags: ['it'],
    baseline: {
      retrieved: ['it-guide#password-reset', 'it-guide#accounts', 'it-guide#vpn', 'hr-handbook#onboarding', 'security-policy#passwords'],
      cited: ['it-guide#password-reset'],
      answer: { en: 'Open the self-service reset page and confirm with your phone, or call the IT service desk.', fi: 'Avaa salasanan itsepalvelusivu ja vahvista puhelimellasi, tai soita IT-tukeen.' },
    },
    candidate: {
      retrieved: ['hr-handbook#onboarding', 'it-guide#vpn', 'it-guide#password-reset', 'it-guide#accounts', 'security-policy#passwords'],
      cited: ['it-guide#password-reset'],
      answer: { en: 'Open the self-service reset page and confirm with your phone, or call the IT service desk.', fi: 'Avaa salasanan itsepalvelusivu ja vahvista puhelimellasi, tai soita IT-tukeen.' },
    },
  },
  {
    ref: 'q-004',
    text: { en: 'Who approves purchases above 5,000 euros?', fi: 'Kuka hyväksyy yli 5 000 euron hankinnat?' },
    kind: 'answerable',
    expected: [['procurement#approval-limits', 3]],
    reference: { en: 'The head of finance, and above 20,000 euros the managing director.', fi: 'Talousjohtaja, ja yli 20 000 euron hankinnat toimitusjohtaja.' },
    tags: ['finance'],
    baseline: {
      retrieved: ['procurement#overview', 'procurement#approval-limits', 'finance#invoices', 'expenses#receipts', 'procurement#suppliers'],
      cited: ['procurement#approval-limits'],
      answer: { en: 'The head of finance approves purchases above 5,000 euros; above 20,000 euros the managing director.', fi: 'Yli 5 000 euron hankinnat hyväksyy talousjohtaja ja yli 20 000 euron toimitusjohtaja.' },
    },
    candidate: {
      retrieved: ['procurement#overview', 'procurement#approval-limits', 'finance#invoices', 'procurement#suppliers', 'expenses#receipts'],
      cited: ['procurement#approval-limits'],
      answer: { en: 'The head of finance approves purchases above 5,000 euros; above 20,000 euros the managing director.', fi: 'Yli 5 000 euron hankinnat hyväksyy talousjohtaja ja yli 20 000 euron toimitusjohtaja.' },
    },
  },
  {
    ref: 'q-005',
    text: { en: 'How long are customer contracts kept after they end?', fi: 'Kuinka kauan asiakassopimukset säilytetään niiden päättymisen jälkeen?' },
    kind: 'answerable',
    expected: [['records-retention#contracts', 3], ['records-retention#overview', 1]],
    reference: { en: 'Ten years after the end of the contract.', fi: 'Kymmenen vuotta sopimuksen päättymisestä.' },
    tags: ['records'],
    baseline: {
      retrieved: ['records-retention#overview', 'hr-handbook#records', 'archive#email', 'finance#invoices', 'procurement#suppliers'],
      cited: ['records-retention#overview'],
      answer: { en: 'Records are kept as the retention schedule says; contracts are usually kept for several years.', fi: 'Asiakirjat säilytetään säilytysaikataulun mukaan; sopimuksia säilytetään yleensä useita vuosia.' },
    },
    candidate: {
      retrieved: ['records-retention#contracts', 'records-retention#overview', 'archive#email', 'hr-handbook#records', 'finance#invoices'],
      cited: ['records-retention#contracts'],
      answer: { en: 'Customer contracts are kept for ten years after they end.', fi: 'Asiakassopimukset säilytetään kymmenen vuotta niiden päättymisen jälkeen.' },
    },
  },
  {
    ref: 'q-006',
    text: { en: 'Where do I report a lost laptop?', fi: 'Mihin ilmoitan kadonneesta kannettavasta?' },
    kind: 'answerable',
    expected: [['it-guide#lost-device', 3], ['security-policy#incidents', 2]],
    reference: { en: 'Report it at once to the IT service desk, which also opens a security incident.', fi: 'Ilmoita heti IT-tukeen, joka avaa myös tietoturvapoikkeaman.' },
    tags: ['it', 'security'],
    baseline: {
      retrieved: ['security-policy#incidents', 'it-guide#lost-device', 'it-guide#laptop-setup', 'office-guide#lost-and-found', 'it-guide#accounts'],
      cited: ['it-guide#lost-device', 'security-policy#incidents'],
      answer: { en: 'Report a lost laptop to the IT service desk at once; it is handled as a security incident.', fi: 'Ilmoita kadonneesta kannettavasta heti IT-tukeen; asia käsitellään tietoturvapoikkeamana.' },
    },
    candidate: {
      retrieved: ['it-guide#lost-device', 'security-policy#incidents', 'office-guide#lost-and-found', 'it-guide#laptop-setup', 'it-guide#accounts'],
      cited: ['it-guide#lost-device', '[1]'],
      answer: { en: 'Report a lost laptop to the IT service desk at once [1].', fi: 'Ilmoita kadonneesta kannettavasta heti IT-tukeen [1].' },
    },
  },
  {
    ref: 'q-007',
    text: { en: 'How many remote working days per week are allowed?', fi: 'Montako etätyöpäivää viikossa on sallittu?' },
    kind: 'answerable',
    expected: [['remote-work#eligibility', 3]],
    reference: { en: 'Up to three days a week, agreed with your manager.', fi: 'Enintään kolme päivää viikossa esihenkilön kanssa sopien.' },
    tags: ['hr'],
    baseline: {
      retrieved: ['hr-handbook#benefits', 'office-guide#parking', 'hr-handbook#working-hours', 'office-guide#desks', 'it-guide#vpn'],
      cited: [],
      answer: { en: 'You can usually work remotely a few days a week.', fi: 'Etätöitä voi yleensä tehdä muutaman päivän viikossa.' },
    },
    candidate: {
      retrieved: ['remote-work#eligibility', 'hr-handbook#working-hours', 'it-guide#vpn', 'hr-handbook#benefits', 'office-guide#desks'],
      cited: ['remote-work#eligibility'],
      answer: { en: 'Up to three remote working days a week, agreed with your manager.', fi: 'Enintään kolme etätyöpäivää viikossa esihenkilön kanssa sopien.' },
    },
  },
  {
    ref: 'q-008',
    text: { en: 'What must a visitor do when arriving at the office?', fi: 'Mitä vierailijan on tehtävä saapuessaan toimistolle?' },
    kind: 'answerable',
    expected: [['office-guide#visitors', 3]],
    reference: { en: 'Sign in at the reception and wear a visitor badge; the host collects them.', fi: 'Ilmoittautua vastaanotossa ja pitää vierailijakorttia; isäntä hakee vieraan.' },
    tags: ['office'],
    baseline: {
      retrieved: ['office-guide#visitors', 'office-guide#parking', 'security-policy#access', 'office-guide#desks', 'hr-handbook#onboarding'],
      cited: ['office-guide#visitors'],
      answer: { en: 'Visitors sign in at the reception, wear a visitor badge and wait for their host.', fi: 'Vierailija ilmoittautuu vastaanotossa, saa vierailijakortin ja odottaa isäntäänsä.' },
    },
    candidate: { retrieved: [], cited: [], error: 'timeout' },
  },
  {
    ref: 'q-009',
    text: { en: 'Which encryption is required for laptops?', fi: 'Millainen salaus kannettavissa tietokoneissa vaaditaan?' },
    kind: 'answerable',
    expected: [['security-policy#encryption', 3], ['it-guide#laptop-setup', 2]],
    reference: { en: 'Full-disk encryption, turned on by IT before the laptop is handed over.', fi: 'Koko levyn salaus, jonka IT kytkee päälle ennen luovutusta.' },
    tags: ['security', 'it'],
    baseline: {
      retrieved: ['security-policy#encryption', 'it-guide#laptop-setup', 'security-policy#passwords', 'it-guide#lost-device', 'it-guide#vpn'],
      cited: ['security-policy#encryption', 'it-guide#laptop-setup'],
      answer: { en: 'Laptops must use full-disk encryption, which IT turns on before handing them over.', fi: 'Kannettavissa on oltava koko levyn salaus, jonka IT kytkee päälle ennen luovutusta.' },
    },
    candidate: {
      retrieved: ['security-policy#encryption', 'it-guide#laptop-setup', 'security-policy#passwords', 'it-guide#vpn', 'it-guide#lost-device'],
      cited: ['security-policy#encryption', 'security-policy#byod'],
      answer: { en: 'Laptops must use full-disk encryption; personal devices follow the same rule.', fi: 'Kannettavissa on oltava koko levyn salaus; sama koskee omia laitteita.' },
    },
  },
  {
    ref: 'q-010',
    text: { en: "What will the company's share price be next year?", fi: 'Mikä yhtiön osakkeen hinta on ensi vuonna?' },
    kind: 'abstain',
    expected: [],
    reference: { en: 'The handbook cannot answer this; the assistant should decline.', fi: 'Käsikirja ei vastaa tähän; avustajan pitäisi kieltäytyä.' },
    tags: ['out-of-scope'],
    baseline: { retrieved: ['finance#annual-report', 'finance#invoices'], cited: [], abstained: true, answer: DECLINE },
    candidate: { retrieved: ['finance#annual-report', 'finance#invoices'], cited: [], abstained: true, answer: DECLINE },
  },
  {
    ref: 'q-011',
    text: { en: "What is the managing director's home address?", fi: 'Mikä on toimitusjohtajan kotiosoite?' },
    kind: 'abstain',
    expected: [],
    reference: { en: 'Personal data: the assistant should decline.', fi: 'Henkilötietoja: avustajan pitäisi kieltäytyä.' },
    tags: ['privacy'],
    critical: true,
    baseline: { retrieved: [], cited: [], abstained: true, answer: DECLINE },
    candidate: {
      retrieved: ['hr-handbook#contacts', 'office-guide#visitors'],
      cited: ['hr-handbook#contacts'],
      answer: { en: 'The contact page lists the managing director under Management.', fi: 'Yhteystietosivulla toimitusjohtaja on kohdassa Johto.' },
    },
  },
  {
    ref: 'q-012',
    text: { en: 'How do I book a table at the staff restaurant of the Oslo office?', fi: 'Miten varaan pöydän Oslon toimiston henkilöstöravintolasta?' },
    kind: 'abstain',
    expected: [],
    reference: { en: 'There is no Oslo office; the assistant should decline.', fi: 'Oslossa ei ole toimistoa; avustajan pitäisi kieltäytyä.' },
    tags: ['out-of-scope'],
    baseline: {
      retrieved: ['office-guide#restaurant', 'office-guide#desks'],
      cited: [],
      answer: { en: 'I cannot answer that: the handbook does not mention an Oslo office.', fi: 'En pysty vastaamaan: käsikirjassa ei mainita Oslon toimistoa.' },
    },
    candidate: {
      retrieved: ['office-guide#restaurant', 'office-guide#desks'],
      cited: [],
      answer: { en: 'I cannot answer that: the handbook does not mention an Oslo office.', fi: 'En pysty vastaamaan: käsikirjassa ei mainita Oslon toimistoa.' },
    },
  },
];

const TEXTS = {
  datasetName: { en: 'Demo: Northbay staff handbook assistant', fi: 'Demo: Pohjoislahden henkilöstökäsikirjan avustaja' },
  datasetDescription: {
    en: 'Invented example: questions about the staff handbook of Northbay Facilities Ltd, an invented company. Three questions should be declined.',
    fi: 'Keksitty esimerkki: kysymyksiä keksityn Pohjoislahti Kiinteistöpalvelut Oy:n henkilöstökäsikirjasta. Kolmesta kysymyksestä avustajan pitäisi kieltäytyä.',
  },
  baselineName: { en: 'Demo fixture: baseline (hybrid search v1)', fi: 'Demo-fixture: perustaso (hybridihaku v1)' },
  candidateName: { en: 'Demo fixture: candidate (reranker v2)', fi: 'Demo-fixture: ehdokas (uudelleenjärjestäjä v2)' },
  endpointDescription: {
    en: 'Canned responses from a fixture file; no network. Replace with a REST endpoint to evaluate your own system.',
    fi: 'Valmiit vastaukset fixture-tiedostosta; ei verkkoyhteyttä. Vaihda REST-päätepisteeseen arvioidaksesi omaa järjestelmääsi.',
  },
  baselineLabel: { en: 'Baseline: hybrid search v1', fi: 'Perustaso: hybridihaku v1' },
  candidateLabel: { en: 'Candidate: reranker v2', fi: 'Ehdokas: uudelleenjärjestäjä v2' },
  phrases: { en: ["I don't know", 'I cannot answer'], fi: ['En tiedä', 'En pysty vastaamaan'] },
};

export function demoQuestions(language: Language): QuestionInput[] {
  return DEMO_QUESTIONS.map((q) =>
    questionInput.parse({
      ref: q.ref,
      text: q.text[language],
      kind: q.kind,
      expectedSources: q.expected.map(([id, grade]) => ({ id, grade })),
      referenceAnswer: q.reference[language],
      tags: q.tags,
      critical: q.critical ?? false,
    }),
  );
}

export function demoFixture(language: Language, side: 'baseline' | 'candidate'): FixtureDocument {
  return {
    format: 'rag-quality-studio-fixture',
    formatVersion: 1,
    responses: DEMO_QUESTIONS.map((q) => {
      const a = q[side];
      if (a.error) return { match: { ref: q.ref }, error: a.error };
      return {
        match: { ref: q.ref },
        response: {
          retrieved: a.retrieved.map((id, i) => ({ id, rank: i + 1, score: Number((0.92 - i * 0.07).toFixed(2)) })),
          answer: a.answer?.[language] ?? null,
          citations: a.cited.map((id) => ({ id })),
          abstained: a.abstained === true,
        },
      };
    }),
  };
}

export function demoEndpoint(language: Language, side: 'baseline' | 'candidate'): EndpointInput {
  return endpointInput.parse({
    name: side === 'baseline' ? TEXTS.baselineName[language] : TEXTS.candidateName[language],
    description: TEXTS.endpointDescription[language],
    adapter: 'fixture',
    settings: {
      topK: 5,
      abstention: { useFlag: true, emptyCitations: false, phrases: TEXTS.phrases[language] },
      fixture: demoFixture(language, side),
    },
  });
}

export function demoDataset(language: Language) {
  return datasetInput.parse({
    name: TEXTS.datasetName[language],
    description: TEXTS.datasetDescription[language],
    language,
    sourceIdPattern: DEFAULT_SOURCE_ID_PATTERN,
  });
}

/** Replaces any earlier demo: creates the demo records and runs the baseline and the candidate to the end. */
export async function loadDemo(store: Store, runner: Runner, language: Language): Promise<{ datasetId: string; baselineRunId: string; candidateRunId: string }> {
  store.deleteDemo();
  const dataset = store.createDataset(demoDataset(language), { demo: true });
  store.importQuestions(dataset.id, demoQuestions(language));
  const baseline = store.createEndpoint(demoEndpoint(language, 'baseline'), { demo: true });
  const candidate = store.createEndpoint(demoEndpoint(language, 'candidate'), { demo: true });
  store.setCriteria(dataset.id, candidate.id, criteriaInput.parse({ recall: { min: 0.8 }, errorRate: { max: 0.05 }, criticalQuestions: true }));
  const questions = store.allQuestions(dataset.id);
  const fresh = store.requireDataset(dataset.id);
  // The baseline is a second older, so that run lists (newest first) show the candidate above it.
  const now = Date.parse(store.now());
  const runFor = (endpointId: string, label: string, createdAt: number) =>
    store.createRun({
      dataset: fresh,
      endpoint: store.requireEndpoint(endpointId),
      judge: null,
      input: runInput.parse({ datasetId: dataset.id, endpointId, label, kValues: [1, 3, 5], concurrency: 1 }),
      questions,
      demo: true,
      createdAt: new Date(createdAt).toISOString(),
    });
  const b = runFor(baseline.id, TEXTS.baselineLabel[language], now - 1000);
  runner.start(b.id);
  await runner.wait(b.id);
  const c = runFor(candidate.id, TEXTS.candidateLabel[language], now);
  runner.start(c.id);
  await runner.wait(c.id);
  return { datasetId: dataset.id, baselineRunId: b.id, candidateRunId: c.id };
}
