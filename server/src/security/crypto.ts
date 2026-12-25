// Encryption of stored credentials (endpoint and judge API keys) with AES-256-GCM. The key comes from SECRET_KEY or
// SECRET_KEY_FILE and is never stored in the database. Each value is bound to its record (additional authenticated
// data), so a value copied to another record does not decrypt.
import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

const PREFIX = 'v1';

export class SecretBox {
  readonly #key: Buffer;

  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error('The secret key must be 32 bytes');
    this.#key = Buffer.from(key);
  }

  encrypt(plaintext: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv);
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [PREFIX, iv.toString('base64'), tag.toString('base64'), body.toString('base64')].join(':');
  }

  decrypt(stored: string, context: string): string {
    const [prefix, iv, tag, body] = stored.split(':');
    if (prefix !== PREFIX || !iv || !tag || body === undefined) throw new Error('Unknown credential format');
    const decipher = createDecipheriv('aes-256-gcm', this.#key, Buffer.from(iv, 'base64'));
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8');
  }
}

/** Compares two secrets in constant time (for the admin token). */
export function sameSecret(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
}

/** The token of an "Authorization: Bearer ..." header, or "". It runs before authentication, so it takes linear time. */
export function bearerToken(header: string | undefined): string {
  return header && /^Bearer\s/i.test(header) ? header.slice('Bearer '.length).trim() : '';
}
