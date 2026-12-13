import type { ItemInput } from '../api/contracts';
import {
  DEFAULT_ITEM_FILTERS,
  parseItemQuery,
  serializeItemQuery,
  validateItem,
} from './items';

const valid: ItemInput = {
  name: '항목',
  categoryId: 1,
  status: 'pending',
  ownerName: '',
  ownerEmail: '',
  ownerPhone: '',
  amount: 0,
  limit: 1,
  startDate: null,
  memo: '',
};

test('normalizes editable fields and accepts integer and date boundaries', () => {
  expect(validateItem(valid)).toEqual({ value: valid, fields: {} });
  const result = validateItem({
    ...valid,
    name: '  이름  ',
    memo: ' 메모 ',
    ownerEmail: ' owner@example.com ',
    ownerPhone: '010-0000-0000',
    startDate: '2024-02-29',
    amount: Number.MAX_SAFE_INTEGER,
  });
  expect(result.fields).toEqual({});
  expect(result.value).toMatchObject({
    name: '이름',
    memo: '메모',
    ownerEmail: 'owner@example.com',
    startDate: '2024-02-29',
  });
});

test.each([
  ['name', ' '],
  ['name', 'x'.repeat(101)],
  ['categoryId', 0],
  ['categoryId', '1'],
  ['categoryId', 1.5],
  ['status', 'unknown'],
  ['ownerEmail', 'foo'],
  ['ownerEmail', 'x\n@example.com'],
  ['ownerPhone', '010 0000'],
  ['ownerPhone', '010가'],
  ['amount', -1],
  ['amount', 1.5],
  ['amount', Number.MAX_SAFE_INTEGER + 1],
  ['limit', 0],
  ['limit', NaN],
  ['memo', 'x'.repeat(201)],
  ['startDate', '2025-02-29'],
  ['startDate', '2026-04-31'],
  ['startDate', '2026-2-03'],
  ['startDate', ''],
  ['code', 'ITEM-X'],
  ['id', 5],
  ['usage', 5],
  ['extra', true],
])('rejects invalid or server-managed %s=%s', (field, value) => {
  const result = validateItem({ ...valid, [field]: value });
  expect(result.value).toBeUndefined();
  expect(result.fields[field]).toBeTruthy();
});

test.each([[null], [[]], [1], ['x'], [{}]])(
  'rejects missing form values %o',
  (value) => {
    expect(validateItem(value).value).toBeUndefined();
    expect(Object.keys(validateItem(value).fields).length).toBeGreaterThan(0);
  }
);

test('valid query round trips all filters and defaults without blank parameters', () => {
  const values = {
    q: '예시',
    status: 'active,paused',
    categoryId: '2',
    createdFrom: '2024-02-29',
    createdTo: '2026-03-01',
    amountMin: '0',
    amountMax: '999',
    page: '2',
    limit: '50',
    sort: 'name:asc',
  };
  const serialized = serializeItemQuery(values);
  expect(serialized).not.toMatch(/^\?/);
  expect(parseItemQuery(new URLSearchParams(serialized))).toEqual({
    values,
    fields: {},
  });
  expect(serializeItemQuery(DEFAULT_ITEM_FILTERS)).toBe('');
  expect(parseItemQuery(new URLSearchParams())).toEqual({
    values: DEFAULT_ITEM_FILTERS,
    fields: {},
  });
});

test.each([
  ['q=x', 'q'],
  ['q=+', 'q'],
  ['q=', 'q'],
  ['page=', 'page'],
  ['page=0', 'page'],
  ['page=1.5', 'page'],
  ['page=1e2', 'page'],
  ['page=9007199254740992', 'page'],
  ['limit=30', 'limit'],
  ['sort=id:asc', 'sort'],
  ['sort=name', 'sort'],
  ['amountMin=-1', 'amountMin'],
  ['amountMax=x', 'amountMax'],
  ['amountMin=10&amountMax=9', 'amountMax'],
  ['createdFrom=2025-02-29', 'createdFrom'],
  ['createdFrom=2026-01-02&createdTo=2026-01-01', 'createdTo'],
  ['categoryId=0', 'categoryId'],
  ['status=active,,closed', 'status'],
  ['status=active,active', 'status'],
  ['status=ACTIVE', 'status'],
  ['q=one&q=two', 'q'],
  ['page=1&page=2', 'page'],
  ['unknown=x', 'unknown'],
  ['__proto__=bad', '__proto__'],
])('validates direct URL query %s', (query, field) => {
  expect(parseItemQuery(new URLSearchParams(query)).fields[field]).toBeTruthy();
});

test('prototype-like unknown body keys cannot disappear from validation errors', () => {
  const input = JSON.parse(
    JSON.stringify(valid).slice(0, -1) + ',"__proto__":"bad"}'
  );
  expect(Object.keys(validateItem(input).fields)).toContain('__proto__');
});

test('prototype-named unknown fields are rejected at both pure input boundaries', () => {
  expect(
    parseItemQuery(new URLSearchParams('__proto__=x')).fields.__proto__
  ).toBeTruthy();
  const validated = validateItem(JSON.parse('{"__proto__":"x"}'));
  expect(
    Object.prototype.hasOwnProperty.call(validated.fields, '__proto__')
  ).toBe(true);
  expect(validated.value).toBeUndefined();
});

test('a missing category uses the selection hint on the shared form/API boundary', () => {
  expect(validateItem({ ...valid, categoryId: NaN }).fields.categoryId).toBe(
    '분류를 선택해 주세요.'
  );
});
