// API errors: a stable code (never translated) and a message in the language of Accept-Language (Finnish or English),
// as the JSP-IT interoperability standard 1.0.0 describes.
import type { FastifyRequest } from 'fastify';
import type { Language } from './domain/types.ts';

const MESSAGES: Record<string, { en: string; fi: string }> = {
  invalid_json: { en: 'The request body is not valid JSON.', fi: 'Pyynnön runko ei ole kelvollista JSONia.' },
  validation: { en: 'Some fields are missing or invalid.', fi: 'Joitakin kenttiä puuttuu tai ne ovat virheellisiä.' },
  unauthorized: { en: 'Sign in with the admin token.', fi: 'Kirjaudu sisään ylläpitotunnisteella.' },
  forbidden: { en: 'The request is missing the X-Requested-With header.', fi: 'Pyynnöstä puuttuu X-Requested-With-otsake.' },
  forbidden_host: { en: 'This host name is not allowed. Set ALLOWED_HOSTS or PUBLIC_URL.', fi: 'Tätä palvelinnimeä ei sallita. Aseta ALLOWED_HOSTS tai PUBLIC_URL.' },
  not_found: { en: 'Not found.', fi: 'Ei löytynyt.' },
  conflict: { en: 'The request conflicts with the current state.', fi: 'Pyyntö on ristiriidassa nykyisen tilan kanssa.' },
  duplicate_ref: { en: 'Another question of this dataset already has this reference.', fi: 'Aineiston toisella kysymyksellä on jo tämä tunniste.' },
  version_mismatch: { en: 'Someone else changed this in the meantime. Reload and try again.', fi: 'Joku muu muutti tätä välillä. Lataa uudelleen ja yritä uudestaan.' },
  too_large: { en: 'The request body is too large.', fi: 'Pyynnön runko on liian suuri.' },
  rate_limited: { en: 'Too many requests. Try again later.', fi: 'Liikaa pyyntöjä. Yritä myöhemmin uudelleen.' },
  internal: { en: 'Internal server error.', fi: 'Palvelimen sisäinen virhe.' },
  secret_key_missing: {
    en: 'Credentials cannot be stored: the server has no SECRET_KEY.',
    fi: 'Tunnistetietoja ei voi tallentaa: palvelimella ei ole SECRET_KEY-avainta.',
  },
  judge_disabled: {
    en: 'Model-based answer evaluation is off. An administrator can turn it on with JUDGE_ENABLED.',
    fi: 'Mallipohjainen vastausten arviointi on pois päältä. Ylläpitäjä voi ottaa sen käyttöön JUDGE_ENABLED-asetuksella.',
  },
  judge_not_authorised: {
    en: 'This dataset does not authorise sending its content to a model.',
    fi: 'Tämä aineisto ei salli sisältönsä lähettämistä mallille.',
  },
  run_not_finished: { en: 'Both runs must be finished.', fi: 'Molempien ajojen on oltava valmiita.' },
  run_active: { en: 'The run is still in progress. Cancel it first.', fi: 'Ajo on vielä kesken. Peruuta se ensin.' },
  different_datasets: { en: 'Only runs of the same dataset can be compared.', fi: 'Vain saman aineiston ajoja voi verrata.' },
  empty_dataset: { en: 'The dataset has no questions.', fi: 'Aineistossa ei ole kysymyksiä.' },
  not_empty: { en: 'Import needs an empty installation.', fi: 'Tuonti vaatii tyhjän asennuksen.' },
  unsupported_format: { en: 'The document format or version is not supported.', fi: 'Asiakirjan muotoa tai versiota ei tueta.' },
  invalid_csv: { en: 'The CSV file could not be read.', fi: 'CSV-tiedostoa ei voitu lukea.' },
  blocked_address: { en: 'The endpoint address is not allowed.', fi: 'Päätepisteen osoite ei ole sallittu.' },
};

export function languageOf(req: FastifyRequest): Language {
  const header = String(req.headers['accept-language'] ?? '');
  const first = header.split(',')[0]?.trim().toLowerCase() ?? '';
  return first.startsWith('fi') ? 'fi' : 'en';
}

export function messageFor(code: string, language: Language): string {
  const m = MESSAGES[code] ?? MESSAGES.internal!;
  return m[language];
}

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly detail: string | undefined;
  readonly issues: { path: string; message: string }[] | undefined;

  constructor(statusCode: number, code: string, detail?: string, issues?: { path: string; message: string }[]) {
    super(detail ?? code);
    this.statusCode = statusCode;
    this.code = code;
    this.detail = detail;
    this.issues = issues;
  }
}

export const notFound = () => new HttpError(404, 'not_found');

/** Header every state-changing request without a bearer token must carry; browsers cannot send it cross-site. */
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = 'rag-quality-studio';
