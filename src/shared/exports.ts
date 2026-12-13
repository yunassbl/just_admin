import type { Category, Item } from '../api/contracts';
import { labels } from '../config/labels';
import { DEFAULT_ITEM_FILTERS, ItemFilters, parseItemQuery } from './items';
import { maskName, maskPhone } from './itemPresentation';

export type ExportCell = string | number;
export const MAX_EXPORT_ROWS = 10_000;
export const EXPORT_DELAY_MS = 2_000;
export const MAX_EXPORT_JOBS_PER_OWNER = 20;
export const EXPORT_JOB_TTL_MS = 24 * 60 * 60 * 1000;
/** Protect pending readiness and terminal completion before slot eviction. */
export const EXPORT_JOB_HANDOFF_GRACE_MS = 60_000;
export const ITEM_EXPORT_HEADERS = [
  labels.code,
  labels.itemName,
  labels.item.category,
  labels.state,
  labels.item.ownerName,
  labels.item.ownerPhone,
  labels.item.amount,
  labels.item.usage,
  labels.item.limit,
  labels.item.createdAt,
];
export function validateExportInput(input: unknown): {
  value?: { resource: 'items'; filters: ItemFilters; reason: string };
  fields: Record<string, string>;
} {
  const fields: Record<string, string> = Object.create(null);
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { fields: { body: '입력값을 확인해 주세요.' } };
  const body = input as Record<string, unknown>;
  Object.keys(body).forEach((key) => {
    if (!['resource', 'filters', 'reason'].includes(key))
      fields[key] = '변경할 수 없는 항목입니다.';
  });
  if (body.resource !== 'items')
    fields.resource = '메뉴명1만 내보낼 수 있습니다.';
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason) fields.reason = '내보내기 사유를 입력해 주세요.';
  else if ((body.reason as string).length > 30)
    fields.reason = '사유는 30자 이하로 입력해 주세요.';
  const query = new URLSearchParams();
  if (
    !body.filters ||
    typeof body.filters !== 'object' ||
    Array.isArray(body.filters)
  )
    fields.filters = '검색 조건을 확인해 주세요.';
  else
    Object.entries(body.filters).forEach(([key, value]) => {
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_ITEM_FILTERS, key))
        fields[`filters.${key}`] = '지원하지 않는 검색 조건입니다.';
      else if (key === 'page' || key === 'limit') return;
      else if (typeof value !== 'string')
        fields[`filters.${key}`] = '검색 조건을 확인해 주세요.';
      else if (value) query.set(key, value);
    });
  const parsed = parseItemQuery(query);
  Object.entries(parsed.fields).forEach(([key, value]) => {
    fields[`filters.${key}`] = value;
  });
  if (Object.keys(fields).length) return { fields };
  return {
    fields,
    value: { resource: 'items', filters: parsed.values, reason },
  };
}
/** The main table's ten data columns; usage and limit remain numeric. */
export function itemExportRows(
  items: readonly Item[],
  categories: readonly Category[]
): ExportCell[][] {
  return items.map((item) => {
    const category = categories.find((entry) => entry.id === item.categoryId);
    return [
      item.code,
      item.name,
      category
        ? category.name +
          (!category.isActive ? ` (${labels.item.categoryInactive})` : '')
        : '-',
      labels.status[item.status],
      maskName(item.ownerName),
      maskPhone(item.ownerPhone),
      item.amount,
      item.usage,
      item.limit,
      new Date(item.createdAt).toLocaleString('ko-KR'),
    ];
  });
}
/** String formula prefixes are mitigated before RFC 4180 quoting. */
export function encodeCsv(rows: readonly (readonly ExportCell[])[]): string {
  const cell = (value: ExportCell) => {
    if (typeof value === 'number') {
      if (!Number.isFinite(value))
        throw new TypeError('유효한 숫자가 필요합니다.');
      return String(value);
    }
    const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return (
    '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
  );
}
export function exportFileName(createdAt: number): string {
  const date = new Date(createdAt);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `just-admin_items_${date.getFullYear()}${pad(
    date.getMonth() + 1
  )}${pad(date.getDate())}-${pad(date.getHours())}${pad(
    date.getMinutes()
  )}.csv`;
}
