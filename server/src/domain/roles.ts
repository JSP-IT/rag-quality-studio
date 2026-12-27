// The levels of people and what each may do. The server enforces them; the web interface only hides what the server
// would refuse. The same names are used in the sister applications.

export type Role = 'viewer' | 'auditor' | 'operator' | 'admin';
export const ROLES: readonly Role[] = ['viewer', 'auditor', 'operator', 'admin'];

export type Permission =
  /** See datasets, endpoints without credentials, runs, comparisons and reports. */
  | 'read'
  /** Make and change datasets and questions, start and cancel runs, delete own work. */
  | 'work'
  /** See the audit log, the people and their levels, and the server settings without secrets. */
  | 'audit'
  /** Endpoints, credentials, language models, people, the demo, export and import of everything, all deletions. */
  | 'admin';

// The auditor is beside the ladder of the others: always ask for a permission, never compare levels.
const GRANTS: Record<Role, readonly Permission[]> = {
  viewer: ['read'],
  auditor: ['read', 'audit'],
  operator: ['read', 'work'],
  admin: ['read', 'work', 'audit', 'admin'],
};

export const permissionsOf = (role: Role): readonly Permission[] => GRANTS[role];
export const can = (role: Role, permission: Permission): boolean => GRANTS[role].includes(permission);
