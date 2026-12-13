import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import {
  encodeCsv,
  EXPORT_DELAY_MS,
  EXPORT_JOB_TTL_MS,
  EXPORT_JOB_HANDOFF_GRACE_MS,
  exportFileName,
  ITEM_EXPORT_HEADERS,
  MAX_EXPORT_JOBS_PER_OWNER,
} from '../shared/exports';
import {
  createDemoDatabase,
  DEMO_STORAGE_KEY,
  DemoExportLimitError,
} from './db';
import type { DemoExportJob, DemoState } from './models';
import { createSeed } from './seed';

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
function job(
  id: number,
  ownerId = 1,
  status: DemoExportJob['status'] = 'PENDING',
  created = NOW
): DemoExportJob {
  const downloadName = exportFileName(created);
  return {
    id,
    ownerId,
    resource: 'items',
    status,
    createdAt: new Date(created).toISOString(),
    readyAt: new Date(created + EXPORT_DELAY_MS).toISOString(),
    downloadName,
    fileName: status === 'SUCCESS' ? downloadName : null,
    snapshot: status === 'PENDING' ? [[...ITEM_EXPORT_HEADERS]] : null,
    csv: status === 'SUCCESS' ? encodeCsv([ITEM_EXPORT_HEADERS]) : null,
  };
}
async function fixture(jobs: DemoExportJob[] = []) {
  const seed = await createSeed(NOW);
  seed.exports = jobs;
  seed.nextExportId = Math.max(0, ...jobs.map((entry) => entry.id)) + 1;
  let raw = JSON.stringify(seed);
  let writes = 0;
  let full = false;
  let clock = NOW;
  const storage = {
    getItem: (key: string) => {
      expect(key).toBe(DEMO_STORAGE_KEY);
      return raw;
    },
    setItem: (key: string, value: string) => {
      expect(key).toBe(DEMO_STORAGE_KEY);
      writes += 1;
      if (full) throw new Error('quota');
      raw = value;
    },
  };
  const db = await createDemoDatabase({ storage, now: () => clock });
  return {
    db,
    storage,
    seed,
    raw: () => raw,
    writes: () => writes,
    full: (value = true) => {
      full = value;
    },
    advance: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
  };
}
function addJob(draft: DemoState, created = NOW, ownerId = 1) {
  const id = draft.nextExportId++;
  draft.exports.push(job(id, ownerId, 'PENDING', created));
  draft.auditLogs.push({
    ...draft.auditLogs[draft.auditLogs.length - 1],
    id: draft.auditLogs[draft.auditLogs.length - 1].id + 1,
    method: 'POST',
    path: '/exports',
    params: JSON.stringify({ id }),
    createdAt: new Date(created).toISOString(),
    statusCode: 202,
  });
  return id;
}

test('expires all job states at the 24-hour boundary on boot in one write without changing counters or schema', async () => {
  const expiredTerminal = job(2, 2, 'SUCCESS', NOW - EXPORT_JOB_TTL_MS - 1);
  expiredTerminal.readyAt = new Date(NOW).toISOString();
  const page = await fixture([
    job(1, 1, 'PENDING', NOW - EXPORT_JOB_TTL_MS),
    expiredTerminal,
    job(3, 2, 'FAILURE', NOW - EXPORT_JOB_TTL_MS + 1),
    job(4, 1, 'PENDING', NOW - EXPORT_JOB_TTL_MS + 1),
  ]);
  expect(EXPORT_JOB_TTL_MS).toBe(86_400_000);
  expect(MAX_EXPORT_JOBS_PER_OWNER).toBe(20);
  expect(page.writes()).toBe(1);
  expect(page.db.read().exports.map((entry) => entry.id)).toEqual([3, 4]);
  expect(page.db.read().nextExportId).toBe(5);
  expect(page.db.read().seededAt).toBe(page.seed.seededAt);
  expect(Object.keys(page.db.read())).toEqual(Object.keys(page.seed));
  const again = await createDemoDatabase({
    storage: page.storage,
    now: () => NOW,
  });
  expect(again.read()).toEqual(page.db.read());
  expect(page.writes()).toBe(1);
});

test('caps each owner independently by removing oldest completed or failed jobs and preserving every fresh pending job', async () => {
  const pending = Array.from({ length: 12 }, (_, i) =>
    job(i + 1, 1, 'PENDING', NOW - 10_000 - i)
  );
  const completed = Array.from({ length: 10 }, (_, i) =>
    job(
      i + 13,
      1,
      i % 2 ? 'FAILURE' : 'SUCCESS',
      NOW - EXPORT_JOB_HANDOFF_GRACE_MS - EXPORT_DELAY_MS - i
    )
  );
  const otherOwner = Array.from({ length: 20 }, (_, i) =>
    job(i + 23, 2, 'SUCCESS')
  );
  const page = await fixture([...pending, ...completed, ...otherOwner]);
  const saved = page.db.read();
  expect(saved.exports.filter((entry) => entry.ownerId === 1)).toHaveLength(20);
  expect(saved.exports.filter((entry) => entry.ownerId === 2)).toEqual(
    otherOwner
  );
  expect(saved.exports.filter((entry) => entry.status === 'PENDING')).toEqual(
    pending
  );
  expect(
    saved.exports.some((entry) => entry.id === 21 || entry.id === 22)
  ).toBe(false);
  expect(saved.nextExportId).toBe(43);
});

test('uses IDs to break tied timestamps and keeps the newest twenty completed jobs', async () => {
  const page = await fixture(
    Array.from({ length: 22 }, (_, i) =>
      job(
        i + 1,
        1,
        'SUCCESS',
        NOW - EXPORT_JOB_HANDOFF_GRACE_MS - EXPORT_DELAY_MS
      )
    )
  );
  expect(page.db.read().exports.map((entry) => entry.id)).toEqual(
    Array.from({ length: 20 }, (_, i) => i + 3)
  );
  expect(page.db.read().nextExportId).toBe(23);
});

test('rejects creation when twenty recent pending jobs fill the owner slots without changing any state or storage', async () => {
  const jobs = [
    ...Array.from({ length: 20 }, (_, i) => job(i + 1)),
    ...Array.from({ length: 20 }, (_, i) => job(i + 21, 2, 'SUCCESS')),
  ];
  const page = await fixture(jobs);
  const before = page.db.read();
  const raw = page.raw();
  const writes = page.writes();
  expect(() => page.db.transaction((draft) => addJob(draft))).toThrow(
    DemoExportLimitError
  );
  try {
    page.db.transaction((draft) => addJob(draft));
  } catch (error) {
    expect(error).toMatchObject({ status: 429, code: 'EXPORT_LIMIT_REACHED' });
  }
  expect(page.db.read()).toEqual(before);
  expect(page.raw()).toBe(raw);
  expect(page.writes()).toBe(writes);
  page.advance(EXPORT_JOB_TTL_MS);
  const id = page.db.transaction((draft) => addJob(draft, page.now()));
  expect(id).toBe(41);
  expect(page.db.read().exports.map((entry) => entry.id)).toEqual([41]);
  expect(page.db.read().nextExportId).toBe(42);
});

test('creation evicts an older completed job, preserves the newly created pending job and does not affect another owner', async () => {
  const page = await fixture([
    ...Array.from({ length: 19 }, (_, i) => job(i + 1)),
    job(20, 1, 'SUCCESS', NOW - EXPORT_JOB_HANDOFF_GRACE_MS - EXPORT_DELAY_MS),
    ...Array.from({ length: 20 }, (_, i) => job(i + 21, 2)),
  ]);
  const otherOwner = page.db
    .read()
    .exports.filter((entry) => entry.ownerId === 2);
  const id = page.db.transaction((draft) => addJob(draft));
  expect(id).toBe(41);
  expect(
    page.db
      .read()
      .exports.filter((entry) => entry.ownerId === 1)
      .map((entry) => entry.id)
  ).toEqual([...Array.from({ length: 19 }, (_, i) => i + 1), 41]);
  expect(page.db.read().exports.filter((entry) => entry.ownerId === 2)).toEqual(
    otherOwner
  );
});

test('quota failure rolls back retention, creation, audit and ID together and retry commits exactly once', async () => {
  const page = await fixture([
    ...Array.from({ length: 19 }, (_, i) => job(i + 1)),
    job(20, 1, 'SUCCESS', NOW - EXPORT_JOB_HANDOFF_GRACE_MS - EXPORT_DELAY_MS),
  ]);
  const before = page.db.read();
  const raw = page.raw();
  const writes = page.writes();
  page.full();
  expect(() => page.db.transaction((draft) => addJob(draft))).toThrow(
    expect.objectContaining({ code: 'DEMO_STORAGE_FULL' })
  );
  expect(page.writes() - writes).toBe(1);
  expect(page.db.read()).toEqual(before);
  expect(page.raw()).toBe(raw);
  page.full(false);
  expect(page.db.transaction((draft) => addJob(draft))).toBe(21);
  expect(page.db.read().exports.map((entry) => entry.id)).toEqual([
    ...Array.from({ length: 19 }, (_, i) => i + 1),
    21,
  ]);
  expect(page.db.read().nextExportId).toBe(22);
  expect(page.db.read().auditLogs).toHaveLength(before.auditLogs.length + 1);
  expect(page.writes() - writes).toBe(2);
});

test('expires abandoned pending jobs on the next commit while preserving their IDs as permanently consumed', async () => {
  const page = await fixture([job(1)]);
  page.advance(EXPORT_JOB_TTL_MS);
  const writes = page.writes();
  page.db.transaction((draft) => {
    draft.items[0].name = 'Saved';
  });
  expect(page.db.read().exports).toEqual([]);
  expect(page.db.read().nextExportId).toBe(2);
  expect(page.writes() - writes).toBe(1);
  expect(page.db.transaction((draft) => addJob(draft, page.now()))).toBe(2);
});

test('boot quota failures leave the existing snapshot untouched for a later cleanup retry', async () => {
  const seed = await createSeed(NOW);
  seed.exports = [job(1, 1, 'PENDING', NOW - EXPORT_JOB_TTL_MS)];
  seed.nextExportId = 2;
  let raw = JSON.stringify(seed);
  const before = raw;
  let full = true;
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      if (full) throw new Error('quota');
      raw = value;
    },
  };
  await expect(
    createDemoDatabase({ storage, now: () => NOW })
  ).rejects.toMatchObject({ code: 'DEMO_STORAGE_FULL', status: 507 });
  expect(raw).toBe(before);
  full = false;
  const restored = await createDemoDatabase({ storage, now: () => NOW });
  expect(restored.read().exports).toEqual([]);
  expect(restored.read().nextExportId).toBe(2);
});

test('accepts existing snapshots with more than twenty fresh pending jobs without reseeding or deleting active work', async () => {
  const jobs = Array.from({ length: 25 }, (_, i) => job(i + 1));
  const page = await fixture(jobs);
  expect(page.writes()).toBe(0);
  expect(page.db.read().exports).toEqual(jobs);
  expect(page.db.read().seededAt).toBe(page.seed.seededAt);
  page.db.transaction((draft) => {
    draft.items[0].name = 'Unrelated saved change';
  });
  expect(page.db.read().exports).toEqual(jobs);
  const before = page.db.read();
  expect(() => page.db.transaction((draft) => addJob(draft))).toThrow(
    DemoExportLimitError
  );
  expect(page.db.read()).toEqual(before);
  page.db.transaction((draft) => {
    const entry = draft.exports[0];
    entry.status = 'SUCCESS';
    entry.fileName = entry.downloadName;
    entry.csv = encodeCsv(entry.snapshot!);
    entry.snapshot = null;
    entry.readyAt = new Date(NOW).toISOString();
  });
  expect(page.db.read().exports.find((entry) => entry.id === 1)?.status).toBe(
    'SUCCESS'
  );
  expect(
    page.db.read().exports.filter((entry) => entry.status === 'PENDING')
  ).toHaveLength(24);
  expect(page.db.read().nextExportId).toBe(26);
});

test('terminal handoff grace expires at exactly sixty seconds without consuming rejected IDs', async () => {
  const terminal = job(20, 1, 'SUCCESS', NOW - 3600000);
  terminal.readyAt = new Date(
    NOW - EXPORT_JOB_HANDOFF_GRACE_MS + 1
  ).toISOString();
  const page = await fixture([
    ...Array.from({ length: 19 }, (_, i) => job(i + 1)),
    terminal,
  ]);
  expect(EXPORT_JOB_HANDOFF_GRACE_MS).toBe(60_000);
  const before = page.db.read();
  const raw = page.raw();
  const writes = page.writes();
  expect(() => page.db.transaction((draft) => addJob(draft))).toThrow(
    DemoExportLimitError
  );
  expect(page.db.read()).toEqual(before);
  expect(page.raw()).toBe(raw);
  expect(page.writes()).toBe(writes);
  page.advance(1);
  expect(page.db.transaction((draft) => addJob(draft, page.now()))).toBe(21);
  expect(page.db.read().exports.some((entry) => entry.id === 20)).toBe(false);
  expect(page.db.read().nextExportId).toBe(22);
});

test.each(['SUCCESS', 'FAILURE'] as const)(
  'another creation cannot evict a fresh %s handoff even through another DB instance',
  async (status) => {
    const terminal = job(20, 1, status, NOW - 3600000);
    terminal.readyAt = new Date(NOW).toISOString();
    const page = await fixture([
      ...Array.from({ length: 19 }, (_, i) => job(i + 1)),
      terminal,
    ]);
    const other = await createDemoDatabase({
      storage: page.storage,
      now: page.now,
    });
    other.transaction((draft) => {
      draft.items[0].name = 'Other request';
    });
    const before = other.read();
    expect(() => other.transaction((draft) => addJob(draft))).toThrow(
      DemoExportLimitError
    );
    expect(other.read()).toEqual(before);
    expect(page.db.read().exports.find((entry) => entry.id === 20)).toEqual(
      terminal
    );
    page.advance(EXPORT_JOB_HANDOFF_GRACE_MS);
    expect(other.transaction((draft) => addJob(draft, page.now()))).toBe(21);
    expect(page.db.read().exports.some((entry) => entry.id === 20)).toBe(false);
    expect(page.db.read().exports.some((entry) => entry.id === 21)).toBe(true);
  }
);

test('prunes an older eligible terminal job before a recent handoff during boot cleanup', async () => {
  const recent = job(21, 1, 'SUCCESS', NOW - 10 * 3600000);
  recent.readyAt = new Date(NOW).toISOString();
  const older = job(19, 1, 'SUCCESS', NOW - 9 * 3600000);
  const newer = job(20, 1, 'FAILURE', NOW - 8 * 3600000);
  const pending = Array.from({ length: 18 }, (_, i) => job(i + 1));
  const page = await fixture([...pending, older, newer, recent]);
  expect(page.db.read().exports).toEqual([...pending, newer, recent]);
  expect(page.db.read().nextExportId).toBe(22);
  expect(page.writes()).toBe(1);
});

test('twenty abandoned pending jobs release a slot for a new job without reusing an ID', async () => {
  const old = Array.from({ length: 20 }, (_, i) =>
    job(i + 1, 1, 'PENDING', NOW - 3600000)
  );
  const page = await fixture(old);
  expect(page.writes()).toBe(0);
  expect(page.db.transaction((draft) => addJob(draft))).toBe(21);
  expect(page.db.read().exports.map((entry) => entry.id)).toEqual(
    Array.from({ length: 20 }, (_, i) => i + 2)
  );
  expect(page.db.read().nextExportId).toBe(22);
});

test('eligible completed work is pruned before even older abandoned pending work', async () => {
  const pending = Array.from({ length: 19 }, (_, i) =>
    job(i + 1, 1, 'PENDING', NOW - 3 * 3600000)
  );
  const terminal = job(20, 1, 'FAILURE', NOW - 2 * 3600000);
  const page = await fixture([...pending, terminal]);
  expect(page.db.transaction((draft) => addJob(draft))).toBe(21);
  expect(page.db.read().exports.map((entry) => entry.id)).toEqual([
    ...pending.map((entry) => entry.id),
    21,
  ]);
});

test('pending eviction begins exactly sixty seconds after readiness while fresh work stays protected', async () => {
  const page = await fixture(Array.from({ length: 20 }, (_, i) => job(i + 1)));
  page.advance(EXPORT_DELAY_MS + EXPORT_JOB_HANDOFF_GRACE_MS - 1);
  const before = page.db.read();
  const raw = page.raw();
  expect(() =>
    page.db.transaction((draft) => addJob(draft, page.now()))
  ).toThrow(DemoExportLimitError);
  expect(page.db.read()).toEqual(before);
  expect(page.raw()).toBe(raw);
  page.advance(1);
  expect(page.db.transaction((draft) => addJob(draft, page.now()))).toBe(21);
  expect(page.db.read().exports.map((entry) => entry.id)).toEqual(
    Array.from({ length: 20 }, (_, i) => i + 2)
  );
});

test('pending eviction and new job persistence roll back together when quota is full', async () => {
  const page = await fixture(
    Array.from({ length: 20 }, (_, i) =>
      job(i + 1, 1, 'PENDING', NOW - 3600000)
    )
  );
  const before = page.db.read();
  const raw = page.raw();
  const writes = page.writes();
  page.full();
  expect(() => page.db.transaction((draft) => addJob(draft))).toThrow(
    expect.objectContaining({ code: 'DEMO_STORAGE_FULL' })
  );
  expect(page.db.read()).toEqual(before);
  expect(page.raw()).toBe(raw);
  expect(page.writes() - writes).toBe(1);
  page.full(false);
  expect(page.db.transaction((draft) => addJob(draft))).toBe(21);
  expect(page.db.read().nextExportId).toBe(22);
  expect(page.db.read().exports.some((entry) => entry.id === 1)).toBe(false);
  expect(page.db.read().auditLogs).toHaveLength(before.auditLogs.length + 1);
});

test('boot trims legacy abandoned pending excess without reseeding or resetting the counter', async () => {
  const page = await fixture(
    Array.from({ length: 25 }, (_, i) =>
      job(i + 1, 1, 'PENDING', NOW - 3600000)
    )
  );
  expect(page.writes()).toBe(1);
  expect(page.db.read().exports.map((entry) => entry.id)).toEqual(
    Array.from({ length: 20 }, (_, i) => i + 6)
  );
  expect(page.db.read().seededAt).toBe(page.seed.seededAt);
  expect(page.db.read().nextExportId).toBe(26);
  expect(page.db.transaction((draft) => addJob(draft))).toBe(26);
  expect(page.db.read().nextExportId).toBe(27);
});
