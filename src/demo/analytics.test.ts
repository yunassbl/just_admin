import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import type {
  AuditAnalyticsData,
  AuditLog,
  AuthTokens,
  DataResponse,
  Item,
  ItemAnalyticsData,
  ItemSummary,
  ListResponse,
} from '../api/contracts';
import { localDateRange } from '../shared/auditLogs';
import { createDemoApi, type DemoResponse } from './api';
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

const today = '2026-11-01';
const now = () => new Date(2026, 10, 1, 12).getTime();

function data<T>(response: DemoResponse): T {
  expect(response.status).toBe(200);
  return (response.body as DataResponse<T>).data;
}

async function fixture(role = 'super') {
  let saved: string | null = null;
  let sequence = 0;
  const storage = {
    getItem: () => saved,
    setItem: (_key: string, value: string) => {
      saved = value;
    },
  };
  const db = await createDemoDatabase({ now, storage });
  const api = createDemoApi(db, { now, token: () => `token-${++sequence}` });
  const { accessToken } = data<AuthTokens>(
    await api.handle({
      method: 'POST',
      path: '/auth/login',
      body: { email: `${role}@example.com`, password: DEMO_PASSWORD },
    })
  );
  const read = (
    path: string,
    query?: Record<string, string> | URLSearchParams
  ) =>
    api.handle({ method: 'GET', path, query, auth: `Bearer ${accessToken}` });
  return { db, api, read };
}

test.each([
  ['30d', '2026-10-03', 30, today],
  ['90d', '2026-08-04', 13, '2026-10-27'],
  ['1y', '2025-11-02', 13, today],
] as const)(
  'item analytics %s matches list filters at both calendar boundaries',
  async (range, from, bucketCount, lastBucket) => {
    const { db, read } = await fixture();
    const { start, end } = localDateRange(from, today);
    db.transaction((draft) => {
      draft.items.forEach((item, index) => {
        item.createdAt = new Date(
          index === 0
            ? start
            : index === 1
            ? end - 1
            : index === 2
            ? end
            : start - 1
        ).toISOString();
      });
    });
    const analytics = data<ItemAnalyticsData>(
      await read('/analytics/items', { range })
    );
    const list = (await read('/items', { createdFrom: from, createdTo: today }))
      .body as ListResponse<Item, ItemSummary>;
    expect(list.data.map((item) => item.id)).toEqual([2, 1]);
    expect(analytics.kpis).toEqual({
      created: list.pagination.total,
      active: list.summary!.byStatus.active,
      amountTotal: list.data.reduce((sum, { amount }) => sum + amount, 0),
      overLimit: list.data.filter(({ usage, limit }) => usage > limit).length,
    });
    expect(analytics.byStatus).toEqual([
      { status: 'active', count: 1 },
      { status: 'pending', count: 1 },
      { status: 'paused', count: 0 },
      { status: 'closed', count: 0 },
    ]);
    expect(analytics.trend).toHaveLength(bucketCount);
    expect(analytics.trend[0]).toEqual({ bucket: from, count: 1 });
    expect(analytics.trend.slice(1, -1).every(({ count }) => count === 0)).toBe(
      true
    );
    expect(analytics.trend.at(-1)).toEqual({ bucket: lastBucket, count: 1 });
  }
);

test.each([
  ['7d', '2026-10-26', 7],
  ['14d', '2026-10-19', 14],
  ['30d', '2026-10-03', 30],
] as const)(
  'audit analytics %s matches list filters and groups numeric path segments',
  async (range, from, bucketCount) => {
    const { db, read } = await fixture();
    const { start, end } = localDateRange(from, today);
    db.transaction((draft) => {
      const base = draft.auditLogs[0];
      draft.auditLogs = [start - 1, start, end - 1, end].map(
        (timestamp, index) => ({
          ...base,
          id: index + 1,
          createdAt: new Date(timestamp).toISOString(),
          method: 'PATCH',
          path: `/items/${index + 1}/notes/42`,
          statusCode: index === 1 ? 304 : 401,
          errorCode: index === 2 ? 'FORBIDDEN' : undefined,
        })
      );
    });
    const before = db.read().auditLogs;
    const analytics = data<AuditAnalyticsData>(
      await read('/analytics/audit-logs', { range })
    );
    const list = (await read('/audit-logs', { from, to: today }))
      .body as ListResponse<AuditLog>;
    expect(list.data.map((entry) => entry.id)).toEqual([3, 2]);
    expect(analytics.kpis).toEqual({
      total: list.pagination.total,
      success: 1,
      failure: 1,
      failureRate: 50,
    });
    expect(analytics.byDay).toHaveLength(bucketCount);
    expect(analytics.byDay[0]).toEqual({ date: from, success: 1, failure: 0 });
    expect(
      analytics.byDay
        .slice(1, -1)
        .every(({ success, failure }) => !success && !failure)
    ).toBe(true);
    expect(analytics.byDay.at(-1)).toEqual({
      date: today,
      success: 0,
      failure: 1,
    });
    expect(analytics.byMethod).toEqual([{ method: 'PATCH', count: 2 }]);
    expect(analytics.topPaths).toEqual([
      { path: '/items/:id/notes/:id', count: 2 },
    ]);
    expect(db.read().auditLogs).toEqual(before);
  }
);

test('item analytics groups additional categories and ranks by relative usage', async () => {
  const { db, read } = await fixture();
  const createdAt = new Date(now()).toISOString();
  db.transaction((draft) => {
    const firstCategory = draft.categories[0];
    draft.categories = Array.from({ length: 10 }, (_, index) => ({
      ...firstCategory,
      id: index + 1,
      name: `분류 ${index + 1}`,
      code: `CAT_${index + 1}`,
    }));
    draft.nextCategoryId = draft.categories.length + 1;
    draft.items.forEach((item, index) => {
      const id = index + 1;
      item.createdAt = index < 10 ? createdAt : '2020-01-01T00:00:00.000Z';
      item.categoryId = (index % draft.categories.length) + 1;
      item.amount = id * 100;
      item.usage = id === 1 ? 1 : id * 100;
      item.limit = id === 1 ? 0 : id * id * 10;
    });
  });
  const analytics = data<ItemAnalyticsData>(await read('/analytics/items'));
  expect(analytics.byCategory.map(({ categoryId }) => categoryId)).toEqual([
    10,
    9,
    8,
    7,
    6,
    5,
    4,
    3,
    null,
  ]);
  expect(analytics.byCategory.at(-1)).toEqual({
    categoryId: null,
    name: '기타',
    amount: 300,
    count: 2,
  });
  expect(analytics.kpis).toMatchObject({
    created: 10,
    amountTotal: 5500,
    overLimit: 9,
  });
  expect(analytics.nearLimit.map(({ id }) => id)).toEqual([1, 2, 3, 4, 5]);
  expect(Object.keys(analytics.nearLimit[0]).sort()).toEqual([
    'code',
    'id',
    'limit',
    'name',
    'usage',
  ]);
});

test('analytics applies authorization and defaults without logging reads', async () => {
  const { db, api, read } = await fixture('manager');
  const before = db.read().auditLogs;
  const items = '/analytics/items';
  expect(await read(items, { range: 'invalid' })).toEqual(
    await read(items, { range: '90d' })
  );
  expect(
    (await read(items, new URLSearchParams('range=30d&range=90d'))).status
  ).toBe(422);
  expect((await read('/analytics/audit-logs', { range: '14d' })).status).toBe(
    403
  );
  expect((await api.handle({ method: 'GET', path: items })).status).toBe(401);
  expect(db.read().auditLogs).toEqual(before);
});

test('empty analytics returns zero counts and measures with no categories or paths', async () => {
  const { db, read } = await fixture();
  db.transaction((draft) => {
    draft.items.forEach((item) => {
      item.createdAt = '2020-01-01T00:00:00.000Z';
    });
    draft.auditLogs = [];
  });
  const items = data<ItemAnalyticsData>(await read('/analytics/items'));
  expect(items.kpis).toEqual({
    created: 0,
    active: 0,
    amountTotal: 0,
    overLimit: 0,
  });
  expect(items.byCategory).toEqual([]);
  expect(items.nearLimit).toEqual([]);
  expect(items.trend).toHaveLength(13);
  expect(items.trend.every(({ count }) => count === 0)).toBe(true);
  const logs = data<AuditAnalyticsData>(
    await read('/analytics/audit-logs', { range: 'invalid' })
  );
  expect(logs.kpis).toEqual({
    total: 0,
    success: 0,
    failure: 0,
    failureRate: 0,
  });
  expect(logs.byDay).toHaveLength(14);
  expect(logs.byMethod).toEqual([]);
  expect(logs.topPaths).toEqual([]);
});
