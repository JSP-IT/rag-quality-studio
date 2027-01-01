// API errors: a stable code (never translated) and a message in the language of Accept-Language (Finnish or English),
// as the JSP-IT interoperability standard 1.0.0 describes.
import type { FastifyRequest } from 'fastify';
import type { Language } from './domain/types.ts';

const MESSAGES: Record<string, { en: string; fi: string }> = {
  invalid_json: { en: 'The request body is not valid JSON.', fi: 'Pyynnön runko ei ole kelvollista JSONia.' },
  validation: { en: 'Some fields are missing or invalid.', fi: 'Joitakin kenttiä puuttuu tai ne ovat virheellisiä.' },
  unauthorized: { en: 'Sign in first, or send a token that is valid.', fi: 'Kirjaudu ensin sisään tai lähetä voimassa oleva tunniste.' },
  not_allowed: { en: 'Your level does not allow this.', fi: 'Käyttäjätasosi ei salli tätä.' },
  not_own_work: {
    en: 'You can delete only what you have made yourself. Ask an administrator.',
    fi: 'Voit poistaa vain itse tekemäsi. Pyydä ylläpitäjää poistamaan tämä.',
  },
  wrong_password: { en: 'The email address or the password is not right.', fi: 'Sähköpostiosoite tai salasana on väärä.' },
  wrong_token: { en: 'The administrator token is not right.', fi: 'Ylläpitäjän tunniste on väärä.' },
  current_password: { en: 'Your current password is not right.', fi: 'Nykyinen salasanasi on väärä.' },
  setup_code: { en: 'The setup code is not right.', fi: 'Käyttöönottokoodi on väärä.' },
  too_many_attempts: { en: 'Too many attempts. Try again in 15 minutes.', fi: 'Liian monta yritystä. Yritä uudelleen 15 minuutin kuluttua.' },
  already_set_up: { en: 'The first administrator has already been made. Sign in.', fi: 'Ensimmäinen ylläpitäjä on jo luotu. Kirjaudu sisään.' },
  setup_required: { en: 'Make the first administrator before this.', fi: 'Luo ensin ensimmäinen ylläpitäjä.' },
  token_for_programs: {
    en: 'People sign in with their email address. The administrator token now works only for programs.',
    fi: 'Ihmiset kirjautuvat sähköpostiosoitteellaan. Ylläpitäjän tunniste kelpaa enää ohjelmille.',
  },
  people_only: { en: 'Only a person who has signed in can do this.', fi: 'Tämän voi tehdä vain sisään kirjautunut henkilö.' },
  local_login_off: {
    en: 'There are no passwords here. People sign in with single sign-on, and their accounts are managed there.',
    fi: 'Täällä ei ole salasanoja. Henkilöt kirjautuvat kertakirjautumisella, ja heidän tilejään hallitaan siellä.',
  },
  last_admin: { en: 'At least one administrator is needed.', fi: 'Ylläpitäjiä on oltava vähintään yksi.' },
  email_in_use: { en: 'Someone already has this email address.', fi: 'Sähköpostiosoite on jo toisella henkilöllä.' },
  forbidden: { en: 'The request is missing the X-Requested-With header.', fi: 'Pyynnöstä puuttuu X-Requested-With-otsake.' },
  forbidden_host: { en: 'This host name is not allowed. Set ALLOWED_HOSTS or PUBLIC_URL.', fi: 'Tätä palvelinnimeä ei sallita. Aseta ALLOWED_HOSTS tai PUBLIC_URL.' },
  not_found: { en: 'Not found.', fi: 'Ei löytynyt.' },
  idempotency_key_reused: {
    en: 'This Idempotency-Key has already started a run with other content.',
    fi: 'Tällä Idempotency-Key-arvolla on jo käynnistetty ajo, jonka tiedot ovat erilaiset.',
  },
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
  run_not_completed: { en: 'The run was not done to the end.', fi: 'Ajoa ei ole tehty loppuun.' },
  endpoint_deleted: { en: 'The endpoint of this run has been deleted.', fi: 'Tämän ajon päätepiste on poistettu.' },
  already_baseline: { en: 'This run is already the approved baseline.', fi: 'Tämä ajo on jo hyväksytty perustaso.' },
  approval_ended: { en: 'This approval has already ended.', fi: 'Tämä hyväksyntä on jo päättynyt.' },
  baseline_in_use: {
    en: 'An approved baseline would be lost. Take its approval away first.',
    fi: 'Hyväksytty perustaso katoaisi. Poista ensin sen hyväksyntä.',
  },
  already_judged: {
    en: 'The run has already been judged. Changed criteria apply to new runs.',
    fi: 'Ajo on jo arvioitu. Muutetut ehdot koskevat uusia ajoja.',
  },
  no_criteria: { en: 'This dataset and endpoint have no acceptance criteria.', fi: 'Tälle aineistolle ja päätepisteelle ei ole asetettu hyväksymisehtoja.' },
  not_failed: { en: 'Only a run that did not meet the criteria needs this.', fi: 'Tätä tarvitaan vain ajolle, joka ei täyttänyt ehtoja.' },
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
