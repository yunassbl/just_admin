import { webcrypto } from 'node:crypto';
import { TextEncoder } from 'node:util';
import { verifyPassword } from './credentials';
import { isValidPassword } from '../shared/validation';
import { validateCategory } from '../shared/categories';
import { validatePlan } from '../shared/plans';
import {
  createSeed,
  createSeedSnapshot,
  DEMO_ACCOUNTS,
  DEMO_PASSWORD,
} from './seed';

const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
const originalEncoder = Object.getOwnPropertyDescriptor(
  globalThis,
  'TextEncoder'
);
const NOW = Date.parse('2026-11-03T03:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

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

test('reproduces all synthetic data and salts with an injected reference time', async () => {
  const first = await createSeed(NOW);
  expect(await createSeed(NOW)).toEqual(first);
  expect(first.seededAt).toBe('2026-11-03T03:00:00.000Z');
  expect({
    items: first.items.length,
    categories: first.categories.length,
    plans: first.plans.length,
    posts: first.posts.length,
    admins: first.admins.length,
    logs: first.auditLogs.length,
  }).toEqual({
    items: 120,
    categories: 8,
    plans: 6,
    posts: 12,
    admins: 8,
    logs: 200,
  });

  const later = await createSeed(NOW + DAY);
  expect(
    Date.parse(later.items[0].createdAt) - Date.parse(first.items[0].createdAt)
  ).toBe(DAY);
  expect(later.items.map((item) => item.amount)).toEqual(
    first.items.map((item) => item.amount)
  );
  expect(later.seededAt).not.toBe(first.seededAt);
});

test('seeds items within the last 90 days with activity in the last seven days', async () => {
  const { items } = await createSeed(NOW);
  const createdTimes = items.map((item) => Date.parse(item.createdAt));
  expect(
    createdTimes.every((time) => time > NOW - 90 * DAY && time <= NOW)
  ).toBe(true);
  expect(createdTimes.some((time) => time > NOW - 7 * DAY)).toBe(true);
});

test('contains useful state distributions, valid references, and recent audit data', async () => {
  const seed = await createSeed(NOW);
  expect(new Set(seed.items.map((item) => item.id)).size).toBe(120);
  expect(new Set(seed.items.map((item) => item.code)).size).toBe(120);
  for (const status of ['active', 'pending', 'paused', 'closed']) {
    expect(seed.items.filter((item) => item.status === status)).toHaveLength(
      30
    );
  }
  for (const state of ['scheduled', 'live', 'ended', 'paused']) {
    expect(seed.posts.filter((post) => post.state === state)).toHaveLength(3);
  }
  const imagePosts = seed.posts.filter((post) => post.type === 'image');
  expect(imagePosts).toHaveLength(1);
  const [imagePost] = imagePosts;
  const postImage = seed.uploads.find(
    (upload) => upload.id === imagePost.imageUploadId
  )!;
  expect(imagePost.body).toBe('');
  expect(postImage).toMatchObject({
    mimeType: 'image/png',
    purpose: 'post-image',
    ownerId: imagePost.createdBy.id,
  });
  expect(
    seed.attachments.some((attachment) => attachment.uploadId === postImage.id)
  ).toBe(false);
  expect(seed.nextUploadId).toBe(postImage.id + 1);
  const bytes = Buffer.from(postImage.dataUrl.split(',')[1], 'base64');
  expect(bytes).toHaveLength(postImage.size);
  expect(bytes.readUInt32BE(16)).toBe(64);
  expect(bytes.readUInt32BE(20)).toBe(64);
  seed.posts.forEach((post) => {
    const calculated =
      NOW >= Date.parse(post.endAt)
        ? 'ended'
        : !post.isActive
        ? 'paused'
        : NOW < Date.parse(post.startAt)
        ? 'scheduled'
        : 'live';
    expect(post.state).toBe(calculated);
  });
  expect(
    seed.items.every((item) =>
      seed.categories.some((category) => category.id === item.categoryId)
    )
  ).toBe(true);
  expect(seed.items.some((item) => item.usage > item.limit)).toBe(true);
  expect(
    seed.auditLogs.every(
      (log) =>
        Date.parse(log.createdAt) >= NOW - 14 * DAY &&
        Date.parse(log.createdAt) <= NOW
    )
  ).toBe(true);
  expect(
    seed.auditLogs.some((log) => log.actorId === null && log.statusCode === 401)
  ).toBe(true);
  seed.auditLogs.forEach((log) => {
    const actor = seed.admins.find((admin) => admin.id === log.actorId);
    const credential = seed.credentials.find(
      (entry) => entry.adminId === log.actorId
    );
    if (log.method === 'PATCH' && credential?.mustChangePassword) {
      expect(log).toMatchObject({
        statusCode: 403,
        errorCode: 'PASSWORD_CHANGE_REQUIRED',
      });
    } else if (log.method === 'PATCH' && actor?.role === 'manager') {
      expect(log).toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });
    } else if (log.statusCode === 401) {
      expect(log).toMatchObject({
        actorId: null,
        errorCode: 'INVALID_CREDENTIALS',
      });
    } else {
      expect(log.statusCode).toBeLessThan(400);
      expect(log).not.toHaveProperty('errorCode');
    }
  });
});

test('every seeded category and plan is valid for its editing form', async () => {
  const seed = await createSeed(NOW);
  expect(new Set(seed.categories.map((category) => category.code)).size).toBe(
    8
  );
  seed.categories.forEach((category) => {
    expect(validateCategory(category)).toEqual({});
  });
  seed.plans.forEach((plan) => {
    expect(validatePlan(plan)).toEqual({});
  });
});

test('seeds write operations and both login/logout histories without read audit entries', async () => {
  const { auditLogs } = await createSeed(NOW);
  expect(auditLogs).toHaveLength(200);
  expect(
    auditLogs.every((log) =>
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(log.method)
    )
  ).toBe(true);
  expect(
    auditLogs.some(
      (log) => log.path === '/auth/login' && log.statusCode === 200
    )
  ).toBe(true);
  expect(
    auditLogs.some(
      (log) =>
        log.path === '/auth/login' &&
        log.statusCode === 401 &&
        log.actorId === null
    )
  ).toBe(true);
  expect(
    auditLogs.some(
      (log) =>
        log.path === '/auth/logout' &&
        log.method === 'POST' &&
        log.statusCode === 204
    )
  ).toBe(true);
  expect(
    auditLogs.some(
      (log) =>
        log.path === '/me/password' &&
        log.method === 'PUT' &&
        log.statusCode === 204
    )
  ).toBe(true);
  const pendingPasswordLogout = auditLogs.find(
    (log) => log.actorId === 4 && log.path === '/auth/logout'
  );
  expect(pendingPasswordLogout?.statusCode).toBe(204);
});

test('keeps credential material separate and stores no plaintext passwords or secrets in logs', async () => {
  const seed = await createSeed(NOW);
  expect(isValidPassword(DEMO_PASSWORD)).toBe(true);
  expect(JSON.stringify(seed)).not.toContain(DEMO_PASSWORD);
  expect(seed.sessions).toEqual([]);
  expect(
    new Set(seed.credentials.map((credential) => credential.salt)).size
  ).toBe(8);
  expect(
    new Set(seed.credentials.map((credential) => credential.passwordHash)).size
  ).toBe(8);
  expect(
    seed.admins.every(
      (admin) =>
        !('password' in admin) &&
        !('salt' in admin) &&
        !('passwordHash' in admin) &&
        !('mustChangePassword' in admin)
    )
  ).toBe(true);
  for (const account of DEMO_ACCOUNTS) {
    const credential = seed.credentials.find(
      (entry) => entry.adminId === account.id
    )!;
    expect(await verifyPassword(DEMO_PASSWORD, credential)).toBe(true);
  }
  expect(seed.admins.some((admin) => admin.status === 'inactive')).toBe(true);
  expect(
    seed.credentials.some((credential) => credential.mustChangePassword)
  ).toBe(true);
  const secretKeys = new Set([
    'password',
    'currentpassword',
    'newpassword',
    'otp',
    'authorization',
    'cookie',
    'accesstoken',
    'refreshtoken',
  ]);
  const assertNoSecrets = (value: unknown) => {
    if (typeof value === 'string') {
      expect(value).not.toContain(DEMO_PASSWORD);
      expect(value).not.toMatch(/^data:/i);
    } else if (value && typeof value === 'object') {
      Object.entries(value).forEach(([key, nested]) => {
        expect(secretKeys.has(key.toLowerCase())).toBe(false);
        assertNoSecrets(nested);
      });
    }
  };
  seed.auditLogs.forEach((log) =>
    assertNoSecrets(log.params === null ? null : JSON.parse(log.params))
  );
});

test('rejects an invalid reference clock', async () => {
  await expect(createSeed(Number.NaN)).rejects.toThrow(TypeError);
});

test('rebuilds the complete seed synchronously at a new clock using pristine prepared hashes', async () => {
  const prepared = await createSeed(NOW);
  const original = JSON.stringify(prepared.credentials);
  const later = Date.parse('2026-12-01T23:59:59.999Z');
  const recovered = createSeedSnapshot(later, prepared.credentials);
  expect(recovered).toEqual(await createSeed(later));
  expect(JSON.stringify(prepared.credentials)).toBe(original);
  recovered.credentials[0].passwordHash = 'a'.repeat(64);
  expect(JSON.stringify(prepared.credentials)).toBe(original);
  expect(() => createSeedSnapshot(later, [])).toThrow(TypeError);
});
