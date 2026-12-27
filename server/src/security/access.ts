// Who sends a request and what they may do. Every route of the API declares what it needs, and a route without a
// declaration stops the server at the start, so a new one cannot be left open by mistake.
import type { FastifyRequest } from 'fastify';
import type { Config } from '../config.ts';
import { can, type Permission, type Role } from '../domain/roles.ts';
import type { SignInMode } from '../domain/types.ts';
import { HttpError } from '../http.ts';
import type { Actor } from '../services/audit.ts';
import type { People } from '../services/people.ts';
import { bearerToken, sameSecret } from './crypto.ts';
import { parseCookies, SESSION_COOKIE, type Sessions, type SessionPerson } from './sessions.ts';

/** `public`: anyone. `signedIn`: anyone who may use the application. Otherwise a permission that the level gives. */
export type Access = 'public' | 'signedIn' | Permission;

export interface Auth {
  /** A person, the administrator token, or anyone while nobody signs in. */
  kind: 'person' | 'token' | 'open';
  person: SessionPerson | null;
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

export function authenticate(req: FastifyRequest, config: Config, people: People, sessions: Sessions): Auth | null {
  const bearer = bearerToken(req.headers.authorization);
  if (config.adminToken && bearer && sameSecret(bearer, config.adminToken)) return { kind: 'token', person: null, role: 'admin', bearer: true, sessionHash: '', idToken: '' };
  const mode = signInMode(config, people);
  if (mode === 'open') return { kind: 'open', person: null, role: 'admin', bearer: false, sessionHash: '', idToken: '' };
  const session = sessions.find(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
  if (session?.person) return { kind: 'person', person: session.person, role: session.person.role, bearer: false, sessionHash: session.hash, idToken: session.idToken };
  // A session of the administrator token is only for making the first person.
  if (session && mode === 'token') return { kind: 'token', person: null, role: 'admin', bearer: false, sessionHash: session.hash, idToken: '' };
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
  return { kind: auth?.kind ?? 'open', id: auth?.person?.id ?? null, name: auth?.person?.name ?? '', address: req.ip };
}

/** An operator deletes only what the same person has made; an administrator deletes everything. */
export function requireOwnWork(req: FastifyRequest, createdBy: string | null): void {
  if (req.auth && can(req.auth.role, 'admin')) return;
  if (!createdBy || createdBy !== req.auth?.person?.id) throw new HttpError(403, 'not_own_work');
}
