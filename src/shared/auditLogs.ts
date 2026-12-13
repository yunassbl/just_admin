import type { HttpMethod } from '../api/contracts';
import { isDateOnly } from './items';

export const AUDIT_METHODS: readonly HttpMethod[] = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
];
export const AUDIT_MUTATION_METHODS = AUDIT_METHODS.filter(
  (method) => method !== 'GET'
);
export const AUDIT_LIMITS = ['20', '50', '100'] as const;

export function isAuditErrorCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value);
}

export interface AuditFilters {
  from: string;
  to: string;
  actor: string;
  method: string;
  page: string;
  limit: string;
}
export function localDay(now: number): string {
  const date = new Date(now);
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(
    date.getMonth() + 1
  ).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function calendarDay(value: string): number {
  return new Date(`${value}T00:00:00.000Z`).getTime() / 86400000;
}
/** Exclusive next midnight uses calendar arithmetic across DST boundaries. */
export function localDateRange(
  from: string,
  to: string
): { start: number; end: number } {
  const midnight = (value: string) => {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(0, 0, 0, 0);
    return date;
  };
  const end = midnight(to);
  end.setDate(end.getDate() + 1);
  return { start: midnight(from).getTime(), end: end.getTime() };
}
export function createDefaultAuditFilters(
  now: number = Date.now()
): AuditFilters {
  return {
    from: localDay(now),
    to: localDay(now),
    actor: '',
    method: '',
    page: '1',
    limit: '20',
  };
}
export function parseAuditQuery(
  query: URLSearchParams,
  now: number = Date.now()
): {
  values: AuditFilters;
  fields: Record<string, string>;
} {
  const values = createDefaultAuditFilters(now);
  const fields: Record<string, string> = Object.create(null);
  query.forEach((value, key) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) {
      fields[key] = '지원하지 않는 검색 조건입니다.';
      return;
    }
    values[key as keyof AuditFilters] = value;
    if (query.getAll(key).length !== 1)
      fields[key] = '검색 조건을 중복해서 지정할 수 없습니다.';
    else if (
      !value.trim() ||
      Array.from(value).some(
        (character) =>
          character.charCodeAt(0) < 32 ||
          (character.charCodeAt(0) >= 127 && character.charCodeAt(0) <= 159)
      )
    )
      fields[key] = '검색 조건을 확인해 주세요.';
  });
  values.actor = values.actor.trim();
  (['from', 'to'] as const).forEach((key) => {
    if (!isDateOnly(values[key])) fields[key] = '유효한 날짜를 입력해 주세요.';
  });
  if (!fields.from && !fields.to) {
    const days = calendarDay(values.to) - calendarDay(values.from);
    if (days < 0) fields.to = '종료일은 시작일 이후여야 합니다.';
    else if (days > 30) fields.to = '최대 31일까지 조회할 수 있습니다.';
  }
  if (values.method && !AUDIT_METHODS.includes(values.method as HttpMethod))
    fields.method = '유효한 메서드를 선택해 주세요.';
  if (
    !/^\d+$/.test(values.page) ||
    !Number.isSafeInteger(Number(values.page)) ||
    Number(values.page) < 1
  )
    fields.page = '1 이상의 정수를 입력해 주세요.';
  if (!AUDIT_LIMITS.includes(values.limit as (typeof AUDIT_LIMITS)[number]))
    fields.limit = '페이지당 20, 50, 100개를 선택해 주세요.';
  return { values, fields };
}
export function serializeAuditQuery(values: AuditFilters): string {
  const query = new URLSearchParams();
  (['from', 'to', 'actor', 'method', 'page', 'limit'] as const).forEach(
    (key) => {
      const value = key === 'actor' ? values[key].trim() : values[key];
      if (
        key === 'from' ||
        key === 'to' ||
        (value &&
          !(key === 'page' && value === '1') &&
          !(key === 'limit' && value === '20'))
      )
        query.set(key, value);
    }
  );
  return query.toString();
}

/** The caller supplies an allowlist; dropping oversized fields keeps valid JSON. */
export function serializeAuditParams(
  summary: Record<string, unknown>
): string | null {
  if (!Object.keys(summary).length) return null;
  const bytes = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value)).length;
  if (bytes(summary) <= 2048) return JSON.stringify(summary);
  const bounded: Record<string, unknown> = { truncated: true };
  Object.entries(summary).forEach(([key, value]) => {
    bounded[key] = value;
    if (bytes(bounded) > 2048) delete bounded[key];
  });
  return JSON.stringify(bounded);
}
