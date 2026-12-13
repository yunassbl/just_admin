import type {
  Admin,
  AdminCreateInput,
  AdminUpdateInput,
  Role,
} from '../../api/contracts';

export interface AdminCreateDraft {
  email: string;
  name: string;
  role: Role;
}
export function createDraft(): AdminCreateDraft {
  return { email: '', name: '', role: 'manager' };
}
export function editDraft(admin: Admin): AdminUpdateInput {
  return { name: admin.name, role: admin.role, status: admin.status };
}
export function createChanged(value: AdminCreateInput): boolean {
  return value.email !== '' || value.name !== '' || value.role !== 'manager';
}
export function editChanged(value: AdminUpdateInput, original: Admin): boolean {
  return (
    value.name !== original.name ||
    value.role !== original.role ||
    value.status !== original.status
  );
}
export function adminListReturn(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.includes('\\') ||
    value.includes('#') ||
    Array.from(value).some(
      (c) => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127
    )
  )
    return '/admins';
  return value === '/admins' || value.startsWith('/admins?')
    ? value
    : '/admins';
}
