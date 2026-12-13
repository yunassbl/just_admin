import type { ReactNode } from 'react';
import type { SessionUser } from '../api/contracts';
import { can, Permission } from '../config/permissions';
import { Forbidden } from './Forbidden';

export function Guard({
  user,
  permission,
  children,
}: {
  user: SessionUser;
  permission: Permission;
  children: ReactNode;
}) {
  return can(user, permission) ? <>{children}</> : <Forbidden />;
}
