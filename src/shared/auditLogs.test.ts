import { TextEncoder } from 'util';
import {
  AUDIT_LIMITS,
  AUDIT_METHODS,
  calendarDay,
  createDefaultAuditFilters,
  localDateRange,
  parseAuditQuery,
  serializeAuditParams,
  serializeAuditQuery,
} from './auditLogs';

beforeAll(() => {
  Object.defineProperty(globalThis, 'TextEncoder', {
    value: TextEncoder,
    configurable: true,
  });
});
const NOW = new Date(2026, 10, 16, 0, 1).getTime();
test('resolves local today per invocation and serializes explicit dates for URL and API agreement', () => {
  const defaults = createDefaultAuditFilters(NOW);
  expect(defaults).toEqual({
    from: '2026-11-16',
    to: '2026-11-16',
    actor: '',
    method: '',
    page: '1',
    limit: '20',
  });
  expect(
    createDefaultAuditFilters(new Date(2026, 10, 17, 0, 1).getTime()).from
  ).toBe('2026-11-17');
  expect(parseAuditQuery(new URLSearchParams(), NOW)).toEqual({
    fields: {},
    values: defaults,
  });
  expect(serializeAuditQuery(defaults)).toBe('from=2026-11-16&to=2026-11-16');
  const values = {
    ...defaults,
    actor: ' Admin@Example.com ',
    method: 'PATCH',
    page: '2',
    limit: '50',
  };
  expect(
    parseAuditQuery(new URLSearchParams(serializeAuditQuery(values)), NOW)
  ).toEqual({ fields: {}, values: { ...values, actor: 'Admin@Example.com' } });
  expect(AUDIT_METHODS).toEqual(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
  expect(AUDIT_LIMITS).toEqual(['20', '50', '100']);
});
test('accepts exactly 31 inclusive calendar days across leap years and DST', () => {
  for (const [from, to] of [
    ['2026-03-01', '2026-03-31'],
    ['2026-10-15', '2026-11-14'],
    ['2024-02-01', '2024-03-02'],
  ]) {
    expect(calendarDay(to) - calendarDay(from)).toBe(30);
    expect(
      parseAuditQuery(new URLSearchParams({ from, to }), NOW).fields
    ).toEqual({});
  }
  const spring = localDateRange('2026-03-08', '2026-03-08');
  const fall = localDateRange('2026-11-01', '2026-11-01');
  expect(new Date(spring.start).getHours()).toBe(0);
  expect(new Date(spring.end).getDate()).toBe(9);
  expect(new Date(fall.end).getHours()).toBe(0);
  expect(new Date(fall.end).getDate()).toBe(2);
  if (process.env.TZ === 'America/New_York') {
    expect(spring.end - spring.start).toBe(23 * 3600000);
    expect(fall.end - fall.start).toBe(25 * 3600000);
  }
});
test.each([
  ['from=', 'from'],
  ['to=', 'to'],
  ['actor=++', 'actor'],
  ['actor=a%0Ab', 'actor'],
  ['from=2026-02-29', 'from'],
  ['from=2026-11-16&to=2026-11-15', 'to'],
  ['from=2026-03-01&to=2026-04-01', 'to'],
  ['method=post', 'method'],
  ['method=GET,POST', 'method'],
  ['method=', 'method'],
  ['page=0', 'page'],
  ['page=1.5', 'page'],
  ['page=9007199254740992', 'page'],
  ['limit=30', 'limit'],
  ['actor=a&actor=b', 'actor'],
  ['from=2026-11-16&from=2026-11-16', 'from'],
  ['unknown=value', 'unknown'],
  ['__proto__=value', '__proto__'],
  ['%00=value', '\u0000'],
] as const)('rejects invalid audit query %s', (query, field) => {
  expect(
    parseAuditQuery(new URLSearchParams(query), NOW).fields[field]
  ).toBeDefined();
});
test('bounds params by UTF-8 bytes with valid JSON and an explicit truncation marker', () => {
  expect(serializeAuditParams({})).toBeNull();
  const exact = { reason: '가'.repeat(300), id: 1 };
  expect(JSON.parse(serializeAuditParams(exact)!)).toEqual(exact);
  const bounded = serializeAuditParams({
    reason: '가'.repeat(1000),
    id: 1,
    changedFields: ['role'],
    role: 'admin',
  })!;
  expect(new TextEncoder().encode(bounded).length).toBeLessThanOrEqual(2048);
  expect(JSON.parse(bounded)).toEqual({
    truncated: true,
    id: 1,
    changedFields: ['role'],
    role: 'admin',
  });
});
