import { vi } from 'vitest';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import type { AuthTokens, DataResponse, ExportJob } from '../api/contracts';
import {
  encodeCsv,
  EXPORT_DELAY_MS,
  EXPORT_JOB_TTL_MS,
  EXPORT_JOB_HANDOFF_GRACE_MS,
  MAX_EXPORT_JOBS_PER_OWNER,
  ExportCell,
} from '../shared/exports';
import { createDemoApi, DemoRequest, DemoResponse } from './api';
import { createDemoDatabase, DemoDatabase } from './db';
import { createSeed, DEMO_PASSWORD } from './seed';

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
const NOW = Date.parse('2026-11-16T03:00:00.000Z');
function data<T>(response: DemoResponse): T {
  return (response.body as DataResponse<T>).data;
}
function code(response: DemoResponse) {
  return (response.body as { error: { code: string } }).error.code;
}
async function fixture(csvFactory?: typeof encodeCsv) {
  let raw: string | null = null;
  let full = false;
  let writes = 0;
  let clock = NOW;
  let sequence = 0;
  let beforeCommit: (() => void) | undefined;
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      writes += 1;
      if (full) throw new Error('quota');
      raw = value;
    },
  };
  const db = await createDemoDatabase({ storage, now: () => clock });
  const guarded: DemoDatabase = {
    ...db,
    transaction(change) {
      const hook = beforeCommit;
      beforeCommit = undefined;
      hook?.();
      return db.transaction(change);
    },
  };
  const api = createDemoApi(guarded, {
    now: () => clock,
    token: () => `export-token-${++sequence}`,
    csvFactory,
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
    request: Omit<DemoRequest, 'auth'>,
    access = tokens.accessToken
  ) => api.handle({ ...request, auth: `Bearer ${access}` });
  const create = (
    filters: Record<string, unknown> = {},
    access = tokens.accessToken
  ) =>
    send(
      {
        method: 'POST',
        path: '/exports',
        body: { resource: 'items', filters, reason: '업무 확인' },
      },
      access
    );
  return {
    db,
    api,
    send,
    login,
    tokens,
    storage,
    create,
    raw: () => raw,
    writes: () => writes,
    full: (value = true) => {
      full = value;
    },
    advance: (ms = EXPORT_DELAY_MS) => {
      clock += ms;
    },
    hook: (callback: () => void) => {
      beforeCommit = callback;
    },
  };
}

test('creates a masked full sorted snapshot, completes at readyAt, and returns raw CSV without GET auditing', async () => {
  const page = await fixture();
  const before = page.db.read();
  const writes = page.writes();
  const created = await page.create({
    page: '5',
    limit: 'bad ignored pagination',
    sort: 'amount:asc',
  });
  expect(created.status).toBe(202);
  const job = data<ExportJob>(created);
  expect(job).toEqual({
    id: 1,
    resource: 'items',
    status: 'PENDING',
    fileName: null,
    createdAt: new Date(NOW).toISOString(),
  });
  expect(page.writes() - writes).toBe(1);
  const pending = page.db.read().exports[0];
  expect(pending.snapshot).toHaveLength(121);
  expect(pending.csv).toBeNull();
  expect(pending.snapshot!.slice(1).map((row) => row[6])).toEqual(
    [...before.items]
      .sort((a, b) => a.amount - b.amount || a.id - b.id)
      .map((item) => item.amount)
  );
  const log = page.db.read().auditLogs.slice(-1)[0];
  expect(log).toMatchObject({ path: '/exports', statusCode: 202, actorId: 1 });
  expect(JSON.parse(log.params!)).toEqual({
    resource: 'items',
    reason: '업무 확인',
    filters: { sort: 'amount:asc' },
    id: 1,
  });
  expect(JSON.stringify(pending.snapshot)).not.toContain(
    before.items[0].ownerEmail
  );
  const logs = page.db.read().auditLogs;
  page.advance(EXPORT_DELAY_MS - 1);
  expect(
    data<ExportJob>(await page.send({ method: 'GET', path: '/exports/1' }))
      .status
  ).toBe('PENDING');
  expect(
    code(await page.send({ method: 'GET', path: '/exports/1/file' }))
  ).toBe('EXPORT_NOT_READY');
  page.advance(1);
  const completed = await page.send({ method: 'GET', path: '/exports/1' });
  expect(data<ExportJob>(completed).status).toBe('SUCCESS');
  expect(Object.keys(data<ExportJob>(completed))).toEqual([
    'id',
    'resource',
    'status',
    'fileName',
    'createdAt',
  ]);
  expect(page.db.read().exports[0].snapshot).toBeNull();
  const file = await page.send({ method: 'GET', path: '/exports/1/file' });
  expect(file.status).toBe(200);
  expect(file.headers).toEqual({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${
      data<ExportJob>(completed).fileName
    }"`,
  });
  expect(file.body).toBe(encodeCsv(pending.snapshot!));
  expect(page.db.read().auditLogs).toEqual(logs);
  const after = page.writes();
  await page.send({ method: 'GET', path: '/exports/1' });
  await page.send({ method: 'GET', path: '/exports/1/file' });
  expect(page.writes()).toBe(after);
});

test('retains creation-time filter, sort, masks and category labels through edits, deletes and another boot', async () => {
  const page = await fixture();
  const categoryId = page.db.read().items[0].categoryId;
  const expected = page.db
    .read()
    .items.filter((item) => item.categoryId === categoryId)
    .sort((a, b) => b.name.localeCompare(a.name) || a.id - b.id)
    .map((item) => item.name);
  await page.create({
    categoryId: String(categoryId),
    sort: 'name:desc',
    page: '999',
    limit: '1',
  });
  const snapshot = page.db.read().exports[0].snapshot!;
  expect(snapshot.slice(1).map((row) => row[1])).toEqual(expected);
  page.db.transaction((draft) => {
    draft.items.forEach((item) => {
      item.name = '변경된 이름';
      item.ownerName = '변경된 담당자';
    });
    draft.items = draft.items.filter((item) => item.id !== 120);
    draft.categories.find((category) => category.id === categoryId)!.name =
      '변경된 분류';
  });
  const restored = await createDemoDatabase({
    storage: page.storage,
    now: () => NOW + EXPORT_DELAY_MS,
  });
  const api = createDemoApi(restored, { now: () => NOW + EXPORT_DELAY_MS });
  expect(restored.read().exports[0].snapshot).toEqual(snapshot);
  const response = await api.handle({
    method: 'GET',
    path: '/exports/1',
    auth: `Bearer ${page.tokens.accessToken}`,
  });
  expect(data<ExportJob>(response).status).toBe('SUCCESS');
  const file = await api.handle({
    method: 'GET',
    path: '/exports/1/file',
    auth: `Bearer ${page.tokens.accessToken}`,
  });
  expect(file.body).toBe(encodeCsv(snapshot));
  expect(String(file.body)).not.toMatch(
    /변경된 이름|변경된 담당자|변경된 분류/
  );
  const again = await createDemoDatabase({
    storage: page.storage,
    now: () => NOW + EXPORT_DELAY_MS,
  });
  expect(again.read().exports[0].csv).toBe(file.body);
  expect(again.read().exports[0].snapshot).toBeNull();
});

test.each([10_000, 10_001])(
  'enforces the exact maximum of %i filtered records before allocating an export ID',
  async (count) => {
    const page = await fixture();
    page.db.transaction((draft) => {
      const base = draft.items[0];
      draft.items = Array.from({ length: count }, (_, i) => ({
        ...base,
        id: i + 1,
        code: `ITEM-${i + 1}`,
      }));
      draft.nextItemId = count + 1;
    });
    const response = await page.create();
    if (count === 10_000) {
      expect(response.status).toBe(202);
      expect(page.db.read().exports[0].snapshot).toHaveLength(10_001);
      page.advance();
      expect(
        data<ExportJob>(await page.send({ method: 'GET', path: '/exports/1' }))
          .status
      ).toBe('SUCCESS');
      expect(page.db.read().exports[0].csv!.split('\r\n')).toHaveLength(10_002);
    } else {
      expect(response.status).toBe(422);
      expect(code(response)).toBe('EXPORT_TOO_LARGE');
      expect(page.db.read().exports).toEqual([]);
      expect(page.db.read().nextExportId).toBe(1);
    }
  }
);

test('allows super/admin creation and enforces owner identity independently of role on both reads', async () => {
  const page = await fixture();
  const admin = await page.login('admin');
  const manager = await page.login('manager');
  expect((await page.create({}, manager.accessToken)).status).toBe(403);
  expect((await page.create({}, admin.accessToken)).status).toBe(202);
  expect((await page.create()).status).toBe(202);
  for (const path of ['/exports/1', '/exports/1/file']) {
    expect((await page.send({ method: 'GET', path })).status).toBe(403);
    expect(
      (await page.send({ method: 'GET', path }, manager.accessToken)).status
    ).toBe(403);
    expect((await page.api.handle({ method: 'GET', path })).status).toBe(401);
  }
  page.db.transaction((draft) => {
    draft.admins[1].role = 'super';
  });
  page.advance();
  expect(
    data<ExportJob>(
      await page.send({ method: 'GET', path: '/exports/1' }, admin.accessToken)
    ).status
  ).toBe('SUCCESS');
  expect(
    (
      await page.send(
        { method: 'GET', path: '/exports/1/file' },
        admin.accessToken
      )
    ).status
  ).toBe(200);
});

test.each(['create', 'complete'] as const)(
  'rolls back %s snapshot, CSV, counter and audit together on 507, then retries successfully',
  async (stage) => {
    const page = await fixture();
    if (stage === 'complete') {
      await page.create();
      page.advance();
    }
    const before = page.db.read();
    const raw = page.raw();
    const writes = page.writes();
    page.full();
    const response =
      stage === 'create'
        ? await page.create()
        : await page.send({ method: 'GET', path: '/exports/1' });
    expect(response.status).toBe(507);
    expect(code(response)).toBe('DEMO_STORAGE_FULL');
    expect(page.writes() - writes).toBe(1);
    expect(page.db.read()).toEqual(before);
    expect(page.raw()).toBe(raw);
    page.full(false);
    const retry =
      stage === 'create'
        ? await page.create()
        : await page.send({ method: 'GET', path: '/exports/1' });
    expect(retry.status).toBe(stage === 'create' ? 202 : 200);
    if (stage === 'complete') {
      expect(data<ExportJob>(retry).status).toBe('SUCCESS');
      expect(page.db.read().auditLogs).toEqual(before.auditLogs);
    }
  }
);

test('persists deterministic generation failure without exposing an internal error or a downloadable file', async () => {
  const factory = vi.fn((_rows: readonly (readonly ExportCell[])[]): string => {
    throw new Error('internal private secret');
  });
  const page = await fixture(factory);
  await page.create();
  page.advance();
  const logs = page.db.read().auditLogs;
  const response = await page.send({ method: 'GET', path: '/exports/1' });
  expect(data<ExportJob>(response)).toMatchObject({
    status: 'FAILURE',
    fileName: null,
  });
  expect(factory).toHaveBeenCalledTimes(1);
  expect(
    code(await page.send({ method: 'GET', path: '/exports/1/file' }))
  ).toBe('EXPORT_FAILED');
  await page.send({ method: 'GET', path: '/exports/1' });
  expect(factory).toHaveBeenCalledTimes(1);
  expect(page.db.read().exports[0]).toMatchObject({
    status: 'FAILURE',
    snapshot: null,
    csv: null,
  });
  expect(page.db.read().auditLogs).toEqual(logs);
  expect(JSON.stringify(page.db.read())).not.toContain(
    'internal private secret'
  );
  const restored = await createDemoDatabase({
    storage: page.storage,
    now: () => NOW + EXPORT_DELAY_MS,
  });
  expect(restored.read().exports[0].status).toBe('FAILURE');
});

test.each([
  'session',
  'role',
  'password',
  'inactive',
  'reset',
  'owner',
  'removed',
] as const)(
  'rechecks %s at lazy completion without auditing the rejected GET',
  async (change) => {
    const page = await fixture();
    await page.create();
    page.advance();
    const logs = page.db.read().auditLogs;
    page.hook(() =>
      page.db.transaction((draft) => {
        if (change === 'session') draft.sessions = [];
        if (change === 'role') draft.admins[0].role = 'manager';
        if (change === 'password')
          draft.credentials[0].mustChangePassword = true;
        if (change === 'inactive') draft.admins[0].status = 'inactive';
        if (change === 'reset')
          draft.seededAt = new Date(NOW + 1).toISOString();
        if (change === 'owner') draft.exports[0].ownerId = 2;
        if (change === 'removed') draft.exports = [];
      })
    );
    const response = await page.send({ method: 'GET', path: '/exports/1' });
    expect(code(response)).toBe(
      {
        session: 'UNAUTHORIZED',
        role: 'FORBIDDEN',
        password: 'PASSWORD_CHANGE_REQUIRED',
        inactive: 'ACCOUNT_INACTIVE',
        reset: 'CONFLICT',
        owner: 'FORBIDDEN',
        removed: 'NOT_FOUND',
      }[change]
    );
    expect(page.db.read().auditLogs).toEqual(logs);
    expect(
      page.db.read().exports.every((job) => job.status === 'PENDING')
    ).toBe(true);
  }
);

test('captures the latest creation state and rechecks revoked creation permission', async () => {
  const page = await fixture();
  page.hook(() =>
    page.db.transaction((draft) => {
      draft.items[0].name = '최신 상태';
    })
  );
  expect((await page.create()).status).toBe(202);
  expect(
    page.db.read().exports[0].snapshot!.some((row) => row[1] === '최신 상태')
  ).toBe(true);
  page.hook(() =>
    page.db.transaction((draft) => {
      draft.admins[0].role = 'manager';
    })
  );
  expect(code(await page.create())).toBe('FORBIDDEN');
  expect(page.db.read().nextExportId).toBe(2);
});

test.each([
  '/exports/0',
  '/exports/no',
  '/exports/999',
  '/exports/9007199254740992',
])('rejects malformed or absent ids %s without GET auditing', async (path) => {
  const page = await fixture();
  const logs = page.db.read().auditLogs;
  for (const target of [path, `${path}/file`])
    expect((await page.send({ method: 'GET', path: target })).status).toBe(404);
  expect(page.db.read().auditLogs).toEqual(logs);
});

test('validates filters and reasons and never leaks a search keyword in audit summaries', async () => {
  const page = await fixture();
  for (const body of [
    undefined,
    { resource: 'posts', filters: {}, reason: 'x' },
    { resource: 'items', filters: { ids: [1] }, reason: 'x' },
    { resource: 'items', filters: { sort: 'bad' }, reason: 'x' },
    { resource: 'items', filters: {}, reason: '' },
  ])
    expect(
      (await page.send({ method: 'POST', path: '/exports', body })).status
    ).toBe(422);
  await page.create({
    q: '비밀검색어',
    status: 'active',
    categoryId: '1',
    amountMin: '0',
    createdFrom: '2026-01-01',
    sort: 'name:desc',
  });
  const audit = page.db.read().auditLogs.slice(-1)[0];
  expect(JSON.parse(audit.params!)).toEqual({
    resource: 'items',
    reason: '업무 확인',
    filters: {
      sort: 'name:desc',
      status: 'active',
      createdFrom: '2026-01-01',
      categoryId: 1,
      amountMin: 0,
      hasKeyword: true,
    },
    id: 1,
  });
  expect(audit.params).not.toContain('비밀검색어');
  expect(page.db.read().exports[0].snapshot).toHaveLength(1);
});

test.each([
  'legacy',
  'counter',
  'owner',
  'both payloads',
  'invalid cell',
  'status',
] as const)(
  'strictly reseeds %s export snapshots while keeping v1 namespace',
  async (change) => {
    const page = await fixture();
    await page.create();
    const malformed = JSON.parse(page.raw()!);
    if (change === 'legacy') delete malformed.exports;
    if (change === 'counter') malformed.nextExportId = 1;
    if (change === 'owner') malformed.exports[0].ownerId = 999;
    if (change === 'both payloads') malformed.exports[0].csv = '\uFEFFbad\r\n';
    if (change === 'invalid cell')
      malformed.exports[0].snapshot[1][1] = { name: 'foreign' };
    if (change === 'status') malformed.exports[0].status = 'UNKNOWN';
    page.storage.setItem('just-admin:demo:v1', JSON.stringify(malformed));
    const restored = await createDemoDatabase({
      storage: page.storage,
      now: () => NOW + 1,
    });
    expect(restored.read()).toEqual(await createSeed(NOW + 1));
  }
);

test.each(['SUCCESS', 'FAILURE'] as const)(
  'maps the fresh creation cap to audited 429 and evicts abandoned pending work before a fresh %s handoff',
  async (status) => {
    const page = await fixture(
      status === 'FAILURE'
        ? () => {
            throw new Error('internal conversion failure');
          }
        : undefined
    );
    for (let count = 0; count < MAX_EXPORT_JOBS_PER_OWNER; count += 1)
      expect((await page.create()).status).toBe(202);
    const before = page.db.read();
    const rejected = await page.create();
    expect(rejected.status).toBe(429);
    expect(code(rejected)).toBe('EXPORT_LIMIT_REACHED');
    expect(page.db.read().exports).toEqual(before.exports);
    expect(page.db.read().nextExportId).toBe(before.nextExportId);
    expect(page.db.read().auditLogs.slice(-1)[0]).toMatchObject({
      path: '/exports',
      statusCode: 429,
      errorCode: 'EXPORT_LIMIT_REACHED',
    });
    page.advance(100_000);
    const completed = await page.send({ method: 'GET', path: '/exports/1' });
    expect(data<ExportJob>(completed).status).toBe(status);
    expect(page.db.read().exports[0].readyAt).toBe(
      new Date(NOW + 100_000).toISOString()
    );
    const replacement = await page.create();
    expect(replacement.status).toBe(202);
    expect(data<ExportJob>(replacement).id).toBe(before.nextExportId);
    expect(page.db.read().exports.some((job) => job.id === 1)).toBe(true);
    expect(page.db.read().exports.some((job) => job.id === 2)).toBe(false);
    const file = await page.send({ method: 'GET', path: '/exports/1/file' });
    expect(file.status).toBe(status === 'SUCCESS' ? 200 : 409);
    page.advance(EXPORT_JOB_HANDOFF_GRACE_MS);
    const next = await page.create();
    expect(next.status).toBe(202);
    expect(data<ExportJob>(next).id).toBe(before.nextExportId + 1);
    expect(page.db.read().exports.some((job) => job.id === 1)).toBe(false);
    expect(page.db.read().exports).toHaveLength(MAX_EXPORT_JOBS_PER_OWNER);
  }
);

test('expired pending status/file reads return 404 without completing or auditing the job', async () => {
  const page = await fixture();
  await page.create();
  page.db.transaction((draft) => {
    draft.sessions[0].accessExpiresAt = NOW + EXPORT_JOB_TTL_MS + 10_000;
  });
  const before = page.db.read();
  const writes = page.writes();
  page.advance(EXPORT_JOB_TTL_MS);
  for (const path of ['/exports/1', '/exports/1/file']) {
    const response = await page.send({ method: 'GET', path });
    expect(response.status).toBe(404);
    expect(code(response)).toBe('NOT_FOUND');
  }
  expect(page.db.read()).toEqual(before);
  expect(page.writes()).toBe(writes);
});

test('expiry during a completion transaction cannot return a success for a pruned file', async () => {
  const page = await fixture();
  await page.create();
  page.db.transaction((draft) => {
    draft.sessions[0].accessExpiresAt = NOW + EXPORT_JOB_TTL_MS + 10_000;
  });
  page.advance();
  const before = page.db.read();
  const writes = page.writes();
  page.hook(() => page.advance(EXPORT_JOB_TTL_MS));
  const response = await page.send({ method: 'GET', path: '/exports/1' });
  expect(response.status).toBe(404);
  expect(page.db.read()).toEqual(before);
  expect(page.writes()).toBe(writes);
});

test('abandoned pending eviction preserves atomic quota rollback and exposes an evicted ID as missing', async () => {
  const page = await fixture();
  for (let i = 0; i < MAX_EXPORT_JOBS_PER_OWNER; i += 1) await page.create();
  page.advance(EXPORT_DELAY_MS + EXPORT_JOB_HANDOFF_GRACE_MS);
  const before = page.db.read();
  const raw = page.raw();
  page.full();
  const rejected = await page.create();
  expect(rejected.status).toBe(507);
  expect(page.db.read()).toEqual(before);
  expect(page.raw()).toBe(raw);
  page.full(false);
  const next = await page.create();
  expect(next.status).toBe(202);
  expect(data<ExportJob>(next).id).toBe(21);
  expect(page.db.read().nextExportId).toBe(22);
  expect(page.db.read().exports).toHaveLength(MAX_EXPORT_JOBS_PER_OWNER);
  for (const path of ['/exports/1', '/exports/1/file'])
    expect((await page.send({ method: 'GET', path })).status).toBe(404);
});

test('a currently finishing job remains downloadable while legacy abandoned pending excess is pruned', async () => {
  const page = await fixture();
  await page.create();
  const legacy = JSON.parse(page.raw()!);
  const sample = legacy.exports[0];
  legacy.exports = Array.from({ length: 25 }, (_, i) => ({
    ...sample,
    id: i + 1,
  }));
  legacy.nextExportId = 26;
  page.storage.setItem('just-admin:demo:v1', JSON.stringify(legacy));
  page.advance(EXPORT_DELAY_MS + EXPORT_JOB_HANDOFF_GRACE_MS);
  const logs = page.db.read().auditLogs;
  const completed = await page.send({ method: 'GET', path: '/exports/1' });
  expect(data<ExportJob>(completed).status).toBe('SUCCESS');
  expect(page.db.read().exports.map((entry) => entry.id)).toEqual([
    1,
    ...Array.from({ length: 19 }, (_, i) => i + 7),
  ]);
  expect(page.db.read().nextExportId).toBe(26);
  expect(
    (await page.send({ method: 'GET', path: '/exports/1/file' })).status
  ).toBe(200);
  expect(page.db.read().auditLogs).toEqual(logs);
});
