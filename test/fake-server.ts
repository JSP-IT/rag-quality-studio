import { vi } from 'vitest';
import type { AppInfo, Permission, Role } from '../src/api';

const PERMISSIONS: Record<Role, Permission[]> = { viewer: ['read'], auditor: ['read', 'audit'], operator: ['read', 'work'], admin: ['read', 'work', 'audit', 'admin'] };

export function info(change: Partial<AppInfo> = {}, role?: Role): AppInfo {
  return {
    app: 'rag-quality-studio',
    version: '0.0.0',
    installationId: 'i',
    authRequired: role !== undefined,
    authenticated: true,
    signIn: role ? 'password' : 'open',
    person: role ? { id: 'me', name: 'Aino Example', email: 'aino@example.com', role, sso: false, hasPassword: true } : null,
    program: null,
    permissions: role ? PERMISSIONS[role] : PERMISSIONS.admin,
    sso: null,
    ssoAuto: false,
    signedOut: false,
    judgeEnabled: true,
    secretsAvailable: true,
    allowPrivateNetworks: false,
    ...change,
  };
}

export interface Sent {
  method: string;
  path: string;
  body: unknown;
}

/** Answers the page's requests: `answers` by "METHOD /path", and an empty page of a list for the rest. */
export function fakeServer(answers: Record<string, unknown>): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    const path = url.replace('api/v1', '').split('?')[0]!;
    const method = options.method ?? 'GET';
    sent.push({ method, path, body: options.body ? JSON.parse(String(options.body)) : undefined });
    let answer: unknown = answers[`${method} ${path}`] ?? { items: [], nextCursor: null };
    if (typeof answer === 'function') answer = (answer as () => unknown)();
    return answer instanceof Response ? answer : new Response(JSON.stringify(answer), { status: 200 });
  });
  return sent;
}
