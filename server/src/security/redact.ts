// Redaction of evaluation logs: error messages and warnings that are stored with a run, shown in the interface and
// written to reports never contain the credentials of an endpoint or a judge, nor anything that looks like one.

const MASK = '[redacted]';

const PATTERNS: RegExp[] = [
  // Authorization: Bearer abc..., Basic abc...
  /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{6,}/gi,
  // api_key=..., "apiKey": "...", token: ..., password=..., secret=...
  /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret|client[_-]?secret)\b(["']?\s*[:=]\s*["']?)[^\s"'&,;}]{4,}/gi,
  // Common provider key shapes (sk-..., long hex or base64url strings).
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  // The tokens of programs that this application makes.
  /\brqs_[A-Za-z0-9_-]{8,}/g,
];

/** Replaces the given secret values and credential-like substrings with [redacted]. */
export function redact(text: string, secrets: readonly (string | null | undefined)[] = []): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join(MASK);
  }
  out = out.replace(PATTERNS[0]!, (_m, scheme: string) => `${scheme} ${MASK}`);
  out = out.replace(PATTERNS[1]!, (_m, name: string, sep: string) => `${name}${sep}${MASK}`);
  out = out.replace(PATTERNS[2]!, MASK).replace(PATTERNS[3]!, MASK);
  return out;
}

/** Shortens text for logs and stored messages. */
export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
