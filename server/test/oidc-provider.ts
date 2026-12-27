// A small OpenID Connect provider for the tests: discovery, keys, a token endpoint and signed tokens, on this computer.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWTPayload } from 'jose';

export type Claims = JWTPayload & Record<string, unknown>;
export const CLIENT_ID = 'rag-quality-studio';
export const CLIENT_SECRET = 'client-secret-for-tests';

export interface FakeProvider {
  issuer: string;
  /** Signs a token with the published key. iss, iat and exp are filled in unless given. */
  sign(claims: Claims): Promise<string>;
  /** Signs a token with a key that the provider does not publish. */
  signWithUnknownKey(claims: Claims): Promise<string>;
  /** The token endpoint gives the ID token for this code once, if the PKCE verifier matches the challenge. */
  expectCode(code: string, idToken: string, challenge: string): void;
  /** The key set: how often it was asked for; `down` makes it answer 503. */
  keys: { down: boolean; requests: number };
  close(): Promise<void>;
}

/** The claims of a person with roles for this application. */
export function claimsOf(name: string, ...roles: string[]): Claims {
  return {
    sub: `sub-${name}`,
    email: `${name}@example.com`,
    email_verified: true,
    name: `${name} example`,
    aud: CLIENT_ID,
    azp: CLIENT_ID,
    resource_access: { [CLIENT_ID]: { roles } },
  };
}

export async function startProvider(): Promise<FakeProvider> {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const other = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, { idToken: string; challenge: string }>();
  const keys = { down: false, requests: 0 };
  let issuer = '';

  const server = createServer((req, res) => {
    const json = (status: number, body: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (req.url === '/.well-known/openid-configuration') {
      return json(200, {
        issuer,
        authorization_endpoint: `${issuer}/auth`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        end_session_endpoint: `${issuer}/logout`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      });
    }
    if (req.url === '/jwks') {
      keys.requests++;
      return keys.down ? json(503, {}) : json(200, { keys: [jwk] });
    }
    if (req.method === 'POST' && req.url === '/token') {
      let body = '';
      req.on('data', (chunk) => (body += String(chunk)));
      req.on('end', () => {
        const form = new URLSearchParams(body);
        const expected = codes.get(form.get('code') ?? '');
        codes.delete(form.get('code') ?? '');
        const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (!expected || challenge !== expected.challenge || form.get('client_secret') !== CLIENT_SECRET) return json(400, { error: 'invalid_grant' });
        return json(200, { access_token: 'access', token_type: 'Bearer', expires_in: 300, id_token: expected.idToken });
      });
      return;
    }
    return json(404, {});
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const signWith = (key: CryptoKey, kid: string) => (claims: Claims) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ iss: issuer, iat: now, exp: now + 300, ...claims }).setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' }).sign(key);
  };
  return {
    issuer,
    sign: signWith(privateKey, 'test-key'),
    signWithUnknownKey: signWith(other.privateKey, 'other-key'),
    expectCode: (code, idToken, challenge) => void codes.set(code, { idToken, challenge }),
    keys,
    close: () => new Promise((resolve) => void server.close(() => resolve())),
  };
}
