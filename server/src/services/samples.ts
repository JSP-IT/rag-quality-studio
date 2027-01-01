// The sample files of samples/: the demo dataset as a dataset document and as CSV, and the two demo fixtures, in
// English and Finnish. They are generated from the built-in demo, so that they always match it.
import { APP_ID } from '../config.ts';
import type { Language } from '../domain/types.ts';
import { toCsv } from './csv.ts';
import { demoDataset, demoFixture, demoQuestions } from './demo.ts';

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function datasetFile(language: Language) {
  const d = demoDataset(language);
  return {
    format: 'rag-quality-studio-dataset',
    formatVersion: 1,
    app: APP_ID,
    appVersion: '0.1.0',
    exportedAt: '2026-12-18T09:00:00.000Z',
    dataset: { name: d.name.replace(/^Demo: /, ''), description: d.description, language: d.language, sourceIdPattern: d.sourceIdPattern },
    questions: demoQuestions(language),
  };
}

function questionsCsvFile(language: Language): string {
  const header =
    language === 'fi'
      ? ['viite', 'kysymys', 'tyyppi', 'odotetut_lähteet', 'arvosanat', 'viitevastaus', 'avainsanat', 'muistiinpanot', 'kriittinen']
      : ['ref', 'question', 'kind', 'expected_sources', 'grades', 'reference_answer', 'tags', 'notes', 'critical'];
  const kind = (k: string) => (language === 'fi' ? (k === 'abstain' ? 'kieltäytyminen' : 'vastattava') : k);
  return toCsv(
    [
      header,
      ...demoQuestions(language).map((q) => [
        q.ref,
        q.text,
        kind(q.kind),
        q.expectedSources.map((e) => e.id).join('|'),
        q.expectedSources.map((e) => String(e.grade)).join('|'),
        q.referenceAnswer,
        q.tags.join('|'),
        q.notes,
        q.critical ? (language === 'fi' ? 'kyllä' : 'yes') : '',
      ]),
    ],
    language,
  );
}

export function sampleFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const language of ['en', 'fi'] as const) {
    out[`dataset-${language}.json`] = json(datasetFile(language));
    out[`questions-${language}.csv`] = questionsCsvFile(language);
    out[`fixture-baseline-${language}.json`] = json(demoFixture(language, 'baseline'));
    out[`fixture-candidate-${language}.json`] = json(demoFixture(language, 'candidate'));
  }
  return out;
}
