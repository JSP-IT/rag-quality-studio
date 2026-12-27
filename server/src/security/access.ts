// Who sends a request and what they may do. Every route of the API declares what it needs, and a route without a
// declaration stops the server at the start, so a new one cannot be left open by mistake.
import type { FastifyRequest } from 'fastify';
import type { Config } from '../config.ts';
import { can, type Permission, type Role } from '../domain/roles.ts';
import type { ProgramToken, SignInMode } from '../domain/types.ts';
import { HttpError } from '../http.ts';
import type { Actor } from '../services/audit.ts';
import type { People } from '../services/people.ts';
import type { ProgramTokens } from '../services/tokens.ts';
import { bearerToken, sameSecret } from './crypto.ts';
import { parseCookies, SESSION_COOKIE, type Sessions, type SessionPerson } from './sessions.ts';

/** `public`: anyone. `signedIn`: anyone who may use the application. Otherwise a permission that the level gives. */
export type Access = 'public' | 'signedIn' | Permission;

export interface Auth {
  /** A person, a program with a token of its own, the administrator token, or anyone while nobody signs in. */
  kind: 'person' | 'program' | 'token' | 'open';
  person: SessionPerson | null;
  program: ProgramToken | null;
  role: Role;
  /** Sent as a bearer token by a program, so no cookie is involved. */
  bearer: boolean;
  /** The session, for keeping it when the others of the person end. */
  sessionHash: string;
  /** The ID token of a session from single sign-on; otherwise empty. */
  idToken: string;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    access?: Access;
  }
  interface FastifyRequest {
    auth: Auth | null;
  }
}

/** The options of a route: what it needs, and other options such as a body limit. */
export function needs(access: Access, options?: { bodyLimit?: number; config?: object }) {
  return { ...options, config: { ...options?.config, access } };
}

/**
 * How people get in. Until the first person is made the application works as before: with the administrator token, or
 * without signing in. A setup code that was given beforehand, or single sign-on, means that signing in is wanted from the
 * start. With only single sign-on there is nothing to set up here.
 */
export function signInMode(config: Config, people: People): SignInMode {
  if (!config.localLogin) return 'sso';
  if (people.any()) return 'password';
  if (config.adminToken) return 'token';
  return config.setupCode || config.oidc ? 'setup' : 'open';
}

const NOBODY = { person: null, program: null, bearer: false, sessionHash: '', idToken: '' };

export function authenticate(req: FastifyRequest, config: Config, people: People, sessions: Sessions, tokens: ProgramTokens): Auth | null {
  const header = req.headers.authorization ?? '';
  // A token that was sent decides alone. A wrong or an old one never gives the rights of a session, or of anyone while nobody
  // signs in: then a program would go on with more rights than it was given.
  if (/^Bearer(\s|$)/i.test(header)) {
    const bearer = bearerToken(header);
    if (config.adminToken && sameSecret(bearer, config.adminToken)) return { ...NOBODY, kind: 'token', role: 'admin', bearer: true };
    const program = tokens.use(bearer);
    return program && { ...NOBODY, kind: 'program', program, role: program.role, bearer: true };
  }
  const mode = signInMode(config, people);
  if (mode === 'open') return { ...NOBODY, kind: 'open', role: 'admin' };
  const session = sessions.find(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
  if (session?.person) return { ...NOBODY, kind: 'person', person: session.person, role: session.person.role, sessionHash: session.hash, idToken: session.idToken };
  // A session of the administrator token is only for making the first person.
  if (session && mode === 'token') return { ...NOBODY, kind: 'token', role: 'admin', sessionHash: session.hash };
  return null;
}

export function authorise(access: Access, auth: Auth | null): void {
  if (access === 'public') return;
  if (!auth) throw new HttpError(401, 'unauthorized');
  if (access !== 'signedIn' && !can(auth.role, access)) throw new HttpError(403, 'not_allowed');
}

/** The sender of the request for the audit log. */
export function actorOf(req: FastifyRequest): Actor {
  const auth = req.auth;
  const who = auth?.person ?? auth?.program;
  return { kind: auth?.kind ?? 'open', id: who?.id ?? null, name: who?.name ?? '', address: req.ip };
}

/** Whose work it is that the request makes: a person's or a program's. Without either it is nobody's. */
export function makerOf(req: FastifyRequest): string | null {
  return req.auth?.person?.id ?? req.auth?.program?.id ?? null;
}

/** An operator deletes only what the same person or program has made; an administrator deletes everything. */
export function requireOwnWork(req: FastifyRequest, createdBy: string | null): void {
  if (req.auth && can(req.auth.role, 'admin')) return;
  if (!createdBy || createdBy !== makerOf(req)) throw new HttpError(403, 'not_own_work');
}
