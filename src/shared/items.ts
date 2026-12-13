import type { ItemInput, ItemStatus } from '../api/contracts';
import { isValidEmail, isValidPhone } from './validation';

export const ITEM_CATEGORY_REQUIRED = '분류를 선택해 주세요.';

export const ITEM_STATUSES: readonly ItemStatus[] = [
  'active',
  'pending',
  'paused',
  'closed',
];
export const ITEM_FIELDS: readonly (keyof ItemInput)[] = [
  'name',
  'categoryId',
  'status',
  'ownerName',
  'ownerEmail',
  'ownerPhone',
  'amount',
  'limit',
  'startDate',
  'memo',
];

export function isDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

export function validateItem(input: unknown): {
  value?: ItemInput;
  fields: Record<string, string>;
} {
  const fields: Record<string, string> = Object.create(null);
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { fields: { body: '입력값을 확인해 주세요.' } };
  }
  const body = input as Record<string, unknown>;
  Object.keys(body).forEach((key) => {
    if (!ITEM_FIELDS.includes(key as keyof ItemInput))
      fields[key] = '변경할 수 없는 항목입니다.';
  });
  const text = (key: keyof ItemInput, max: number, required = false) => {
    const raw = body[key];
    if (
      typeof raw !== 'string' ||
      raw.length > max ||
      (required && !raw.trim())
    ) {
      fields[key] = required
        ? `필수값이며 ${max}자 이하로 입력해 주세요.`
        : `${max}자 이하로 입력해 주세요.`;
      return '';
    }
    return raw.trim();
  };
  const name = text('name', 100, true);
  const ownerName = text('ownerName', 100);
  const ownerEmail = text('ownerEmail', 254);
  const ownerPhone = text('ownerPhone', 30);
  const memo = text('memo', 200);
  if (ownerEmail && !isValidEmail(ownerEmail))
    fields.ownerEmail = '이메일 형식을 확인해 주세요.';
  if (ownerPhone && !isValidPhone(ownerPhone))
    fields.ownerPhone = '숫자와 하이픈으로 연락처를 입력해 주세요.';
  if (
    typeof body.categoryId !== 'number' ||
    !Number.isSafeInteger(body.categoryId) ||
    body.categoryId < 1
  )
    fields.categoryId = ITEM_CATEGORY_REQUIRED;
  (['amount', 'limit'] as const).forEach((key) => {
    const minimum = key === 'amount' ? 0 : 1;
    if (
      typeof body[key] !== 'number' ||
      !Number.isSafeInteger(body[key]) ||
      (body[key] as number) < minimum
    ) {
      fields[key] = `${minimum} 이상의 정수를 입력해 주세요.`;
    }
  });
  if (!ITEM_STATUSES.includes(body.status as ItemStatus))
    fields.status = '상태를 선택해 주세요.';
  if (
    body.startDate !== null &&
    (typeof body.startDate !== 'string' || !isDateOnly(body.startDate))
  ) {
    fields.startDate = '유효한 날짜를 입력해 주세요.';
  }
  if (Object.keys(fields).length) return { fields };
  return {
    fields,
    value: {
      name,
      categoryId: body.categoryId as number,
      status: body.status as ItemStatus,
      ownerName,
      ownerEmail,
      ownerPhone,
      amount: body.amount as number,
      limit: body.limit as number,
      startDate: body.startDate as string | null,
      memo,
    },
  };
}

export interface ItemFilters {
  q: string;
  status: string;
  categoryId: string;
  createdFrom: string;
  createdTo: string;
  amountMin: string;
  amountMax: string;
  page: string;
  limit: string;
  sort: string;
}

export const DEFAULT_ITEM_FILTERS: ItemFilters = {
  q: '',
  status: '',
  categoryId: '',
  createdFrom: '',
  createdTo: '',
  amountMin: '',
  amountMax: '',
  page: '1',
  limit: '20',
  sort: 'createdAt:desc',
};

/** The same validation runs for URL navigation and the demo HTTP boundary. */
export function parseItemQuery(query: URLSearchParams): {
  values: ItemFilters;
  fields: Record<string, string>;
} {
  const values = { ...DEFAULT_ITEM_FILTERS };
  const fields: Record<string, string> = Object.create(null);
  query.forEach((value, key) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) {
      fields[key] = '지원하지 않는 검색 조건입니다.';
      return;
    }
    values[key as keyof ItemFilters] = value;
    if (query.getAll(key).length !== 1)
      fields[key] = '검색 조건을 중복해서 지정할 수 없습니다.';
    else if (!value) fields[key] = '빈 검색 조건은 제외해 주세요.';
  });
  values.q = values.q.trim();
  if (values.q && values.q.length < 2) fields.q = '두 글자 이상 입력해 주세요.';
  if (query.has('q') && !values.q) fields.q = '두 글자 이상 입력해 주세요.';
  if (values.status) {
    const statuses = values.status.split(',');
    if (
      statuses.some(
        (status) => !ITEM_STATUSES.includes(status as ItemStatus)
      ) ||
      new Set(statuses).size !== statuses.length
    ) {
      fields.status = '유효한 상태를 중복 없이 선택해 주세요.';
    }
  }
  (['categoryId', 'page', 'amountMin', 'amountMax'] as const).forEach((key) => {
    const value = values[key];
    if (!value) return;
    const minimum = key.startsWith('amount') ? 0 : 1;
    if (
      !/^\d+$/.test(value) ||
      !Number.isSafeInteger(Number(value)) ||
      Number(value) < minimum
    )
      fields[key] = `${minimum} 이상의 정수를 입력해 주세요.`;
  });
  if (!['20', '50', '100'].includes(values.limit))
    fields.limit = '페이지당 20, 50, 100개를 선택해 주세요.';
  if (!/^(name|amount|createdAt):(asc|desc)$/.test(values.sort))
    fields.sort = '정렬 조건을 확인해 주세요.';
  (['createdFrom', 'createdTo'] as const).forEach((key) => {
    if (values[key] && !isDateOnly(values[key]))
      fields[key] = '유효한 날짜를 입력해 주세요.';
  });
  if (
    values.createdFrom &&
    values.createdTo &&
    values.createdFrom > values.createdTo &&
    !fields.createdFrom &&
    !fields.createdTo
  )
    fields.createdTo = '종료일은 시작일 이후여야 합니다.';
  if (
    values.amountMin &&
    values.amountMax &&
    !fields.amountMin &&
    !fields.amountMax &&
    Number(values.amountMin) > Number(values.amountMax)
  )
    fields.amountMax = '최대 금액은 최소 금액 이상이어야 합니다.';
  return { values, fields };
}

export function serializeItemQuery(values: ItemFilters): string {
  const query = new URLSearchParams();
  (Object.keys(DEFAULT_ITEM_FILTERS) as (keyof ItemFilters)[]).forEach(
    (key) => {
      const value = key === 'q' ? values[key].trim() : values[key];
      if (value && value !== DEFAULT_ITEM_FILTERS[key]) query.set(key, value);
    }
  );
  return query.toString();
}
