import type {
  AdminCreateInput,
  AdminStatus,
  AdminUpdateInput,
  Role,
} from '../api/contracts';
import { isValidEmail } from './validation';

export const ADMIN_ROLES: readonly Role[] = ['super', 'admin', 'manager'];
export const ADMIN_STATUSES: readonly AdminStatus[] = [
  'active',
  'inactive',
  'deleted',
];
export const ADMIN_UPDATE_FIELDS = ['name', 'role', 'status'] as const;

function bodyFields(input: unknown, allowed: readonly string[]) {
  const fields: Record<string, string> = Object.create(null);
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { body: {}, fields: { body: '입력값을 확인해 주세요.' } };
  const body = input as Record<string, unknown>;
  Object.keys(body).forEach((key) => {
    if (!allowed.includes(key)) fields[key] = '변경할 수 없는 항목입니다.';
  });
  return { body, fields };
}
function validName(
  body: Record<string, unknown>,
  fields: Record<string, string>
) {
  if (typeof body.name !== 'string' || !body.name.trim()) {
    fields.name = '이름을 입력해 주세요.';
    return '';
  }
  if (body.name.length > 20) {
    fields.name = '이름을 20자 이하로 입력해 주세요.';
    return '';
  }
  return body.name.trim();
}
export function validateAdminCreate(input: unknown): {
  value?: AdminCreateInput;
  fields: Record<string, string>;
} {
  const { body, fields } = bodyFields(input, ['email', 'name', 'role']);
  const name = validName(body, fields);
  const email =
    typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!isValidEmail(email) || email.length > 254)
    fields.email = '이메일 형식을 확인해 주세요.';
  if (!ADMIN_ROLES.includes(body.role as Role))
    fields.role = '역할을 선택해 주세요.';
  return Object.keys(fields).length
    ? { fields }
    : { fields, value: { email, name, role: body.role as Role } };
}
export function validateAdminUpdate(input: unknown): {
  value?: AdminUpdateInput;
  fields: Record<string, string>;
} {
  const { body, fields } = bodyFields(input, ADMIN_UPDATE_FIELDS);
  const name = validName(body, fields);
  if (!ADMIN_ROLES.includes(body.role as Role))
    fields.role = '역할을 선택해 주세요.';
  if (!ADMIN_STATUSES.includes(body.status as AdminStatus))
    fields.status = '상태를 선택해 주세요.';
  return Object.keys(fields).length
    ? { fields }
    : {
        fields,
        value: {
          name,
          role: body.role as Role,
          status: body.status as AdminStatus,
        },
      };
}
export interface AdminFilters {
  email: string;
  name: string;
  role: string;
  status: string;
  page: string;
  limit: string;
}
export const DEFAULT_ADMIN_FILTERS: AdminFilters = {
  email: '',
  name: '',
  role: '',
  status: '',
  page: '1',
  limit: '20',
};
export function parseAdminQuery(query: URLSearchParams): {
  values: AdminFilters;
  fields: Record<string, string>;
} {
  const values = { ...DEFAULT_ADMIN_FILTERS };
  const fields: Record<string, string> = Object.create(null);
  query.forEach((value, key) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) {
      fields[key] = '지원하지 않는 검색 조건입니다.';
      return;
    }
    values[key as keyof AdminFilters] = value;
    if (query.getAll(key).length !== 1)
      fields[key] = '검색 조건을 중복해서 지정할 수 없습니다.';
    else if (!value.trim()) fields[key] = '빈 검색 조건은 제외해 주세요.';
    if (
      Array.from(value).some(
        (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127
      )
    )
      fields[key] = '검색 조건을 확인해 주세요.';
  });
  values.email = values.email.trim();
  values.name = values.name.trim();
  if (values.name && values.name.length < 2)
    fields.name = '두 글자 이상 입력해 주세요.';
  if (values.email.length > 254) fields.email = '254자 이하로 입력해 주세요.';
  if (values.name.length > 20) fields.name = '20자 이하로 입력해 주세요.';
  if (values.role && !ADMIN_ROLES.includes(values.role as Role))
    fields.role = '역할을 선택해 주세요.';
  if (values.status && !ADMIN_STATUSES.includes(values.status as AdminStatus))
    fields.status = '상태를 선택해 주세요.';
  if (
    !/^\d+$/.test(values.page) ||
    !Number.isSafeInteger(Number(values.page)) ||
    Number(values.page) < 1
  )
    fields.page = '1 이상의 정수를 입력해 주세요.';
  if (!['20', '50', '100'].includes(values.limit))
    fields.limit = '페이지당 20, 50, 100개를 선택해 주세요.';
  return { values, fields };
}
export function serializeAdminQuery(values: AdminFilters): string {
  const query = new URLSearchParams();
  (Object.keys(DEFAULT_ADMIN_FILTERS) as (keyof AdminFilters)[]).forEach(
    (key) => {
      const value =
        key === 'email' || key === 'name' ? values[key].trim() : values[key];
      if (value && value !== DEFAULT_ADMIN_FILTERS[key]) query.set(key, value);
    }
  );
  return query.toString();
}
