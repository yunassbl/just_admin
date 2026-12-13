import { vi } from 'vitest';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import type {
  AuthTokens,
  DataResponse,
  Item,
  ItemInput,
  ListResponse,
  ItemSummary,
} from '../api/contracts';
import { createDemoApi, DemoRequest, DemoResponse } from './api';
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

const values: ItemInput = {
  name: '새 항목',
  categoryId: 1,
  status: 'pending',
  ownerName: '담당자',
  ownerEmail: 'contact@example.com',
  ownerPhone: '010-1234-5678',
  amount: 0,
  limit: 1,
  startDate: null,
  memo: '노출되면 안 되는 메모',
};

async function fixture(role = 'super') {
  let saved: string | null = null;
  let full = false;
  let clock = Date.parse('2026-11-10T03:00:00.000Z');
  let sequence = 0;
  const storage = {
    getItem: () => saved,
    setItem: (_key: string, value: string) => {
      if (full) throw new Error('QuotaExceededError');
      saved = value;
    },
  };
  const db = await createDemoDatabase({ storage, now: () => clock });
  const api = createDemoApi(db, {
    now: () => clock,
    token: () => `item-token-${++sequence}`,
  });
  const login = await api.handle({
    method: 'POST',
    path: '/auth/login',
    body: { email: `${role}@example.com`, password: DEMO_PASSWORD },
  });
  const tokens = (login.body as DataResponse<AuthTokens>).data;
  const auth = `Bearer ${tokens.accessToken}`;
  const send = (request: Omit<DemoRequest, 'auth'>) =>
    api.handle({ ...request, auth });
  return {
    db,
    api,
    send,
    storage,
    tokens,
    auth,
    saved: () => saved,
    setFull: () => {
      full = true;
    },
    advance: () => {
      clock += 1000;
    },
  };
}

function data<T>(response: DemoResponse): T {
  return (response.body as DataResponse<T>).data;
}
function code(response: DemoResponse) {
  return (response.body as { error: { code: string } }).error.code;
}

test('create, partial update, confirmed deletion, and restart never reuse item identity', async () => {
  const { send, db, storage, advance } = await fixture();
  const created = await send({
    method: 'POST',
    path: '/items',
    body: { ...values, name: '  새 항목  ' },
  });
  expect(created.status).toBe(201);
  const first = data<Item>(created);
  expect(first).toMatchObject({
    ...values,
    name: '새 항목',
    id: 121,
    code: 'ITEM-0121',
    usage: 0,
  });
  advance();
  const changed = await send({
    method: 'PATCH',
    path: `/items/${first.id}`,
    body: { amount: 100 },
  });
  expect(changed.status).toBe(200);
  expect(data<Item>(changed)).toMatchObject({
    ...first,
    amount: 100,
    updatedAt: '2026-11-10T03:00:01.000Z',
  });
  expect(data<Item>(changed).updatedAt).not.toBe(first.updatedAt);
  const wrongName = await send({
    method: 'DELETE',
    path: `/items/${first.id}`,
    body: { name: ' 새 항목 ' },
  });
  expect(wrongName.status).toBe(422);
  expect(
    await send({
      method: 'DELETE',
      path: `/items/${first.id}`,
      body: { name: first.name },
    })
  ).toEqual({ status: 204 });
  const restored = await createDemoDatabase({ storage });
  expect(restored.read().nextItemId).toBe(122);
  const second = await send({ method: 'POST', path: '/items', body: values });
  expect(data<Item>(second)).toMatchObject({ id: 122, code: 'ITEM-0122' });
  expect(db.read().nextItemId).toBe(123);
  expect((await send({ method: 'GET', path: '/items/121' })).status).toBe(404);
});

test.each(['super', 'admin', 'manager'])(
  '%s item mutations follow the permission matrix',
  async (role) => {
    const { send, db } = await fixture(role);
    const before = db.read().items;
    const requests = [
      { method: 'POST', path: '/items', body: values },
      { method: 'PATCH', path: '/items/1', body: { name: '새 이름' } },
      {
        method: 'POST',
        path: '/items/bulk-status',
        body: { ids: [1, 2], status: 'closed' },
      },
      { method: 'DELETE', path: '/items/1', body: { name: '새 이름' } },
    ];
    for (let index = 0; index < requests.length; index++) {
      const response = await send(requests[index]);
      const allowed = role === 'super' || (role === 'admin' && index < 3);
      expect(response.status).toBe(allowed ? [201, 200, 200, 204][index] : 403);
    }
    if (role === 'manager') expect(db.read().items).toEqual(before);
  }
);

test.each(['id', 'code', 'usage', 'createdAt', 'updatedAt'])(
  'server-managed %s cannot be supplied to create or update',
  async (field) => {
    const { send, db } = await fixture();
    const before = db.read().items;
    for (const request of [
      {
        method: 'POST',
        path: '/items',
        body: { ...values, [field]: before[0][field as keyof Item] },
      },
      {
        method: 'PATCH',
        path: '/items/1',
        body: { [field]: before[0][field as keyof Item] },
      },
    ])
      expect((await send(request)).status).toBe(422);
    expect(db.read().items).toEqual(before);
  }
);

test('category choice requires an active reference but preserves unchanged inactive references', async () => {
  const { send } = await fixture();
  for (const categoryId of [7, 999])
    expect(
      (
        await send({
          method: 'POST',
          path: '/items',
          body: { ...values, categoryId },
        })
      ).status
    ).toBe(422);
  expect(
    (await send({ method: 'PATCH', path: '/items/1', body: { categoryId: 7 } }))
      .status
  ).toBe(422);
  expect(
    (
      await send({
        method: 'PATCH',
        path: '/items/7',
        body: { name: '이름만 변경' },
      })
    ).status
  ).toBe(200);
});

test.each([
  { ids: [], status: 'active' },
  { ids: [1, 1], status: 'active' },
  { ids: ['1'], status: 'active' },
  { ids: [1], status: 'bad' },
  { ids: Array.from({ length: 101 }, (_, i) => i + 1), status: 'active' },
  { ids: [1], status: 'active', extra: true },
])('bulk request rejects invalid input %o atomically', async (body) => {
  const { send, db } = await fixture();
  const before = db.read().items;
  expect(
    (await send({ method: 'POST', path: '/items/bulk-status', body })).status
  ).toBe(422);
  expect(db.read().items).toEqual(before);
});

test('bulk checks every id before changing any row and reports the updated count', async () => {
  const { send, db, advance } = await fixture();
  const before = db.read().items;
  const missing = await send({
    method: 'POST',
    path: '/items/bulk-status',
    body: { ids: [1, 999], status: 'closed' },
  });
  expect(missing.status).toBe(404);
  expect(db.read().items).toEqual(before);
  advance();
  const success = await send({
    method: 'POST',
    path: '/items/bulk-status',
    body: { ids: [1, 2], status: 'closed' },
  });
  expect(success).toEqual({ status: 200, body: { data: { updated: 2 } } });
  expect(
    db
      .read()
      .items.slice(0, 2)
      .map((item) => item.status)
  ).toEqual(['closed', 'closed']);
  expect(db.read().items[2]).toEqual(before[2]);
});

test.each(['PATCH', 'DELETE'])(
  '%s cannot invoke the POST-only bulk endpoint',
  async (method) => {
    const { send, db } = await fixture();
    const before = db.read();
    const response = await send({
      method,
      path: '/items/bulk-status',
      body: { ids: [1, 2], status: 'closed' },
    });
    expect(response.status).toBe(404);
    expect(code(response)).toBe('NOT_FOUND');
    const after = db.read();
    expect(after.items).toEqual(before.items);
    expect(after.nextItemId).toBe(before.nextItemId);
    expect(after.auditLogs[after.auditLogs.length - 1]).toMatchObject({
      method,
      path: '/items/bulk-status',
      statusCode: 404,
      actorId: 1,
    });
  }
);

test.each(['create', 'update', 'delete', 'bulk'])(
  '%s storage failures roll back data, counters, and audit together',
  async (operation) => {
    const { send, db, setFull, saved } = await fixture();
    const before = db.read();
    const raw = saved();
    setFull();
    const request =
      operation === 'create'
        ? { method: 'POST', path: '/items', body: values }
        : operation === 'update'
        ? { method: 'PATCH', path: '/items/1', body: { name: '실패' } }
        : operation === 'delete'
        ? {
            method: 'DELETE',
            path: '/items/1',
            body: { name: before.items[0].name },
          }
        : {
            method: 'POST',
            path: '/items/bulk-status',
            body: { ids: [1, 2], status: 'closed' },
          };
    const response = await send(request);
    expect(response.status).toBe(507);
    expect(code(response)).toBe('DEMO_STORAGE_FULL');
    expect(db.read()).toEqual(before);
    expect(saved()).toBe(raw);
  }
);

test('mutation boundaries recheck current permission and category state, preserving a newer partial edit', async () => {
  const { send, db } = await fixture('admin');
  const transaction = db.transaction.bind(db);
  let spy = vi.spyOn(db, 'transaction').mockImplementationOnce((change) => {
    transaction((draft) => {
      draft.admins.find((entry) => entry.id === 2)!.role = 'manager';
    });
    return transaction(change);
  });
  expect(
    (
      await send({
        method: 'PATCH',
        path: '/items/1',
        body: { name: '권한 사라짐' },
      })
    ).status
  ).toBe(403);
  spy.mockRestore();
  transaction((draft) => {
    draft.admins.find((entry) => entry.id === 2)!.role = 'admin';
  });
  spy = vi.spyOn(db, 'transaction').mockImplementationOnce((change) => {
    transaction((draft) => {
      draft.categories[0].isActive = false;
    });
    return transaction(change);
  });
  expect(
    (await send({ method: 'POST', path: '/items', body: values })).status
  ).toBe(422);
  spy.mockRestore();
  spy = vi.spyOn(db, 'transaction').mockImplementationOnce((change) => {
    transaction((draft) => {
      draft.items[0].memo = '다른 탭 메모';
    });
    return transaction(change);
  });
  const response = await send({
    method: 'PATCH',
    path: '/items/1',
    body: { name: '이름만 변경' },
  });
  expect(data<Item>(response).memo).toBe('다른 탭 메모');
  spy.mockRestore();
});

test('delete rechecks the current name at commit time', async () => {
  const { send, db } = await fixture();
  const before = db.read().items[0];
  const transaction = db.transaction.bind(db);
  const spy = vi.spyOn(db, 'transaction').mockImplementationOnce((change) => {
    transaction((draft) => {
      draft.items[0].name = '다른 탭 이름';
    });
    return transaction(change);
  });
  const response = await send({
    method: 'DELETE',
    path: '/items/1',
    body: { name: before.name },
  });
  expect(response.status).toBe(422);
  expect(db.read().items[0].name).toBe('다른 탭 이름');
  spy.mockRestore();
});

test.each([
  ['reset', 409],
  ['revoked', 401],
  ['inactive', 403],
  ['password-change', 403],
  ['removed', 404],
] as const)(
  'a %s between request and commit rejects the item write',
  async (scenario, status) => {
    const { send, db } = await fixture();
    const original = db.read().items[0];
    const transaction = db.transaction.bind(db);
    const spy = vi.spyOn(db, 'transaction').mockImplementationOnce((change) => {
      transaction((draft) => {
        if (scenario === 'reset') draft.seededAt = '2026-11-11T00:00:00.000Z';
        if (scenario === 'revoked') draft.sessions = [];
        if (scenario === 'inactive') draft.admins[0].status = 'inactive';
        if (scenario === 'password-change')
          draft.credentials[0].mustChangePassword = true;
        if (scenario === 'removed') {
          draft.items = draft.items.filter((entry) => entry.id !== 1);
          draft.notes = draft.notes.filter((note) => note.itemId !== 1);
          const detached = new Set(
            draft.attachments
              .filter((entry) => entry.itemId === 1)
              .map((entry) => entry.uploadId)
          );
          draft.attachments = draft.attachments.filter(
            (entry) => entry.itemId !== 1
          );
          draft.uploads = draft.uploads.filter(
            (entry) => !detached.has(entry.id)
          );
        }
      });
      return transaction(change);
    });
    expect(
      (
        await send({
          method: 'PATCH',
          path: '/items/1',
          body: { name: '저장하면 안 됨' },
        })
      ).status
    ).toBe(status);
    expect(db.read().items.find((entry) => entry.id === 1)?.name).toBe(
      scenario === 'removed' ? undefined : original.name
    );
    spy.mockRestore();
  }
);

test.each(['exhausted', 'code-collision'] as const)(
  'creation cannot commit an %s identity',
  async (scenario) => {
    const { send, db } = await fixture();
    db.transaction((draft) => {
      if (scenario === 'exhausted') draft.nextItemId = Number.MAX_SAFE_INTEGER;
      else draft.items[0].code = 'ITEM-0121';
    });
    const before = db.read();
    const response = await send({
      method: 'POST',
      path: '/items',
      body: values,
    });
    expect(response.status).toBe(409);
    expect(db.read().items).toEqual(before.items);
    expect(db.read().nextItemId).toBe(before.nextItemId);
  }
);

test('pre-counter v1 snapshots are reset under the pre-publication schema policy', async () => {
  const { db, storage, saved } = await fixture();
  const old = JSON.parse(saved()!);
  delete old.nextItemId;
  old.items[0].name = '이전 구조 데이터';
  storage.setItem('just-admin:demo:v1', JSON.stringify(old));
  const restored = db.read();
  expect(restored.nextItemId).toBe(121);
  expect(restored.items[0].name).not.toBe('이전 구조 데이터');
  expect(restored.sessions).toEqual([]);
});

test('audit records real item routes and an explicit non-contact field allowlist', async () => {
  const { send, db } = await fixture();
  await send({ method: 'POST', path: '/items', body: values });
  await send({
    method: 'PATCH',
    path: '/items/121',
    body: { ownerEmail: 'new@example.com', memo: '별도 비밀값' },
  });
  await send({
    method: 'POST',
    path: '/items/bulk-status',
    body: { ids: [121], status: 'active' },
  });
  await send({
    method: 'DELETE',
    path: '/items/121',
    body: { name: values.name },
  });
  const logs = db.read().auditLogs.slice(-4);
  expect(logs.map((log) => [log.path, log.statusCode, log.actorId])).toEqual([
    ['/items', 201, 1],
    ['/items/121', 200, 1],
    ['/items/bulk-status', 200, 1],
    ['/items/121', 204, 1],
  ]);
  expect(JSON.parse(logs[0].params!)).toEqual({
    id: 121,
    categoryId: 1,
    status: 'pending',
  });
  expect(JSON.parse(logs[1].params!)).toEqual({
    changedFields: ['ownerEmail', 'memo'],
  });
  expect(JSON.parse(logs[2].params!)).toEqual({ ids: [121], status: 'active' });
  expect(JSON.stringify(logs)).not.toMatch(
    /contact@example|new@example|노출되면|별도 비밀값|010-1234/
  );
});

test('shared URL validation rejects duplicates and blanks and preserves five-filter pagination summaries', async () => {
  const { send, db } = await fixture();
  for (const query of [
    'q=one&q=two',
    'page=',
    'categoryId=0',
    'createdFrom=2025-02-29',
    'amountMin=2&amountMax=1',
    '__proto__=bad',
  ]) {
    const response = await send({
      method: 'GET',
      path: '/items',
      query: new URLSearchParams(query),
    });
    expect(response.status).toBe(422);
  }
  const item = db.read().items[0];
  const query = new URLSearchParams({
    q: 'ITEM-',
    status: item.status,
    categoryId: String(item.categoryId),
    amountMin: '0',
    amountMax: String(item.amount),
    createdFrom: '2026-01-01',
    createdTo: '2026-11-10',
    limit: '20',
    sort: 'amount:asc',
  });
  const response = await send({ method: 'GET', path: '/items', query });
  expect(response.status).toBe(200);
  const body = response.body as ListResponse<Item, ItemSummary>;
  expect(
    body.data.every(
      (entry) =>
        entry.categoryId === item.categoryId &&
        entry.status === item.status &&
        entry.amount <= item.amount
    )
  ).toBe(true);
  expect(body.pagination.total).toBe(body.summary?.total);
  expect(Object.values(body.summary!.byStatus).reduce((a, b) => a + b, 0)).toBe(
    body.summary?.total
  );
  const earlyDate = await send({
    method: 'GET',
    path: '/items',
    query: { createdFrom: '0001-01-01', createdTo: '0099-12-31' },
  });
  expect(earlyDate.status).toBe(200);
  expect((earlyDate.body as ListResponse<Item>).data).toEqual([]);
});
