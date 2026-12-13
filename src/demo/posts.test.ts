import { vi } from 'vitest';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import type {
  AuthTokens,
  DataResponse,
  ListResponse,
  Post,
  PostInput,
  Upload,
} from '../api/contracts';
import { POST_ACTIONS, postState } from '../shared/posts';
import { createDemoApi, DemoRequest, DemoResponse } from './api';
import { createDemoDatabase, DemoDatabase, DEMO_STORAGE_KEY } from './db';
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
const NOW = Date.parse('2026-11-15T03:00:00.000Z');
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
function data<T>(response: DemoResponse): T {
  return (response.body as DataResponse<T>).data;
}
function code(response: DemoResponse) {
  return (response.body as { error: { code: string } }).error.code;
}
const input = (overrides: Partial<PostInput> = {}): PostInput => ({
  title: ' 새 제목 ',
  type: 'text',
  body: ' 본문 ',
  imageUploadId: null,
  linkUrl: 'https://example.com/new',
  startAt: new Date(NOW - 3600000).toISOString(),
  endAt: new Date(NOW + 3600000).toISOString(),
  isActive: false,
  ...overrides,
});
async function fixture() {
  let raw: string | null = null;
  let full = false;
  let writes = 0;
  let sequence = 0;
  let clock = NOW;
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
    token: () => `post-token-${++sequence}`,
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
  const upload = async (purpose = 'post-image', access = tokens.accessToken) =>
    data<Upload>(
      await send(
        {
          method: 'POST',
          path: '/uploads',
          upload: async () => ({
            purpose,
            file: {
              name: 'post.png',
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
    advance: (milliseconds: number) => {
      clock += milliseconds;
    },
    hook: (callback: () => void) => {
      beforeCommit = callback;
    },
  };
}

test('creates, partially edits and deletes posts atomically without reusing identities', async () => {
  const page = await fixture();
  const before = page.db.read();
  const writes = page.writes();
  const response = await page.send({
    method: 'POST',
    path: '/posts',
    body: input(),
  });
  expect(response.status).toBe(201);
  const created = data<Post>(response);
  expect(created).toEqual({
    ...input(),
    title: '새 제목',
    body: '본문',
    id: 13,
    imageUrl: null,
    state: 'paused',
    createdBy: { id: 1, name: page.tokens.user.name },
    createdAt: new Date(NOW).toISOString(),
  });
  expect(page.writes() - writes).toBe(1);
  expect(page.db.read().posts).toHaveLength(before.posts.length + 1);
  expect(page.db.read().nextPostId).toBe(14);
  const audit = page.db.read().auditLogs.slice(-1)[0];
  expect(audit).toMatchObject({ path: '/posts', statusCode: 201, actorId: 1 });
  expect(JSON.parse(audit.params!)).toEqual({
    id: 13,
    type: 'text',
    isActive: false,
    imageUploadId: null,
    startAt: input().startAt,
    endAt: input().endAt,
  });
  expect(audit.params).not.toMatch(/제목|본문|https|base64/);
  page.advance(1000);
  const edited = await page.send({
    method: 'PATCH',
    path: '/posts/13',
    body: { title: '바뀐 제목', type: 'text', body: '' },
  });
  expect(edited.status).toBe(200);
  expect(data<Post>(edited)).toEqual({
    ...created,
    title: '바뀐 제목',
    body: '',
  });
  const restored = await createDemoDatabase({
    storage: page.storage,
    now: () => NOW + 1000,
  });
  expect(restored.read().posts[12]).not.toHaveProperty('imageUrl');
  expect(
    (await page.send({ method: 'DELETE', path: '/posts/13' })).status
  ).toBe(204);
  expect(page.db.read().nextPostId).toBe(14);
  const next = await page.send({
    method: 'POST',
    path: '/posts',
    body: input(),
  });
  expect(data<Post>(next).id).toBe(14);
});

test.each(['scheduled', 'live', 'ended', 'paused'] as const)(
  'follows the shared %s action matrix and preserves creator snapshots',
  async (state) => {
    for (const action of ['edit', 'pause', 'delete'] as const) {
      const page = await fixture();
      const id = ['scheduled', 'live', 'ended', 'paused'].indexOf(state) + 1;
      const original = page.db.read().posts.find((entry) => entry.id === id)!;
      const request =
        action === 'edit'
          ? {
              method: 'PATCH',
              path: `/posts/${id}`,
              body: { title: '수정한 콘텐츠' },
            }
          : action === 'pause'
          ? { method: 'POST', path: `/posts/${id}/pause` }
          : { method: 'DELETE', path: `/posts/${id}` };
      const response = await page.send(request);
      if (POST_ACTIONS[state][action]) {
        expect(response.status).toBe(action === 'delete' ? 204 : 200);
        if (action !== 'delete')
          expect(data<Post>(response).createdBy).toEqual(original.createdBy);
        if (action === 'pause')
          expect(data<Post>(response)).toMatchObject({
            state: 'paused',
            isActive: false,
          });
      } else {
        expect(response.status).toBe(409);
        expect(code(response)).toBe(
          action === 'delete' ? 'POST_IS_LIVE' : 'CONFLICT'
        );
        expect(page.db.read().posts.find((entry) => entry.id === id)).toEqual(
          original
        );
      }
    }
  }
);

test('stops a live post before deleting and resumes paused or ended posts through edits', async () => {
  const page = await fixture();
  expect(code(await page.send({ method: 'DELETE', path: '/posts/2' }))).toBe(
    'POST_IS_LIVE'
  );
  expect(
    (await page.send({ method: 'POST', path: '/posts/2/pause', body: {} }))
      .status
  ).toBe(200);
  expect(
    (await page.send({ method: 'DELETE', path: '/posts/2', body: {} })).status
  ).toBe(204);
  expect(
    data<Post>(
      await page.send({
        method: 'PATCH',
        path: '/posts/4',
        body: { isActive: true },
      })
    ).state
  ).toBe('live');
  expect(
    data<Post>(
      await page.send({
        method: 'PATCH',
        path: '/posts/3',
        body: { endAt: new Date(NOW + 3600000).toISOString() },
      })
    ).state
  ).toBe('live');
});

test.each(['super', 'admin', 'manager'] as const)(
  '%s follows posts.view and posts.manage for all endpoints',
  async (role) => {
    const page = await fixture();
    const user = await page.login(role);
    for (const path of ['/posts', '/posts/1'])
      expect(
        (await page.send({ method: 'GET', path }, user.accessToken)).status
      ).toBe(200);
    for (const request of [
      { method: 'POST', path: '/posts', body: input() },
      { method: 'PATCH', path: '/posts/1', body: { title: '권한 확인' } },
      { method: 'POST', path: '/posts/2/pause' },
      { method: 'DELETE', path: '/posts/4' },
    ]) {
      const response = await page.send(request, user.accessToken);
      expect(response.status).toBe(
        role === 'manager'
          ? 403
          : request.path === '/posts'
          ? 201
          : request.method === 'DELETE'
          ? 204
          : 200
      );
    }
  }
);

test.each([
  ['POST', '/posts', undefined, 'body'],
  ['POST', '/posts', { ...input(), title: '' }, 'title'],
  ['POST', '/posts', { ...input(), title: '가'.repeat(51) }, 'title'],
  ['POST', '/posts', { ...input(), body: '가'.repeat(501) }, 'body'],
  ['POST', '/posts', { ...input(), type: 'other' }, 'type'],
  [
    'POST',
    '/posts',
    { ...input(), linkUrl: ['javascript', 'alert(1)'].join(':') },
    'linkUrl',
  ],
  ['POST', '/posts', { ...input(), endAt: input().startAt }, 'endAt'],
  ['POST', '/posts', { ...input(), type: 'image', body: '' }, 'imageUploadId'],
  ['POST', '/posts', { ...input(), imageUrl: 'data:secret' }, 'imageUrl'],
  ['PATCH', '/posts/1', {}, 'body'],
  ['PATCH', '/posts/1', { type: 'image', body: '', imageUploadId: 3 }, 'type'],
  ['PATCH', '/posts/1', { id: 999 }, 'id'],
  ['POST', '/posts/1/pause', { isActive: false }, 'isActive'],
  ['DELETE', '/posts/4', { title: 'private title' }, 'title'],
] as const)(
  'rejects invalid %s %s input %# and preserves existing posts',
  async (method, path, body, field) => {
    const page = await fixture();
    const before = page.db.read();
    const response = await page.send({ method, path, body });
    expect(response.status).toBe(422);
    expect(code(response)).toBe('VALIDATION_FAILED');
    expect(
      (response.body as { error: { fields: Record<string, string> } }).error
        .fields[field]
    ).toBeDefined();
    expect(page.db.read().posts).toEqual(before.posts);
    expect(page.db.read().nextPostId).toBe(before.nextPostId);
    expect(JSON.stringify(page.db.read().auditLogs.slice(-1)[0])).not.toMatch(
      /private title|data:secret|script:alert/
    );
  }
);

test.each([
  '/posts/0',
  '/posts/abc',
  '/posts/999',
  '/posts/9007199254740992',
] as const)('returns 404 for absent or malformed post ids %s', async (path) => {
  const page = await fixture();
  for (const request of [
    { method: 'GET', path },
    { method: 'PATCH', path, body: { title: 'edit' } },
    { method: 'DELETE', path },
    { method: 'POST', path: `${path}/pause` },
  ])
    expect((await page.send(request)).status).toBe(404);
});

test.each(['create', 'edit', 'pause', 'delete'] as const)(
  'rolls back %s posts, counters and audit in a single failed storage commit',
  async (operation) => {
    const page = await fixture();
    const before = page.db.read();
    const raw = page.raw();
    const writes = page.writes();
    page.full();
    const request =
      operation === 'create'
        ? { method: 'POST', path: '/posts', body: input() }
        : operation === 'edit'
        ? { method: 'PATCH', path: '/posts/1', body: { title: 'never saved' } }
        : operation === 'pause'
        ? { method: 'POST', path: '/posts/2/pause' }
        : { method: 'DELETE', path: '/posts/4' };
    const response = await page.send(request);
    expect(response.status).toBe(507);
    expect(code(response)).toBe('DEMO_STORAGE_FULL');
    expect(page.writes() - writes).toBe(1);
    expect(page.db.read()).toEqual(before);
    expect(page.raw()).toBe(raw);
  }
);

test('links image uploads once, retains the current image for other editors, and prunes only replaced or deleted files', async () => {
  const page = await fixture();
  const seedUploadIds = page.db.read().uploads.map(({ id }) => id);
  const first = await page.upload();
  const created = await page.send({
    method: 'POST',
    path: '/posts',
    body: input({ type: 'image', body: '', imageUploadId: first.id }),
  });
  expect(created.status).toBe(201);
  expect(data<Post>(created).imageUrl).toBe(first.url);
  expect(page.db.read().posts[12]).not.toHaveProperty('imageUrl');
  const other = await page.login('admin');
  const retained = await page.send(
    {
      method: 'PATCH',
      path: '/posts/13',
      body: { title: '다른 관리자의 수정', imageUploadId: first.id },
    },
    other.accessToken
  );
  expect(retained.status).toBe(200);
  expect(data<Post>(retained).createdBy.id).toBe(1);
  expect(
    code(
      await page.send({
        method: 'POST',
        path: '/posts',
        body: input({ type: 'image', body: '', imageUploadId: first.id }),
      })
    )
  ).toBe('CONFLICT');
  const replacement = await page.upload();
  const pending = await page.upload();
  const replaced = await page.send({
    method: 'PATCH',
    path: '/posts/13',
    body: { imageUploadId: replacement.id },
  });
  expect(replaced.status).toBe(200);
  expect(data<Post>(replaced).imageUrl).toBe(replacement.url);
  expect(page.db.read().uploads.map((entry) => entry.id)).toEqual([
    ...seedUploadIds,
    replacement.id,
    pending.id,
  ]);
  expect(
    (await page.send({ method: 'DELETE', path: '/posts/13' })).status
  ).toBe(204);
  expect(page.db.read().uploads.map((entry) => entry.id)).toEqual([
    ...seedUploadIds,
    pending.id,
  ]);
});

test('rejects missing, foreign, wrong-purpose and already-linked image uploads without modifying references', async () => {
  const page = await fixture();
  const other = await page.login('admin');
  const foreign = await page.upload('post-image', other.accessToken);
  const attachment = await page.upload('item-attachment');
  for (const [id, expectedCode] of [
    [999, 'NOT_FOUND'],
    [foreign.id, 'FORBIDDEN'],
    [attachment.id, 'VALIDATION_FAILED'],
    [1, 'VALIDATION_FAILED'],
  ] as const) {
    const before = page.db.read();
    const response = await page.send({
      method: 'POST',
      path: '/posts',
      body: input({ type: 'image', body: '', imageUploadId: id }),
    });
    expect(code(response)).toBe(expectedCode);
    expect(page.db.read().posts).toEqual(before.posts);
    expect(page.db.read().uploads).toEqual(before.uploads);
    expect(page.db.read().nextPostId).toBe(before.nextPostId);
  }
});

test.each(['create', 'replace', 'delete'] as const)(
  'rolls back image %s references and bytes on 507 while preserving pending uploads',
  async (operation) => {
    const page = await fixture();
    const first = await page.upload();
    if (operation !== 'create')
      await page.send({
        method: 'POST',
        path: '/posts',
        body: input({ type: 'image', body: '', imageUploadId: first.id }),
      });
    const replacement = await page.upload();
    const before = page.db.read();
    const raw = page.raw();
    page.full();
    const request =
      operation === 'create'
        ? {
            method: 'POST',
            path: '/posts',
            body: input({ type: 'image', body: '', imageUploadId: first.id }),
          }
        : operation === 'replace'
        ? {
            method: 'PATCH',
            path: '/posts/13',
            body: { imageUploadId: replacement.id },
          }
        : { method: 'DELETE', path: '/posts/13' };
    expect((await page.send(request)).status).toBe(507);
    expect(page.db.read()).toEqual(before);
    expect(page.raw()).toBe(raw);
  }
);

test.each([
  'session',
  'role',
  'password',
  'inactive',
  'reset',
  'removed',
] as const)(
  'rechecks latest %s state inside the post transaction',
  async (change) => {
    const page = await fixture();
    page.hook(() =>
      page.db.transaction((draft) => {
        if (change === 'session') draft.sessions = [];
        if (change === 'role') draft.admins[0].role = 'manager';
        if (change === 'password')
          draft.credentials[0].mustChangePassword = true;
        if (change === 'inactive') draft.admins[0].status = 'inactive';
        if (change === 'reset')
          draft.seededAt = new Date(NOW + 1000).toISOString();
        if (change === 'removed')
          draft.posts = draft.posts.filter((entry) => entry.id !== 1);
      })
    );
    const response = await page.send({
      method: 'PATCH',
      path: '/posts/1',
      body: { title: 'stale edit' },
    });
    expect(code(response)).toBe(
      {
        session: 'UNAUTHORIZED',
        role: 'FORBIDDEN',
        password: 'PASSWORD_CHANGE_REQUIRED',
        inactive: 'ACCOUNT_INACTIVE',
        reset: 'CONFLICT',
        removed: 'NOT_FOUND',
      }[change]
    );
    expect(
      page.db.read().posts.some((post) => post.title === 'stale edit')
    ).toBe(false);
  }
);

test('rechecks clock-derived state at commit for scheduled deletion and live pause', async () => {
  const page = await fixture();
  page.db.transaction((draft) => {
    Object.assign(draft.posts[0], {
      startAt: new Date(NOW + 1).toISOString(),
      endAt: new Date(NOW + 10000).toISOString(),
    });
  });
  page.hook(() => page.advance(1));
  expect(code(await page.send({ method: 'DELETE', path: '/posts/1' }))).toBe(
    'POST_IS_LIVE'
  );
  page.db.transaction((draft) => {
    draft.posts[1].endAt = new Date(NOW + 2).toISOString();
  });
  page.hook(() => page.advance(1));
  expect(
    code(await page.send({ method: 'POST', path: '/posts/2/pause' }))
  ).toBe('CONFLICT');
  expect(
    data<Post>(await page.send({ method: 'GET', path: '/posts/2' })).state
  ).toBe('ended');
});

test.each(['missing', 'owner', 'linked'] as const)(
  'rechecks latest image %s before linking',
  async (change) => {
    const page = await fixture();
    const image = await page.upload();
    page.hook(() =>
      page.db.transaction((draft) => {
        if (change === 'missing')
          draft.uploads = draft.uploads.filter(
            (entry) => entry.id !== image.id
          );
        if (change === 'owner')
          draft.uploads.find((entry) => entry.id === image.id)!.ownerId = 2;
        if (change === 'linked')
          Object.assign(draft.posts[0], {
            type: 'image',
            body: '',
            imageUploadId: image.id,
          });
      })
    );
    const response = await page.send({
      method: 'POST',
      path: '/posts',
      body: input({ type: 'image', body: '', imageUploadId: image.id }),
    });
    expect(code(response)).toBe(
      { missing: 'NOT_FOUND', owner: 'FORBIDDEN', linked: 'CONFLICT' }[change]
    );
    expect(page.db.read().nextPostId).toBe(13);
  }
);

test('uses shared URL validation, 30-row pagination, title matching and local inclusive period overlap', async () => {
  const page = await fixture();
  const day = new Date(2026, 10, 15);
  const start = day.getTime();
  const nextDay = new Date(2026, 10, 16).getTime();
  page.db.transaction((draft) => {
    const sample = draft.posts[0];
    draft.posts = Array.from({ length: 35 }, (_, index) => ({
      ...sample,
      id: index + 1,
      title: index % 2 ? '필터 콘텐츠' : '다른 콘텐츠',
      startAt: new Date(start - 3600000).toISOString(),
      endAt: new Date(start).toISOString(),
      isActive: true,
      createdAt: new Date(NOW + index).toISOString(),
    }));
    draft.posts[0].startAt = new Date(nextDay).toISOString();
    draft.posts[0].endAt = new Date(nextDay + 1000).toISOString();
    draft.nextPostId = 36;
  });
  const first = await page.send({ method: 'GET', path: '/posts' });
  expect((first.body as ListResponse<Post>).data).toHaveLength(30);
  expect((first.body as ListResponse<Post>).data[0].id).toBe(35);
  const second = await page.send({
    method: 'GET',
    path: '/posts',
    query: { page: '2' },
  });
  expect(
    (second.body as ListResponse<Post>).data.map((post) => post.id)
  ).toEqual([5, 4, 3, 2, 1]);
  const filtered = await page.send({
    method: 'GET',
    path: '/posts',
    query: { q: '필', from: '2026-11-15', to: '2026-11-15' },
  });
  expect((filtered.body as ListResponse<Post>).pagination.total).toBe(17);
  const overlap = await page.send({
    method: 'GET',
    path: '/posts',
    query: { from: '2026-11-15', to: '2026-11-15', page: '2' },
  });
  expect((overlap.body as ListResponse<Post>).pagination.total).toBe(34);
  expect(
    (overlap.body as ListResponse<Post>).data.map((post) => post.id)
  ).toEqual([5, 4, 3, 2]);
  for (const state of ['scheduled', 'live', 'ended', 'paused']) {
    const response = await page.send({
      method: 'GET',
      path: '/posts',
      query: { state },
    });
    expect(
      (response.body as ListResponse<Post>).data.every(
        (post) => post.state === state && post.state === postState(post, NOW)
      )
    ).toBe(true);
  }
  const logs = page.db.read().auditLogs;
  for (const query of [
    'q=',
    'q=a&q=b',
    'limit=20',
    'from=2026-02-29',
    'from=2026-11-16&to=2026-11-15',
    'state=other',
    'page=0',
    'unknown=1',
  ])
    expect(
      (
        await page.send({
          method: 'GET',
          path: '/posts',
          query: new URLSearchParams(query),
        })
      ).status
    ).toBe(422);
  expect(page.db.read().auditLogs).toEqual(logs);
});

test('sequential APIs sharing storage preserve posts and allocate distinct durable IDs', async () => {
  const page = await fixture();
  const otherDb = await createDemoDatabase({
    storage: page.storage,
    now: () => NOW,
  });
  const otherApi = createDemoApi(otherDb, { now: () => NOW });
  const first = await page.send({
    method: 'POST',
    path: '/posts',
    body: input({ title: '첫 요청' }),
  });
  const second = await otherApi.handle({
    method: 'POST',
    path: '/posts',
    body: input({ title: '다음 요청' }),
    auth: `Bearer ${page.tokens.accessToken}`,
  });
  expect(data<Post>(first).id).toBe(13);
  expect(data<Post>(second).id).toBe(14);
  expect(
    page.db
      .read()
      .posts.slice(-2)
      .map((post) => post.title)
  ).toEqual(['첫 요청', '다음 요청']);
  expect(page.db.read().nextPostId).toBe(15);
});

test('strict v1 storage reseeds snapshots without a valid monotonic post counter', async () => {
  for (const invalid of [undefined, 12, -1, 1.5]) {
    const seed = await createSeed(NOW);
    const legacy: Record<string, unknown> = { ...seed };
    if (invalid === undefined) delete legacy.nextPostId;
    else legacy.nextPostId = invalid;
    let raw = JSON.stringify(legacy);
    const storage = {
      getItem: (key: string) => {
        expect(key).toBe(DEMO_STORAGE_KEY);
        return raw;
      },
      setItem: (_key: string, value: string) => {
        raw = value;
      },
    };
    const db = await createDemoDatabase({ storage, now: () => NOW + 1000 });
    expect(db.read()).toEqual(await createSeed(NOW + 1000));
  }
});

test('upload purpose permission precedes metadata size validation for both known purposes', async () => {
  const page = await fixture();
  const manager = await page.login('manager');
  for (const purpose of ['item-attachment', 'post-image']) {
    const bytes = vi.fn(async () => PNG.buffer);
    const response = await page.send(
      {
        method: 'POST',
        path: '/uploads',
        upload: async () => ({
          purpose,
          file: {
            name: 'too-big.png',
            size: 2_000_000,
            mimeType: 'image/png',
            arrayBuffer: bytes,
          },
        }),
      },
      manager.accessToken
    );
    expect(response.status).toBe(403);
    expect(code(response)).toBe('FORBIDDEN');
    expect(bytes).not.toHaveBeenCalled();
  }
});
