// The generic REST adapter: sends each question to a configured URL (POST with a JSON body template, or GET with
// placeholders in the URL), with an optional credential header, and maps the JSON response with ResponseMapping.
import type { EndpointSettings, RestSettings } from '../domain/types.ts';
import { mapResponse, parseJson } from './mapping.ts';
import type { Transport } from './transport.ts';
import { AdapterError, type AdapterResponse, type RetrievalAdapter, type RetrievalRequest } from './types.ts';

export const PLACEHOLDERS = ['question', 'questionId', 'questionRef', 'topK', 'language'] as const;
type Vars = Record<(typeof PLACEHOLDERS)[number], string | number>;

const varsOf = (r: RetrievalRequest): Vars => ({
  question: r.question,
  questionId: r.questionId,
  questionRef: r.questionRef,
  topK: r.topK,
  language: r.language,
});

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;

function interpolate(text: string, vars: Vars, encode: (s: string) => string): string {
  return text.replace(PLACEHOLDER, (m, name: string) => (name in vars ? encode(String(vars[name as keyof Vars])) : m));
}

/**
 * Renders the JSON body template. The template is parsed as JSON first and placeholders are replaced inside string
 * values only, so a question can never change the structure of the request: a value that is exactly "{{topK}}"
 * becomes the number, any other placeholder is inserted as text.
 */
export function renderBody(template: string, request: RetrievalRequest): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(template);
  } catch {
    throw new AdapterError('template', 'The request body template is not valid JSON');
  }
  const vars = varsOf(request);
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const exact = /^\{\{\s*(\w+)\s*\}\}$/.exec(v);
      if (exact && exact[1] === 'topK') return vars.topK;
      return interpolate(v, vars, (s) => s);
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return JSON.stringify(walk(parsed));
}

/** Renders the URL: placeholders are URL-encoded. */
export function renderUrl(url: string, request: RetrievalRequest): string {
  return interpolate(url, varsOf(request), encodeURIComponent);
}

export class RestAdapter implements RetrievalAdapter {
  readonly kind = 'rest' as const;
  readonly #settings: EndpointSettings;
  readonly #rest: RestSettings;
  readonly #secret: string | null;
  readonly #transport: Transport;

  constructor(settings: EndpointSettings, secret: string | null, transport: Transport) {
    if (!settings.rest) throw new AdapterError('template', 'The endpoint has no REST settings');
    this.#settings = settings;
    this.#rest = settings.rest;
    this.#secret = secret;
    this.#transport = transport;
  }

  async query(request: RetrievalRequest, signal?: AbortSignal): Promise<AdapterResponse> {
    const rest = this.#rest;
    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': 'rag-quality-studio' };
    for (const [k, v] of Object.entries(rest.headers)) headers[k.toLowerCase()] = v;
    if (this.#secret && rest.authHeader) headers[rest.authHeader.toLowerCase()] = `${rest.authPrefix}${this.#secret}`;
    let body: string | undefined;
    if (rest.method === 'POST') {
      body = renderBody(rest.bodyTemplate, request);
      headers['content-type'] = 'application/json';
    }
    const response = await this.#transport({
      url: renderUrl(rest.url, request),
      method: rest.method,
      headers,
      body,
      timeoutMs: this.#settings.timeoutMs,
      maxBytes: this.#settings.maxResponseBytes,
      signal,
    });
    if (response.status < 200 || response.status > 299) {
      throw new AdapterError('http_status', `The endpoint answered HTTP ${response.status}`);
    }
    return mapResponse(parseJson(response.body), rest.mapping);
  }
}
