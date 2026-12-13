import { createSeed } from '../demo/seed';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import { maskName, maskPhone } from './itemPresentation';
import { DEFAULT_ITEM_FILTERS } from './items';
import {
  encodeCsv,
  exportFileName,
  ITEM_EXPORT_HEADERS,
  itemExportRows,
  validateExportInput,
} from './exports';

beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'TextEncoder', {
    value: TextEncoder,
    configurable: true,
  });
});
test('normalizes filters while ignoring pagination entirely and retaining the sort', () => {
  const result = validateExportInput({
    resource: 'items',
    reason: ' 확인 ',
    filters: {
      q: '',
      page: { invalid: true },
      limit: -5,
      sort: 'amount:asc',
      status: 'active,paused',
      amountMin: '0',
    },
  });
  expect(result).toEqual({
    fields: {},
    value: {
      resource: 'items',
      reason: '확인',
      filters: {
        ...DEFAULT_ITEM_FILTERS,
        sort: 'amount:asc',
        status: 'active,paused',
        amountMin: '0',
      },
    },
  });
});
test.each([
  undefined,
  [],
  { resource: 'other', reason: 'reason', filters: {} },
  { resource: 'items', reason: ' ', filters: {} },
  { resource: 'items', reason: '가'.repeat(31), filters: {} },
  { resource: 'items', reason: 'reason', filters: [] },
  { resource: 'items', reason: 'reason', filters: { ids: [1] } },
  { resource: 'items', reason: 'reason', filters: { categoryId: 1 } },
  { resource: 'items', reason: 'reason', filters: { q: 'a' } },
  { resource: 'items', reason: 'reason', filters: { status: 'active,active' } },
  {
    resource: 'items',
    reason: 'reason',
    filters: { amountMin: '5', amountMax: '4' },
  },
  { resource: 'items', reason: 'reason', filters: { sort: 'id:asc' } },
  {
    resource: 'items',
    reason: 'reason',
    filters: { createdFrom: '2026-02-29' },
  },
  { resource: 'items', reason: 'reason', filters: {}, ids: [1] },
])('rejects invalid export input %#', (input) => {
  const result = validateExportInput(input);
  expect(result.value).toBeUndefined();
  expect(Object.keys(result.fields).length).toBeGreaterThan(0);
});
test('projects only main-table data with identical name and phone masks and numeric columns', async () => {
  const seed = await createSeed(Date.parse('2026-11-16T03:00:00.000Z'));
  const item = {
    ...seed.items[0],
    name: '"a,b"\n다음 줄',
    ownerName: '개인정보',
    ownerPhone: '010-1234-5678',
    ownerEmail: 'private@example.com',
    memo: 'private memo',
  };
  const category = {
    ...seed.categories[0],
    id: item.categoryId,
    isActive: false,
  };
  const [row] = itemExportRows([item], [category]);
  expect(ITEM_EXPORT_HEADERS).toHaveLength(10);
  expect(row).toHaveLength(10);
  expect(row[4]).toBe(maskName(item.ownerName));
  expect(row[5]).toBe(maskPhone(item.ownerPhone));
  expect(row.slice(6, 9)).toEqual([item.amount, item.usage, item.limit]);
  expect(row[2]).toContain(category.name);
  expect(row[9]).toBe(new Date(item.createdAt).toLocaleString('ko-KR'));
  expect(JSON.stringify(row)).not.toMatch(
    /private@example|private memo|010-1234-5678|개인정보/
  );
});
test('encodes BOM, CRLF, RFC 4180 quotes and string formula mitigation without altering numeric cells', () => {
  const values = [
    '=1+1',
    '-2',
    '+3',
    '@name',
    '\ttext',
    '\rtext',
    'a,b',
    '"quoted"',
    'line1\nline2',
    '한글',
    -2,
    100,
  ];
  expect(encodeCsv([values])).toBe(
    '\uFEFF\'=1+1,\'-2,\'+3,\'@name,\'\ttext,"\'\rtext","a,b","""quoted""","line1\nline2",한글,-2,100\r\n'
  );
  expect(Buffer.from(encodeCsv([['한글']]), 'utf8').subarray(0, 3)).toEqual(
    Buffer.from([239, 187, 191])
  );
  expect(encodeCsv([ITEM_EXPORT_HEADERS])).toMatch(/\r\n$/);
  expect(() => encodeCsv([[Infinity]])).toThrow(TypeError);
});
test('names downloads using the creation clock in local calendar time', () => {
  const now = new Date(2026, 10, 16, 3, 4).getTime();
  expect(exportFileName(now)).toBe('just-admin_items_20261116-0304.csv');
});
