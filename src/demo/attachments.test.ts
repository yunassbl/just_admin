import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import { inflateSync } from 'zlib';
import type {
  AuthTokens,
  DataResponse,
  ItemAttachment,
  ListResponse,
  Upload,
} from '../api/contracts';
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
const NOW = Date.parse('2026-11-13T03:00:00.000Z');
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
function data<T>(response: DemoResponse): T {
  return (response.body as DataResponse<T>).data;
}
function code(response: DemoResponse) {
  return (response.body as { error: { code: string } }).error.code;
}
async function fixture() {
  let raw: string | null = null;
  let full = false;
  let writes = 0;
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
  const db = await createDemoDatabase({ storage, now: () => NOW });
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
    now: () => NOW,
    token: () => `attachment-token-${++sequence}`,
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
  const upload = async (
    purpose: 'item-attachment' | 'post-image' = 'item-attachment',
    access = tokens.accessToken
  ) =>
    data<Upload>(
      await send(
        {
          method: 'POST',
          path: '/uploads',
          upload: async () => ({
            purpose,
            file: {
              name: 'example.png',
              size: PNG.length,
              mimeType: 'image/png',
              arrayBuffer: async () => PNG.buffer,
            },
          }),
        },
        access
      )
    );
  return {
    db,
    api,
    storage,
    send,
    upload,
    login,
    tokens,
    raw: () => raw,
    writes: () => writes,
    full: () => {
      full = true;
    },
    hook: (callback: () => void) => {
      beforeCommit = callback;
    },
  };
}

test('seed attachments contain small valid deterministic PNG and PDF files with one copy of each payload', async () => {
  const seed = await createSeed(NOW);
  expect(await createSeed(NOW)).toEqual(seed);
  expect(seed.attachments).toEqual([
    { id: 1, itemId: 1, uploadId: 1, createdAt: seed.uploads[0].createdAt },
    { id: 2, itemId: 1, uploadId: 2, createdAt: seed.uploads[1].createdAt },
  ]);
  expect(seed.nextAttachmentId).toBe(3);
  const png = Buffer.from(seed.uploads[0].dataUrl.split(',')[1], 'base64');
  expect(png.length).toBe(seed.uploads[0].size);
  expect(png.subarray(12, 16).toString()).toBe('IHDR');
  expect(png.readUInt32BE(16)).toBe(1);
  expect(png.readUInt32BE(20)).toBe(1);
  const crc32 = (bytes: Buffer) => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1)
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    const chunk = png.subarray(offset + 4, offset + 8 + length);
    expect(crc32(chunk)).toBe(png.readUInt32BE(offset + 8 + length));
    if (chunk.subarray(0, 4).toString() === 'IDAT')
      expect(inflateSync(chunk.subarray(4))).toEqual(
        Buffer.from([1, 255, 255])
      );
    offset += length + 12;
  }
  const pdf = Buffer.from(
    seed.uploads[1].dataUrl.split(',')[1],
    'base64'
  ).toString('ascii');
  expect(pdf.length).toBe(seed.uploads[1].size);
  expect(pdf).toMatch(/^%PDF-1\.4\n/);
  const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(pdf)![1]);
  expect(pdf.slice(xref)).toMatch(/^xref\n0 6\n/);
  const entries = pdf.slice(xref).split('\n').slice(3, 8);
  entries.forEach((entry, index) =>
    expect(pdf.slice(Number(entry.slice(0, 10)))).toMatch(
      new RegExp(`^${index + 1} 0 obj\\n`)
    )
  );
  expect(pdf).toContain(
    `/Length ${'BT /F1 12 Tf 20 60 Td (Demo file) Tj ET\n'.length}`
  );
  expect(JSON.stringify(seed.attachments)).not.toMatch(/base64|dataUrl|url/);
  for (const { dataUrl } of seed.uploads.filter(
    (upload) => upload.purpose === 'item-attachment'
  )) {
    expect(JSON.stringify(seed).split(dataUrl)).toHaveLength(2);
  }
});

test('lists newest first with public URLs, adds one link atomically, persists, and never reuses attachment IDs', async () => {
  const page = await fixture();
  const listed = await page.send({
    method: 'GET',
    path: '/items/1/attachments',
  });
  expect(listed.status).toBe(200);
  expect(
    (listed.body as ListResponse<ItemAttachment>).data.map((entry) => entry.id)
  ).toEqual([2, 1]);
  const file = await page.upload();
  const writes = page.writes();
  const response = await page.send({
    method: 'POST',
    path: '/items/2/attachments',
    body: { uploadId: file.id },
  });
  expect(response.status).toBe(201);
  expect(data<ItemAttachment>(response)).toEqual({
    id: 3,
    itemId: 2,
    uploadId: file.id,
    name: file.name,
    size: file.size,
    mimeType: file.mimeType,
    url: file.url,
    createdAt: new Date(NOW).toISOString(),
  });
  expect(page.writes() - writes).toBe(1);
  expect(page.db.read().attachments[2]).toEqual({
    id: 3,
    itemId: 2,
    uploadId: file.id,
    createdAt: new Date(NOW).toISOString(),
  });
  expect(page.db.read().auditLogs.slice(-1)[0]).toMatchObject({
    path: '/items/2/attachments',
    params: JSON.stringify({ uploadId: file.id, id: 3 }),
    statusCode: 201,
  });
  const restored = await createDemoDatabase({
    storage: page.storage,
    now: () => NOW,
  });
  expect(restored.read().uploads).toEqual(page.db.read().uploads);
  expect(
    (await page.send({ method: 'DELETE', path: '/items/2/attachments/3' }))
      .status
  ).toBe(204);
  expect(page.db.read().nextAttachmentId).toBe(4);
  const nextFile = await page.upload();
  const next = await page.send({
    method: 'POST',
    path: '/items/2/attachments',
    body: { uploadId: nextFile.id },
  });
  expect(data<ItemAttachment>(next).id).toBe(4);
  expect(nextFile.id).toBe(file.id + 1);
});

test.each([
  ['super', 201, 204],
  ['admin', 201, 204],
  ['manager', 403, 403],
] as const)(
  '%s can read attachments and follows items.update for adding and deleting',
  async (role, addStatus, deleteStatus) => {
    const page = await fixture();
    const tokens = await page.login(role);
    const listed = await page.send(
      { method: 'GET', path: '/items/1/attachments' },
      tokens.accessToken
    );
    expect(listed.status).toBe(200);
    const uploadId =
      role === 'manager'
        ? 1
        : (await page.upload('item-attachment', tokens.accessToken)).id;
    expect(
      (
        await page.send(
          { method: 'POST', path: '/items/2/attachments', body: { uploadId } },
          tokens.accessToken
        )
      ).status
    ).toBe(addStatus);
    expect(
      (
        await page.send(
          { method: 'DELETE', path: '/items/1/attachments/1' },
          tokens.accessToken
        )
      ).status
    ).toBe(deleteStatus);
    expect(JSON.stringify(listed.body)).not.toMatch(
      /ownerId|dataUrl|password|refreshToken/
    );
  }
);

test.each([
  ['GET', '/items/999/attachments', undefined, 404],
  ['GET', '/items/0/attachments', undefined, 404],
  ['GET', '/items/no/attachments', undefined, 404],
  ['POST', '/items/999/attachments', { uploadId: 1 }, 404],
  ['DELETE', '/items/999/attachments/1', undefined, 404],
  ['DELETE', '/items/2/attachments/1', undefined, 404],
  ['DELETE', '/items/1/attachments/999', undefined, 404],
  ['DELETE', '/items/1/attachments/0', undefined, 404],
  ['POST', '/items/1/attachments', { uploadId: 999 }, 404],
  ['POST', '/items/1/attachments', {}, 422],
  ['POST', '/items/1/attachments', { uploadId: '1' }, 422],
  ['POST', '/items/1/attachments', { uploadId: 1.5 }, 422],
  ['POST', '/items/1/attachments', { uploadId: 0 }, 422],
  ['POST', '/items/1/attachments', { uploadId: 1, url: 'data:secret' }, 422],
  ['DELETE', '/items/1/attachments/1', { content: 'raw secret' }, 422],
] as const)(
  'rejects malformed or cross-parent %s %s requests %#',
  async (method, path, body, status) => {
    const page = await fixture();
    const before = page.db.read();
    const response = await page.send({ method, path, body });
    expect(response.status).toBe(status);
    expect(page.db.read().attachments).toEqual(before.attachments);
    expect(page.db.read().uploads).toEqual(before.uploads);
    expect(page.db.read().nextAttachmentId).toBe(before.nextAttachmentId);
    expect(JSON.stringify(page.db.read().auditLogs.slice(-1)[0])).not.toMatch(
      /raw secret|data:secret/
    );
  }
);

test('requires the uploader, an unlinked file, and the attachment purpose', async () => {
  const page = await fixture();
  const other = await page.login('admin');
  const foreign = await page.upload('item-attachment', other.accessToken);
  const image = await page.upload('post-image');
  for (const [uploadId, expectedCode] of [
    [foreign.id, 'FORBIDDEN'],
    [image.id, 'VALIDATION_FAILED'],
    [1, 'CONFLICT'],
  ] as const) {
    const response = await page.send({
      method: 'POST',
      path: '/items/2/attachments',
      body: { uploadId },
    });
    expect(code(response)).toBe(expectedCode);
  }
  const own = await page.upload();
  expect(
    (
      await page.send({
        method: 'POST',
        path: '/items/2/attachments',
        body: { uploadId: own.id },
      })
    ).status
  ).toBe(201);
  expect(
    code(
      await page.send({
        method: 'POST',
        path: '/items/3/attachments',
        body: { uploadId: own.id },
      })
    )
  ).toBe('CONFLICT');
  expect(page.db.read().nextAttachmentId).toBe(4);
});

test.each(['add', 'delete', 'parent delete'] as const)(
  'rolls back %s links, uploads, notes, counters, and audit together on 507',
  async (operation) => {
    const page = await fixture();
    const file = await page.upload();
    const before = page.db.read();
    const raw = page.raw();
    const writes = page.writes();
    page.full();
    const response = await page.send(
      operation === 'add'
        ? {
            method: 'POST',
            path: '/items/2/attachments',
            body: { uploadId: file.id },
          }
        : operation === 'delete'
        ? { method: 'DELETE', path: '/items/1/attachments/1' }
        : {
            method: 'DELETE',
            path: '/items/1',
            body: { name: before.items[0].name },
          }
    );
    expect(response.status).toBe(507);
    expect(code(response)).toBe('DEMO_STORAGE_FULL');
    expect(page.writes() - writes).toBe(1);
    expect(page.db.read()).toEqual(before);
    expect(page.raw()).toBe(raw);
  }
);

test('deleting attachments prunes only the detached file and preserves other pending uploads', async () => {
  const page = await fixture();
  await page.upload();
  const { uploads } = page.db.read();
  const writes = page.writes();
  expect(
    (await page.send({ method: 'DELETE', path: '/items/1/attachments/1' }))
      .status
  ).toBe(204);
  expect(page.writes() - writes).toBe(1);
  expect(page.db.read().uploads).toEqual(uploads.filter(({ id }) => id !== 1));
  expect(page.db.read().attachments.map((entry) => entry.id)).toEqual([2]);
  expect(page.db.read().auditLogs.slice(-1)[0]).toMatchObject({
    path: '/items/1/attachments/1',
    params: null,
    statusCode: 204,
  });
});

test('parent deletion cascades notes, attachments, and their files without deleting other pending uploads', async () => {
  const page = await fixture();
  const pending = await page.upload();
  const before = page.db.read();
  const writes = page.writes();
  expect(
    (
      await page.send({
        method: 'DELETE',
        path: '/items/1',
        body: { name: before.items[0].name },
      })
    ).status
  ).toBe(204);
  expect(page.writes() - writes).toBe(1);
  const saved = page.db.read();
  expect(saved.items.some((entry) => entry.id === 1)).toBe(false);
  expect(saved.notes.some((entry) => entry.itemId === 1)).toBe(false);
  expect(saved.attachments).toEqual([]);
  expect(saved.uploads).toEqual(
    before.uploads.filter(
      ({ purpose, id }) => purpose === 'post-image' || id === pending.id
    )
  );
  expect(saved.notes).toEqual(
    before.notes.filter((entry) => entry.itemId !== 1)
  );
  expect(saved.nextUploadId).toBe(before.nextUploadId);
  expect(saved.nextAttachmentId).toBe(before.nextAttachmentId);
});

test.each([
  'parent',
  'upload',
  'owner',
  'linked',
  'permission',
  'session',
] as const)(
  'rechecks latest %s state inside the attachment transaction',
  async (change) => {
    const page = await fixture();
    const file = await page.upload();
    page.hook(() =>
      page.db.transaction((draft) => {
        if (change === 'parent')
          draft.items = draft.items.filter((entry) => entry.id !== 120);
        if (change === 'upload')
          draft.uploads = draft.uploads.filter((entry) => entry.id !== file.id);
        if (change === 'owner')
          draft.uploads.find((entry) => entry.id === file.id)!.ownerId = 2;
        if (change === 'linked') {
          draft.attachments.push({
            id: draft.nextAttachmentId++,
            itemId: 3,
            uploadId: file.id,
            createdAt: new Date(NOW).toISOString(),
          });
        }
        if (change === 'permission') draft.admins[0].role = 'manager';
        if (change === 'session') draft.sessions = [];
      })
    );
    const response = await page.send({
      method: 'POST',
      path: '/items/120/attachments',
      body: { uploadId: file.id },
    });
    expect(code(response)).toBe(
      {
        parent: 'NOT_FOUND',
        upload: 'NOT_FOUND',
        owner: 'FORBIDDEN',
        linked: 'CONFLICT',
        permission: 'FORBIDDEN',
        session: 'UNAUTHORIZED',
      }[change]
    );
    expect(
      page.db.read().attachments.some((entry) => entry.itemId === 120)
    ).toBe(false);
    expect(page.db.read().nextAttachmentId).toBe(change === 'linked' ? 4 : 3);
  }
);
