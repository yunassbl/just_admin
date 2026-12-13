import { webcrypto } from 'node:crypto';
import { TextEncoder } from 'node:util';
import { vi } from 'vitest';
import {
  createDemoDatabase,
  DEMO_STORAGE_KEY,
  DemoState,
  DemoStorageError,
  StorageLike,
} from './db';
import { createSeed, DEMO_PASSWORD } from './seed';

const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
const originalEncoder = Object.getOwnPropertyDescriptor(
  globalThis,
  'TextEncoder'
);
const NOW = Date.parse('2026-11-03T03:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

class MemoryStorage implements StorageLike {
  values = new Map<string, string>();
  writeAttempts = 0;
  failWrites = false;

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.writeAttempts += 1;
    if (this.failWrites)
      throw new DOMException('Test quota', 'QuotaExceededError');
    this.values.set(key, value);
  }
}

beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: webcrypto,
  });
  Object.defineProperty(globalThis, 'TextEncoder', {
    configurable: true,
    value: TextEncoder,
  });
});

afterAll(() => {
  if (originalCrypto)
    Object.defineProperty(globalThis, 'crypto', originalCrypto);
  else Reflect.deleteProperty(globalThis, 'crypto');
  if (originalEncoder)
    Object.defineProperty(globalThis, 'TextEncoder', originalEncoder);
  else Reflect.deleteProperty(globalThis, 'TextEncoder');
});

test('commits one snapshot and exposes only detached state and transaction results', async () => {
  const storage = new MemoryStorage();
  const db = await createDemoDatabase({ storage, now: () => NOW });
  expect(storage.writeAttempts).toBe(1);
  const snapshot = db.read();
  snapshot.items[0].name = 'Outside mutation';
  expect(db.read().items[0].name).not.toBe('Outside mutation');

  let retainedDraft: DemoState | undefined;
  const result = db.transaction((draft) => {
    retainedDraft = draft;
    draft.items[0].name = 'Saved mutation';
    return draft.items[0];
  });
  expect(storage.writeAttempts).toBe(2);
  result.name = 'Returned reference mutation';
  retainedDraft!.items[0].name = 'Retained draft mutation';
  expect(db.read().items[0].name).toBe('Saved mutation');
  expect(JSON.parse(storage.getItem(DEMO_STORAGE_KEY)!).items[0].name).toBe(
    'Saved mutation'
  );

  const restored = await createDemoDatabase({ storage, now: () => NOW + DAY });
  expect(restored.read()).toEqual(db.read());
  expect(storage.writeAttempts).toBe(2);
  expect(storage.getItem(DEMO_STORAGE_KEY)).not.toContain(DEMO_PASSWORD);
});

test('rolls back both memory and storage when persistence or the callback fails', async () => {
  const storage = new MemoryStorage();
  const db = await createDemoDatabase({ storage, now: () => NOW });
  const original = db.read();
  const persisted = storage.getItem(DEMO_STORAGE_KEY);
  storage.failWrites = true;

  expect(() =>
    db.transaction((draft) => {
      draft.items[0].amount = 999;
    })
  ).toThrow(DemoStorageError);
  try {
    db.transaction((draft) => {
      draft.items[0].amount = 999;
    });
  } catch (error) {
    expect(error).toMatchObject({ code: 'DEMO_STORAGE_FULL', status: 507 });
  }
  expect(db.read()).toEqual(original);
  expect(storage.getItem(DEMO_STORAGE_KEY)).toBe(persisted);

  storage.failWrites = false;
  const attempts = storage.writeAttempts;
  expect(() =>
    db.transaction((draft) => {
      draft.items[0].name = 'Aborted';
      throw new Error('Abort');
    })
  ).toThrow('Abort');
  expect(storage.writeAttempts).toBe(attempts);
  expect(db.read()).toEqual(original);
  db.transaction((draft) => {
    draft.items[0].amount = 999;
  });
  expect(db.read().items[0].amount).toBe(999);
});

test('rejects asynchronous or invalid transactions without committing partial state', async () => {
  const storage = new MemoryStorage();
  const db = await createDemoDatabase({ storage, now: () => NOW });
  const original = db.read();
  expect(() =>
    db.transaction(async (draft) => {
      draft.items[0].amount = 999;
    })
  ).toThrow('동기 함수');
  expect(() =>
    db.transaction((draft) => {
      draft.items[0].categoryId = 999;
    })
  ).toThrow(TypeError);
  expect(db.read()).toEqual(original);
  expect(storage.writeAttempts).toBe(1);
});

test('resets only this namespace at the current clock and rolls back a failed reset', async () => {
  const storage = new MemoryStorage();
  storage.values.set('unrelated-project', 'preserve');
  storage.values.set('just-admin:layout', 'preserve-layout');
  storage.values.set('just-admin:demo:v2', 'preserve-other-version');
  let time = NOW;
  const db = await createDemoDatabase({ storage, now: () => time });
  db.transaction((draft) => {
    draft.items[0].name = 'Changed';
    draft.sessions.push({
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      adminId: 1,
      accessExpiresAt: NOW + DAY,
      refreshExpiresAt: NOW + 2 * DAY,
    });
  });
  const beforeReset = db.read();
  const persisted = storage.getItem(DEMO_STORAGE_KEY);
  time += DAY;
  storage.failWrites = true;
  await expect(db.reset()).rejects.toMatchObject({ code: 'DEMO_STORAGE_FULL' });
  expect(db.read()).toEqual(beforeReset);
  expect(storage.getItem(DEMO_STORAGE_KEY)).toBe(persisted);

  storage.failWrites = false;
  await db.reset();
  expect(db.read().seededAt).toBe(new Date(time).toISOString());
  expect(db.read().sessions).toEqual([]);
  expect(db.read().items[0].name).not.toBe('Changed');
  expect(storage.getItem('unrelated-project')).toBe('preserve');
  expect(storage.getItem('just-admin:layout')).toBe('preserve-layout');
  expect(storage.getItem('just-admin:demo:v2')).toBe('preserve-other-version');
});

test.each([
  ['invalid JSON', () => '{broken'],
  [
    'wrong version',
    (seed: DemoState) => JSON.stringify({ ...seed, version: 2 }),
  ],
  [
    'missing collections',
    (seed: DemoState) =>
      JSON.stringify({ version: 1, seededAt: seed.seededAt }),
  ],
  [
    'invalid enum',
    (seed: DemoState) => {
      seed.admins[0].role = 'unknown' as never;
      return JSON.stringify(seed);
    },
  ],
  [
    'object in an enum field',
    (seed: DemoState) => {
      seed.admins[0].role = { toString: 'not callable' } as never;
      return JSON.stringify(seed);
    },
  ],
  [
    'orphan reference',
    (seed: DemoState) => {
      seed.items[0].categoryId = 999;
      return JSON.stringify(seed);
    },
  ],
  [
    'duplicate ID',
    (seed: DemoState) => {
      seed.items[1].id = seed.items[0].id;
      return JSON.stringify(seed);
    },
  ],
  [
    'private field in a public admin',
    (seed: DemoState) =>
      JSON.stringify({
        ...seed,
        admins: [
          { ...seed.admins[0], password: 'Never restore this' },
          ...seed.admins.slice(1),
        ],
      }),
  ],
] as const)(
  're-seeds a %s snapshot rather than restoring incomplete or foreign data',
  async (_label, corrupt) => {
    const storage = new MemoryStorage();
    storage.values.set(DEMO_STORAGE_KEY, corrupt(await createSeed(NOW)));
    const db = await createDemoDatabase({ storage, now: () => NOW + DAY });
    expect(db.read().seededAt).toBe(new Date(NOW + DAY).toISOString());
    expect(db.read().items).toHaveLength(120);
    expect(storage.writeAttempts).toBe(1);
    expect(storage.getItem(DEMO_STORAGE_KEY)).not.toContain(
      'Never restore this'
    );
  }
);

test('reports initial snapshot persistence failures instead of pretending the demo is ready', async () => {
  const storage = new MemoryStorage();
  storage.failWrites = true;
  await expect(
    createDemoDatabase({ storage, now: () => NOW })
  ).rejects.toMatchObject({ code: 'DEMO_STORAGE_FULL' });
  expect(storage.getItem(DEMO_STORAGE_KEY)).toBeNull();
});

function auditLog(
  id: number,
  createdAt = new Date(NOW).toISOString()
): DemoState['auditLogs'][number] {
  return {
    id,
    actorId: 1,
    actorEmail: 'super@example.com',
    actorName: '최고관리자 예시',
    method: 'PATCH',
    path: '/items/1',
    params: JSON.stringify({ status: 'active' }),
    statusCode: 200,
    ip: '127.0.0.1',
    createdAt,
  };
}

test('preserves sequential changes from two databases sharing storage and refreshes reads without writes', async () => {
  const storage = new MemoryStorage();
  const first = await createDemoDatabase({ storage, now: () => NOW });
  const second = await createDemoDatabase({ storage, now: () => NOW });
  second.transaction((draft) => {
    draft.plans[0].unitPrice = 12345;
    draft.sessions.push({
      accessToken: 'second-tab-access',
      refreshToken: 'second-tab-refresh',
      adminId: 2,
      accessExpiresAt: NOW + DAY,
      refreshExpiresAt: NOW + 2 * DAY,
    });
    draft.auditLogs.push(auditLog(201));
  });
  first.transaction((draft) => {
    draft.items[0].name = 'First tab change';
    draft.auditLogs.push(auditLog(202));
  });
  const writes = storage.writeAttempts;
  expect(second.read()).toEqual(first.read());
  expect(second.read().items[0].name).toBe('First tab change');
  expect(first.read().plans[0].unitPrice).toBe(12345);
  expect(first.read().sessions.map((entry) => entry.accessToken)).toEqual([
    'second-tab-access',
  ]);
  expect(
    first
      .read()
      .auditLogs.slice(-2)
      .map((entry) => entry.id)
  ).toEqual([201, 202]);
  expect(storage.writeAttempts).toBe(writes);
});

test('adopts another database reset and does not revive its old sessions', async () => {
  const storage = new MemoryStorage();
  const first = await createDemoDatabase({ storage, now: () => NOW });
  const second = await createDemoDatabase({ storage, now: () => NOW + DAY });
  first.transaction((draft) => {
    draft.items[0].name = 'Before reset';
    draft.sessions.push({
      accessToken: 'old-tab-access',
      refreshToken: 'old-tab-refresh',
      adminId: 1,
      accessExpiresAt: NOW + DAY,
      refreshExpiresAt: NOW + 2 * DAY,
    });
  });
  await second.reset();
  expect(first.read().seededAt).toBe(new Date(NOW + DAY).toISOString());
  expect(first.read().items[0].name).not.toBe('Before reset');
  first.transaction((draft) => {
    draft.items[1].name = 'After reset';
  });
  expect(second.read().sessions).toEqual([]);
  expect(second.read().items[1].name).toBe('After reset');
});

test('uses a valid snapshot written while asynchronous boot prepares hashes', async () => {
  const storage = new MemoryStorage();
  const external = await createSeed(NOW - DAY);
  external.items[0].name = 'Written during startup';
  const starting = createDemoDatabase({ storage, now: () => NOW });
  storage.values.set(DEMO_STORAGE_KEY, JSON.stringify(external));
  const db = await starting;
  expect(db.read()).toEqual(external);
  expect(storage.writeAttempts).toBe(0);
});

test.each(['read', 'transaction'] as const)(
  'synchronously recovers a corrupt external snapshot through %s at the current clock',
  async (operation) => {
    const storage = new MemoryStorage();
    let time = NOW;
    const db = await createDemoDatabase({ storage, now: () => time });
    db.transaction((draft) => {
      draft.credentials[0].passwordHash = 'a'.repeat(64);
      draft.items[0].name = 'Old mutation';
    });
    storage.values.set(DEMO_STORAGE_KEY, '{broken external snapshot');
    time = Date.parse('2026-12-01T23:59:59.999Z');
    const writes = storage.writeAttempts;
    if (operation === 'read') db.read();
    else db.transaction(() => undefined);
    expect(db.read()).toEqual(await createSeed(time));
    expect(storage.writeAttempts).toBe(writes + 1);
  }
);

test('recovers a removed snapshot and retries failed recovery without advancing the accepted raw pointer', async () => {
  const storage = new MemoryStorage();
  let time = NOW;
  const db = await createDemoDatabase({ storage, now: () => time });
  const validRaw = storage.getItem(DEMO_STORAGE_KEY);
  storage.values.set(DEMO_STORAGE_KEY, '{broken external snapshot');
  storage.failWrites = true;
  expect(() => db.read()).toThrow(DemoStorageError);
  expect(storage.getItem(DEMO_STORAGE_KEY)).toBe('{broken external snapshot');
  storage.failWrites = false;
  time += DAY;
  expect(db.read()).toEqual(await createSeed(time));
  storage.values.delete(DEMO_STORAGE_KEY);
  time += DAY;
  expect(db.read()).toEqual(await createSeed(time));
  expect(storage.getItem(DEMO_STORAGE_KEY)).not.toBe(validRaw);
});

test('wraps storage read failures and never executes a change against an unreadable store', async () => {
  const storage = new MemoryStorage();
  const db = await createDemoDatabase({ storage, now: () => NOW });
  const before = db.read();
  const getItem = vi.spyOn(storage, 'getItem').mockImplementation(() => {
    throw new DOMException('Blocked', 'SecurityError');
  });
  const change = vi.fn();
  try {
    expect(() => db.read()).toThrow(DemoStorageError);
    expect(() => db.transaction(change)).toThrow(DemoStorageError);
    expect(change).not.toHaveBeenCalled();
  } finally {
    getItem.mockRestore();
  }
  expect(db.read()).toEqual(before);
});

test('removes refresh-expired sessions at each commit, including the exact expiry boundary', async () => {
  const storage = new MemoryStorage();
  let time = NOW;
  const db = await createDemoDatabase({ storage, now: () => time });
  db.transaction((draft) => {
    draft.sessions = [
      {
        accessToken: 'past',
        refreshToken: 'past-refresh',
        adminId: 1,
        accessExpiresAt: NOW - DAY,
        refreshExpiresAt: NOW - 1,
      },
      {
        accessToken: 'boundary',
        refreshToken: 'boundary-refresh',
        adminId: 1,
        accessExpiresAt: NOW - DAY,
        refreshExpiresAt: NOW,
      },
      {
        accessToken: 'refreshable',
        refreshToken: 'refreshable-refresh',
        adminId: 1,
        accessExpiresAt: NOW - 1,
        refreshExpiresAt: NOW + 1,
      },
      {
        accessToken: 'future',
        refreshToken: 'future-refresh',
        adminId: 1,
        accessExpiresAt: NOW + DAY,
        refreshExpiresAt: NOW + 2 * DAY,
      },
    ];
  });
  expect(db.read().sessions.map((entry) => entry.accessToken)).toEqual([
    'refreshable',
    'future',
  ]);
  time += 1;
  db.transaction(() => undefined);
  expect(db.read().sessions.map((entry) => entry.accessToken)).toEqual([
    'future',
  ]);
});

test('keeps the newest 1000 audit logs by timestamp and ID and preserves alternating tab appends at the cap', async () => {
  const storage = new MemoryStorage();
  const first = await createDemoDatabase({ storage, now: () => NOW });
  const second = await createDemoDatabase({ storage, now: () => NOW });
  first.transaction((draft) => {
    draft.auditLogs = Array.from({ length: 1001 }, (_, index) =>
      auditLog(index + 1)
    ).reverse();
    draft.auditLogs.push(auditLog(9999, new Date(NOW - DAY).toISOString()));
  });
  const retained = first.read().auditLogs;
  expect(retained).toHaveLength(1000);
  expect(retained.some((entry) => entry.id === 1 || entry.id === 9999)).toBe(
    false
  );
  expect(Math.min(...retained.map((entry) => entry.id))).toBe(2);
  for (let offset = 1; offset <= 4; offset += 1) {
    const db = offset % 2 ? second : first;
    db.transaction((draft) => {
      const nextId = Math.max(...draft.auditLogs.map((entry) => entry.id)) + 1;
      draft.auditLogs.push(auditLog(nextId));
    });
    const logs = db.read().auditLogs;
    expect(logs).toHaveLength(1000);
    expect(new Set(logs.map((entry) => entry.id)).size).toBe(1000);
    expect(Math.max(...logs.map((entry) => entry.id))).toBe(1001 + offset);
  }
  expect(first.read()).toEqual(second.read());
});

test('rolls back retention cleanup as well as the business change when committing fails', async () => {
  const storage = new MemoryStorage();
  const legacy = await createSeed(NOW);
  legacy.auditLogs = Array.from({ length: 1002 }, (_, index) =>
    auditLog(index + 1)
  );
  legacy.sessions = [
    {
      accessToken: 'expired',
      refreshToken: 'expired-refresh',
      adminId: 1,
      accessExpiresAt: NOW - DAY,
      refreshExpiresAt: NOW,
    },
  ];
  const raw = JSON.stringify(legacy);
  storage.values.set(DEMO_STORAGE_KEY, raw);
  const db = await createDemoDatabase({ storage, now: () => NOW });
  storage.failWrites = true;
  expect(() =>
    db.transaction((draft) => {
      draft.items[0].name = 'Never saved';
    })
  ).toThrow(DemoStorageError);
  expect(db.read()).toEqual(legacy);
  expect(storage.getItem(DEMO_STORAGE_KEY)).toBe(raw);
  storage.failWrites = false;
  db.transaction((draft) => {
    draft.items[0].name = 'Saved';
  });
  expect(db.read().sessions).toEqual([]);
  expect(db.read().auditLogs).toHaveLength(1000);
  expect(db.read().items[0].name).toBe('Saved');
});

test('a failed tab transaction retains the other tab latest valid commit', async () => {
  const storage = new MemoryStorage();
  const first = await createDemoDatabase({ storage, now: () => NOW });
  const second = await createDemoDatabase({ storage, now: () => NOW });
  second.transaction((draft) => {
    draft.items[0].name = 'Other tab saved';
  });
  const raw = storage.getItem(DEMO_STORAGE_KEY);
  storage.failWrites = true;
  expect(() =>
    first.transaction((draft) => {
      draft.items[1].name = 'Failed local change';
    })
  ).toThrow(DemoStorageError);
  expect(first.read().items[0].name).toBe('Other tab saved');
  expect(first.read().items[1].name).not.toBe('Failed local change');
  expect(storage.getItem(DEMO_STORAGE_KEY)).toBe(raw);
});
