import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import type {
  AuthTokens,
  AuditLog,
  DataResponse,
  ListResponse,
} from '../api/contracts';
import { localDateRange } from '../shared/auditLogs';
import { createDemoApi, DemoResponse } from './api';
import { createDemoDatabase } from './db';
import { DEMO_PASSWORD } from './seed';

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
const NOW = new Date(2026, 10, 16, 12).getTime();
function data<T>(response: DemoResponse): T {
  return (response.body as DataResponse<T>).data;
}
async function fixture() {
  let raw: string | null = null;
  let sequence = 0;
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      raw = value;
    },
  };
  const db = await createDemoDatabase({ storage, now: () => NOW });
  const api = createDemoApi(db, {
    now: () => NOW,
    token: () => `audit-token-${++sequence}`,
  });
  const login = async (role = 'super') =>
    data<AuthTokens>(
      await api.handle({
        method: 'POST',
        path: '/auth/login',
        body: { email: `${role}@example.com`, password: DEMO_PASSWORD },
      })
    );
  const tokens = await login();
  const send = (
    method: string,
    path: string,
    body?: unknown,
    access = tokens.accessToken
  ) => api.handle({ method, path, body, auth: `Bearer ${access}` });
  return { db, api, login, tokens, send, storage };
}

test('persists failed request codes alongside older entries without storing error details', async () => {
  const page = await fixture();
  page.db.transaction((draft) => {
    draft.auditLogs.forEach((entry) => delete entry.errorCode);
  });
  const before = page.db.read().auditLogs;
  expect(before.every((entry) => entry.errorCode === undefined)).toBe(true);

  const response = await page.send('POST', '/auth/login', {
    email: 'unknown@example.com',
    password: 'private-password',
  });
  expect(response.status).toBe(401);

  const reopened = await createDemoDatabase({
    storage: page.storage,
    now: () => NOW + 1000,
  });
  const logs = reopened.read().auditLogs;
  expect(logs.slice(0, -1)).toEqual(before);
  const failed = logs[logs.length - 1];
  expect(failed).toMatchObject({
    statusCode: 401,
    errorCode: 'INVALID_CREDENTIALS',
    params: '{"email":"unknown@example.com"}',
  });
  expect(JSON.stringify(failed)).not.toMatch(/private-password|올바르지/);
  const detail = await page.send('GET', `/audit-logs/${failed.id}`);
  expect(data<AuditLog>(detail).errorCode).toBe('INVALID_CREDENTIALS');
  expect(reopened.read().auditLogs).toEqual(logs);
});

test('shares strict audit query parsing, filters local inclusive days, paginates and never records reads', async () => {
  const page = await fixture();
  const range = localDateRange('2026-11-16', '2026-11-16');
  page.db.transaction((draft) => {
    const base = draft.auditLogs[0];
    draft.auditLogs = [
      {
        ...base,
        id: 1,
        actorName: '찾을 관리자',
        actorEmail: 'match@example.com',
        method: 'PATCH',
        createdAt: new Date(range.start).toISOString(),
      },
      {
        ...base,
        id: 2,
        actorName: '찾을 관리자',
        actorEmail: 'match@example.com',
        method: 'PATCH',
        createdAt: new Date(range.end - 1).toISOString(),
      },
      {
        ...base,
        id: 3,
        actorName: '다른 관리자',
        actorEmail: 'other@example.com',
        method: 'POST',
        createdAt: new Date(range.start - 1).toISOString(),
      },
      {
        ...base,
        id: 4,
        actorName: '찾을 관리자',
        actorEmail: 'match@example.com',
        method: 'PATCH',
        createdAt: new Date(range.end).toISOString(),
      },
    ];
  });
  const logs = page.db.read().auditLogs;
  const listed = await page.api.handle({
    method: 'GET',
    path: '/audit-logs',
    query: {
      from: '2026-11-16',
      to: '2026-11-16',
      actor: 'MATCH@EXAMPLE',
      method: 'PATCH',
      limit: '50',
    },
    auth: `Bearer ${page.tokens.accessToken}`,
  });
  expect(listed.status).toBe(200);
  expect(
    (listed.body as ListResponse<AuditLog>).data.map((row) => row.id)
  ).toEqual([2, 1]);
  expect((listed.body as ListResponse<AuditLog>).pagination).toMatchObject({
    total: 2,
    limit: 50,
    page: 1,
  });
  expect(data<AuditLog>(await page.send('GET', '/audit-logs/1')).id).toBe(1);
  const defaultToday = await page.send('GET', '/audit-logs');
  expect(
    (defaultToday.body as ListResponse<AuditLog>).data.map((row) => row.id)
  ).toEqual([2, 1]);
  for (const query of [
    'from=',
    'actor=',
    'actor=a&actor=b',
    'method=bad',
    'limit=30',
    'from=2026-03-01&to=2026-04-01',
    'from=2026-02-29',
    'unknown=1',
  ])
    expect(
      (
        await page.api.handle({
          method: 'GET',
          path: '/audit-logs',
          query: new URLSearchParams(query),
          auth: `Bearer ${page.tokens.accessToken}`,
        })
      ).status
    ).toBe(422);
  expect(page.db.read().auditLogs).toEqual(logs);
});

test.each(['super', 'admin', 'manager'] as const)(
  '%s follows auditLogs.view for list and detail without changing the audit log',
  async (role) => {
    const page = await fixture();
    const user = await page.login(role);
    const before = page.db.read().auditLogs;
    for (const path of ['/audit-logs', '/audit-logs/1'])
      expect(
        (await page.send('GET', path, undefined, user.accessToken)).status
      ).toBe(role === 'manager' ? 403 : 200);
    expect(page.db.read().auditLogs).toEqual(before);
  }
);

test('records only actual PATCH fields and safe values while excluding private values and unchanged enums', async () => {
  const page = await fixture();
  const admin = page.db.read().admins[1];
  expect(
    (
      await page.send('PATCH', '/admins/2', {
        name: '숨긴 새 이름',
        role: admin.role,
        status: admin.status,
      })
    ).status
  ).toBe(200);
  expect(JSON.parse(page.db.read().auditLogs.slice(-1)[0].params!)).toEqual({
    changedFields: ['name'],
  });
  expect(
    (
      await page.send('PATCH', '/admins/2', {
        role: 'manager',
        name: '숨긴 새 이름',
        status: admin.status,
      })
    ).status
  ).toBe(200);
  expect(JSON.parse(page.db.read().auditLogs.slice(-1)[0].params!)).toEqual({
    changedFields: ['role'],
    role: 'manager',
  });
  await page.send('PATCH', '/admins/2', {
    name: '숨긴 새 이름',
    role: 'manager',
    status: admin.status,
  });
  expect(page.db.read().auditLogs.slice(-1)[0].params).toBeNull();
  const item = page.db.read().items[0];
  await page.send('PATCH', '/items/1', {
    ownerEmail: 'hidden-contact@example.com',
    status: item.status,
    categoryId: item.categoryId,
  });
  expect(JSON.parse(page.db.read().auditLogs.slice(-1)[0].params!)).toEqual({
    changedFields: ['ownerEmail'],
  });
  expect(JSON.stringify(page.db.read().auditLogs)).not.toMatch(
    /숨긴 새 이름|hidden-contact@example.com/
  );
  expect(
    page.db
      .read()
      .auditLogs.every(
        (log) =>
          log.params === null ||
          new TextEncoder().encode(log.params).length <= 2048
      )
  ).toBe(true);
});

test('records creation IDs and prevents category identity reuse after deletion and reloading', async () => {
  const page = await fixture();
  const value = {
    code: 'NEW_CATEGORY',
    name: '개인 값 숨김',
    sortOrder: 0,
    isActive: true,
    description: '민감 설명',
  };
  const first = await page.send('POST', '/categories', value);
  expect(first.status).toBe(201);
  expect(data<{ id: number }>(first).id).toBe(9);
  expect(JSON.parse(page.db.read().auditLogs.slice(-1)[0].params!)).toEqual({
    id: 9,
  });
  await page.send('DELETE', '/categories/9');
  const next = await page.send('POST', '/categories', {
    ...value,
    code: 'NEXT_CATEGORY',
  });
  expect(data<{ id: number }>(next).id).toBe(10);
  expect(page.db.read().nextCategoryId).toBe(11);
  const note = await page.send('POST', '/items/1/notes', {
    content: '민감 메모',
  });
  const id = data<{ id: number }>(note).id;
  expect(JSON.parse(page.db.read().auditLogs.slice(-1)[0].params!)).toEqual({
    id,
  });
  expect(JSON.stringify(page.db.read().auditLogs)).not.toMatch(
    /개인 값 숨김|민감 설명|민감 메모/
  );
});
