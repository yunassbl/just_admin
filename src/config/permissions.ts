import type { Role } from '../api/contracts';

export const PERMISSIONS = [
  'dashboard.view',
  'items.view',
  'items.create',
  'items.update',
  'items.bulkUpdate',
  'items.export',
  'items.delete',
  'categories.view',
  'categories.manage',
  'plans.view',
  'plans.update',
  'posts.view',
  'posts.manage',
  'admins.view',
  'admins.manage',
  'auditLogs.view',
  'settings.view',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const grants: Record<Role, ReadonlySet<Permission>> = {
  super: new Set(PERMISSIONS),
  admin: new Set(
    PERMISSIONS.filter(
      (permission) =>
        ![
          'items.delete',
          'plans.view',
          'plans.update',
          'admins.manage',
        ].includes(permission)
    )
  ),
  manager: new Set([
    'dashboard.view',
    'items.view',
    'categories.view',
    'posts.view',
    'settings.view',
  ]),
};

export function can(user: unknown, permission: Permission | null): boolean {
  if (!user || typeof user !== 'object') return false;
  const candidate = user as {
    role?: unknown;
    status?: unknown;
    mustChangePassword?: unknown;
  };
  if (candidate.status !== 'active' || candidate.mustChangePassword === true) {
    return false;
  }
  if (
    typeof candidate.role !== 'string' ||
    !['super', 'admin', 'manager'].includes(candidate.role)
  ) {
    return false;
  }
  return permission === null || grants[candidate.role as Role].has(permission);
}
