import { vi } from 'vitest';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import type { AuthTokens, DataResponse, Post, Upload } from '../api/contracts';
import { bytesToDataUrl, DemoUploadInput } from '../shared/uploads';
import { createDemoApi, DemoRequest, DemoResponse } from './api';
import { createDemoDatabase, DEMO_STORAGE_KEY } from './db';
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
const NOW = Date.parse('2026-11-13T03:00:00.000Z');
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const JPEG = new Uint8Array([255, 216, 255]);
const PDF = new Uint8Array([37, 80, 68, 70, 45]);
const WEBP = new Uint8Array([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80]);
function data<T>(response: DemoResponse): T {
  return (response.body as DataResponse<T>).data;
}
function code(response: DemoResponse) {
  return (response.body as { error: { code: string } }).error.code;
}
function input(
  purpose: unknown = 'item-attachment',
  bytes = PNG,
  mimeType = 'image/png'
): DemoUploadInput {
  return {
    purpose,
    file: {
      name: ' example.png ',
      size: bytes.length,
      mimeType,
      arrayBuffer: async () => bytes.buffer,
    },
  };
}
function deferred() {
  let release: () => void = () => undefined;
  let enter: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    started,
    release,
    wait: async () => {
      enter();
      await pending;
    },
  };
}
async function fixture() {
  let raw: string | null = null;
  let full = false;
  let writes = 0;
  let clock = NOW;
  let sequence = 0;
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      writes += 1;
      if (full) throw new Error('quota');
      raw = value;
    },
  };
  const db = await createDemoDatabase({ storage, now: () => clock });
  const api = createDemoApi(db, {
    now: () => clock,
    token: () => `upload-token-${++sequence}`,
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
  return {
    db,
    api,
    storage,
    send,
    login,
    tokens,
    writes: () => writes,
    raw: () => raw,
    full: () => {
      full = true;
    },
    advance: () => {
      clock += 16 * 60 * 1000;
    },
  };
}

test.each([
  ['item-attachment', PNG, 'image/png'],
  ['item-attachment', JPEG, 'image/jpeg'],
  ['item-attachment', PDF, 'application/pdf'],
  ['post-image', PNG, 'image/png'],
  ['post-image', JPEG, 'image/jpeg'],
  ['post-image', WEBP, 'image/webp'],
] as const)(
  'uploads allowed %s %s files using one atomic snapshot with metadata-only audit',
  async (purpose, bytes, mimeType) => {
    const page = await fixture();
    const before = page.db.read();
    const writes = page.writes();
    const response = await page.send({
      method: 'POST',
      path: '/uploads',
      upload: async () => input(purpose, bytes, mimeType),
    });
    expect(response.status).toBe(201);
    const upload = data<Upload>(response);
    expect(upload).toEqual({
      id: before.nextUploadId,
      name: 'example.png',
      size: bytes.length,
      mimeType,
      purpose,
      ownerId: 1,
      createdAt: new Date(NOW).toISOString(),
      url: bytesToDataUrl(bytes, mimeType),
    });
    expect(upload).not.toHaveProperty('dataUrl');
    expect(page.writes() - writes).toBe(1);
    const saved = page.db.read();
    expect(saved.nextUploadId).toBe(before.nextUploadId + 1);
    expect(saved.uploads[before.uploads.length]).toEqual({
      ...upload,
      url: undefined,
      dataUrl: upload.url,
    });
    expect(saved.auditLogs).toHaveLength(before.auditLogs.length + 1);
    expect(saved.auditLogs[saved.auditLogs.length - 1]).toMatchObject({
      actorId: 1,
      path: '/uploads',
      statusCode: 201,
      params: JSON.stringify({
        name: ' example.png ',
        size: bytes.length,
        mimeType,
        purpose,
        id: upload.id,
      }),
    });
    expect(saved.auditLogs[saved.auditLogs.length - 1].params).not.toMatch(
      /base64|arrayBuffer|dataUrl/
    );
    expect(saved.items).toEqual(before.items);
    expect(saved.attachments).toEqual(before.attachments);
  }
);

test.each([
  ['super', 'item-attachment', 201],
  ['super', 'post-image', 201],
  ['admin', 'item-attachment', 201],
  ['admin', 'post-image', 201],
  ['manager', 'item-attachment', 403],
  ['manager', 'post-image', 403],
] as const)(
  'enforces %s %s upload permission before reading file bytes',
  async (role, purpose, expected) => {
    const page = await fixture();
    const tokens = await page.login(role);
    const upload = input(purpose);
    const read = vi.fn(upload.file!.arrayBuffer);
    upload.file!.arrayBuffer = read;
    const response = await page.send(
      { method: 'POST', path: '/uploads', upload: async () => upload },
      tokens.accessToken
    );
    expect(response.status).toBe(expected);
    expect(read).toHaveBeenCalledTimes(expected === 201 ? 1 : 0);
  }
);

test('authenticates and captures account state before awaiting multipart parsing', async () => {
  const page = await fixture();
  const parse = vi.fn(async () => input());
  expect(
    (await page.api.handle({ method: 'POST', path: '/uploads', upload: parse }))
      .status
  ).toBe(401);
  expect(parse).not.toHaveBeenCalled();
  page.db.transaction((draft) => {
    draft.credentials[0].mustChangePassword = true;
  });
  expect(
    (await page.send({ method: 'POST', path: '/uploads', upload: parse }))
      .status
  ).toBe(403);
  expect(parse).not.toHaveBeenCalled();
});

test.each([
  ['missing multipart', undefined, 422, 'VALIDATION_FAILED'],
  [
    'parser failure',
    async (): Promise<DemoUploadInput> => {
      throw new Error('bad multipart');
    },
    422,
    'VALIDATION_FAILED',
  ],
  ['unknown purpose', async () => input('unknown'), 422, 'VALIDATION_FAILED'],
  [
    'extra multipart field',
    async (): Promise<DemoUploadInput> => ({
      ...input(),
      fields: { url: '허용되지 않는 항목입니다.' },
    }),
    422,
    'VALIDATION_FAILED',
  ],
  [
    'oversize attachment',
    async (): Promise<DemoUploadInput> => ({
      ...input(),
      file: { ...input().file!, size: 1_000_001 },
    }),
    413,
    'FILE_TOO_LARGE',
  ],
  [
    'oversize image',
    async (): Promise<DemoUploadInput> => ({
      ...input('post-image'),
      file: { ...input().file!, size: 500_001 },
    }),
    413,
    'FILE_TOO_LARGE',
  ],
  [
    'unsupported MIME',
    async () => input('item-attachment', PNG, 'image/svg+xml'),
    415,
    'UNSUPPORTED_FILE_TYPE',
  ],
  [
    'mismatched signature',
    async () => input('item-attachment', PDF, 'image/png'),
    415,
    'UNSUPPORTED_FILE_TYPE',
  ],
  [
    'truncated signature',
    async () => input('item-attachment', PNG.slice(0, 7)),
    415,
    'UNSUPPORTED_FILE_TYPE',
  ],
  [
    'empty file',
    async () => input('item-attachment', new Uint8Array()),
    415,
    'UNSUPPORTED_FILE_TYPE',
  ],
  [
    'mismatched size',
    async (): Promise<DemoUploadInput> => ({
      ...input(),
      file: { ...input().file!, size: 9 },
    }),
    422,
    'VALIDATION_FAILED',
  ],
  [
    'byte read failure',
    async (): Promise<DemoUploadInput> => ({
      ...input(),
      file: {
        ...input().file!,
        arrayBuffer: async () => {
          throw new Error('read');
        },
      },
    }),
    422,
    'VALIDATION_FAILED',
  ],
] as const)(
  'rejects %s without allocating or saving bytes',
  async (_label, upload, status, expectedCode) => {
    const page = await fixture();
    const before = page.db.read();
    const response = await page.send({
      method: 'POST',
      path: '/uploads',
      upload,
    });
    expect(response.status).toBe(status);
    expect(code(response)).toBe(expectedCode);
    const saved = page.db.read();
    expect(saved.uploads).toEqual(before.uploads);
    expect(saved.nextUploadId).toBe(before.nextUploadId);
    expect(saved.auditLogs[saved.auditLogs.length - 1]).toMatchObject({
      path: '/uploads',
      statusCode: status,
    });
  }
);

test.each([
  ['item-attachment', 1_000_000],
  ['post-image', 500_000],
] as const)(
  'accepts the exact %s decimal byte boundary',
  async (purpose, size) => {
    const page = await fixture();
    const bytes = new Uint8Array(size);
    bytes.set(PNG);
    const response = await page.send({
      method: 'POST',
      path: '/uploads',
      upload: async () => input(purpose, bytes),
    });
    expect(response.status).toBe(201);
    const upload = data<Upload>(response);
    expect(upload.size).toBe(size);
    expect(
      page.db.read().uploads.find(({ id }) => id === upload.id)?.size
    ).toBe(size);
  }
);

test('rolls back upload bytes, counter, and audit together when persistence fails', async () => {
  const page = await fixture();
  const before = page.db.read();
  const raw = page.raw();
  const writes = page.writes();
  page.full();
  const response = await page.send({
    method: 'POST',
    path: '/uploads',
    upload: async () => input(),
  });
  expect(response.status).toBe(507);
  expect(code(response)).toBe('DEMO_STORAGE_FULL');
  expect(page.writes() - writes).toBe(1);
  expect(page.db.read()).toEqual(before);
  expect(page.raw()).toBe(raw);
});

test.each(['parser', 'file'] as const)(
  'rechecks reset, session, account and permission changes after awaiting %s',
  async (stage) => {
    for (const change of [
      'reset',
      'logout',
      'inactive',
      'password',
      'permission',
      'expiry',
    ] as const) {
      const page = await fixture();
      const gate = deferred();
      const upload = input();
      if (stage === 'file')
        upload.file!.arrayBuffer = async () => {
          await gate.wait();
          return PNG.buffer;
        };
      const result = page.send({
        method: 'POST',
        path: '/uploads',
        upload: async () => {
          if (stage === 'parser') await gate.wait();
          return upload;
        },
      });
      await gate.started;
      if (change === 'reset') {
        page.advance();
        await page.db.reset();
      } else if (change === 'expiry') page.advance();
      else
        page.db.transaction((draft) => {
          if (change === 'logout') draft.sessions = [];
          if (change === 'inactive') draft.admins[0].status = 'inactive';
          if (change === 'password')
            draft.credentials[0].mustChangePassword = true;
          if (change === 'permission') draft.admins[0].role = 'manager';
        });
      const before = page.db.read();
      gate.release();
      const response = await result;
      expect(code(response)).toBe(
        {
          reset: 'CONFLICT',
          logout: 'UNAUTHORIZED',
          inactive: 'ACCOUNT_INACTIVE',
          password: 'PASSWORD_CHANGE_REQUIRED',
          permission: 'FORBIDDEN',
          expiry: 'TOKEN_EXPIRED',
        }[change]
      );
      expect(page.db.read().uploads).toEqual(before.uploads);
      expect(page.db.read().nextUploadId).toBe(before.nextUploadId);
    }
  }
);

test('projects the sample post image URL while storing bytes only in uploads', async () => {
  const page = await fixture();
  const seed = page.db.read();
  const post = seed.posts.find(({ type }) => type === 'image')!;
  const image = seed.uploads.find(({ id }) => id === post.imageUploadId)!;
  const response = await page.send({
    method: 'GET',
    path: `/posts/${post.id}`,
  });
  expect(response.status).toBe(200);
  expect(data<Post>(response).imageUrl).toBe(image.dataUrl);
  expect(post).not.toHaveProperty('imageUrl');
  expect(page.raw()!.split(image.dataUrl)).toHaveLength(2);
});

test('boot prunes all unlinked uploads once while preserving linked files and counters', async () => {
  const page = await fixture();
  const created = await page.send({
    method: 'POST',
    path: '/uploads',
    upload: async () => input(),
  });
  const upload = data<Upload>(created);
  const before = page.db.read();
  const writes = page.writes();
  const restored = await createDemoDatabase({
    storage: page.storage,
    now: () => NOW,
  });
  expect(page.writes() - writes).toBe(1);
  expect(restored.read().uploads).toEqual(
    before.uploads.filter(({ id }) => id !== upload.id)
  );
  expect(restored.read().posts).toEqual(before.posts);
  expect(restored.read().nextUploadId).toBe(upload.id + 1);
  expect(restored.read().attachments).toEqual(before.attachments);
  expect(restored.read().auditLogs).toEqual(before.auditLogs);
  await createDemoDatabase({ storage: page.storage, now: () => NOW });
  expect(page.writes() - writes).toBe(1);
});

test('retains saved text-only posts and sessions when booted with the new seed', async () => {
  const page = await fixture();
  page.db.transaction((draft) => {
    const post = draft.posts.find(({ type }) => type === 'image')!;
    const uploadId = post.imageUploadId!;
    Object.assign(post, {
      type: 'text',
      body: '저장된 게시물',
      imageUploadId: null,
    });
    draft.uploads = draft.uploads.filter(({ id }) => id !== uploadId);
    draft.nextUploadId = uploadId;
  });
  const before = page.db.read();
  const writes = page.writes();
  const restored = await createDemoDatabase({
    storage: page.storage,
    now: () => NOW,
  });
  expect(restored.read()).toEqual(before);
  expect(page.writes()).toBe(writes);
});

test('boot cleanup reports 507 and leaves the persisted snapshot untouched on quota failure', async () => {
  const page = await fixture();
  await page.send({
    method: 'POST',
    path: '/uploads',
    upload: async () => input(),
  });
  const raw = page.raw();
  page.full();
  await expect(
    createDemoDatabase({ storage: page.storage, now: () => NOW })
  ).rejects.toMatchObject({ status: 507, code: 'DEMO_STORAGE_FULL' });
  expect(page.raw()).toBe(raw);
});

test.each([
  [
    'legacy shape',
    (seed: any): void => {
      delete seed.uploads;
      delete seed.attachments;
      delete seed.nextUploadId;
      delete seed.nextAttachmentId;
      seed.posts.forEach((post: any) => {
        delete post.imageUploadId;
        post.imageUrl = null;
      });
    },
  ],
  [
    'duplicate payload in attachment',
    (seed: any): void => {
      seed.attachments[0].dataUrl = seed.uploads[0].dataUrl;
    },
  ],
  [
    'duplicate public post URL',
    (seed: any): void => {
      seed.posts[0].imageUrl = null;
    },
  ],
  [
    'invalid file body',
    (seed: any): void => {
      seed.uploads[0].dataUrl = 'data:image/png;base64,AAAAAAAAAAA=';
    },
  ],
  [
    'wrong file size',
    (seed: any): void => {
      seed.uploads[0].size += 1;
    },
  ],
  [
    'invalid file MIME',
    (seed: any): void => {
      seed.uploads[0].mimeType = 'image/svg+xml';
    },
  ],
  [
    'missing upload',
    (seed: any): void => {
      seed.attachments[0].uploadId = 99;
    },
  ],
  [
    'missing parent',
    (seed: any): void => {
      seed.attachments[0].itemId = 999;
    },
  ],
  [
    'duplicate link',
    (seed: any): void => {
      seed.attachments[1].uploadId = 1;
    },
  ],
  [
    'wrong purpose',
    (seed: any): void => {
      seed.uploads[0].purpose = 'post-image';
    },
  ],
  [
    'reused counter',
    (seed: any): void => {
      seed.nextAttachmentId = 2;
    },
  ],
] as const)(
  'strictly rejects %s persisted snapshots and safely reseeds v1 data',
  async (_label, corrupt) => {
    const seed = await createSeed(NOW);
    corrupt(seed);
    let raw = JSON.stringify(seed);
    const storage = {
      getItem: () => raw,
      setItem: (_key: string, value: string) => {
        raw = value;
      },
    };
    const db = await createDemoDatabase({ storage, now: () => NOW + 1000 });
    expect(db.read()).toEqual(await createSeed(NOW + 1000));
    expect(JSON.parse(raw).seededAt).toBe(new Date(NOW + 1000).toISOString());
    expect(DEMO_STORAGE_KEY).toBe('just-admin:demo:v1');
  }
);
