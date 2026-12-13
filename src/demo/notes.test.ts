import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import type {
  AuthTokens,
  DataResponse,
  ItemNote,
  ListResponse,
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
function data<T>(response: DemoResponse): T {
  return (response.body as DataResponse<T>).data;
}
function code(response: DemoResponse) {
  return (response.body as { error: { code: string } }).error.code;
}
async function fixture() {
  let saved: string | null = null;
  let full = false;
  let clock = NOW;
  let sequence = 0;
  const storage = {
    getItem: () => saved,
    setItem: (_key: string, value: string) => {
      if (full) throw new DOMException('quota', 'QuotaExceededError');
      saved = value;
    },
  };
  const db = await createDemoDatabase({ storage, now: () => clock });
  let beforeCommit: (() => void) | undefined;
  const guarded: DemoDatabase = {
    ...db,
    transaction(change) {
      const before = beforeCommit;
      beforeCommit = undefined;
      before?.();
      return db.transaction(change);
    },
  };
  const api = createDemoApi(guarded, {
    now: () => clock,
    token: () => `note-token-${++sequence}`,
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
    storage,
    db,
    api,
    tokens,
    login,
    send,
    full: () => {
      full = true;
    },
    advance: () => {
      clock += 1000;
    },
    hook: (callback: () => void) => {
      beforeCommit = callback;
    },
    raw: () => saved,
    setRaw: (raw: string) => {
      saved = raw;
    },
  };
}

test('seed contains deterministic note snapshots without changing other synthetic data', async () => {
  const first = await createSeed(NOW);
  const same = await createSeed(NOW);
  const later = await createSeed(NOW + 86400000);
  expect(first.notes).toHaveLength(24);
  expect(first.nextNoteId).toBe(25);
  expect(same).toEqual(first);
  expect(new Set(first.notes.map((note) => note.itemId)).size).toBe(12);
  expect(first.notes.map((note) => note.authorId)).toEqual(
    Array.from({ length: 24 }, (_, i) => (i % 2) + 1)
  );
  expect(
    first.notes.every(
      (note) =>
        first.items.some((item) => item.id === note.itemId) &&
        first.admins.some(
          (admin) =>
            admin.id === note.authorId && admin.name === note.authorName
        )
    )
  ).toBe(true);
  expect(
    Date.parse(later.notes[0].createdAt) - Date.parse(first.notes[0].createdAt)
  ).toBe(86400000);
  expect(later.items.map((item) => item.amount)).toEqual(
    first.items.map((item) => item.amount)
  );
});

test('lists newest first, creates one record, partially changes content, and never reuses deleted IDs', async () => {
  const page = await fixture();
  const list = await page.send({ method: 'GET', path: '/items/1/notes' });
  expect(list.status).toBe(200);
  expect(
    (list.body as ListResponse<ItemNote>).data.map((note) => note.id)
  ).toEqual([2, 1]);
  const created = await page.send({
    method: 'POST',
    path: '/items/1/notes',
    body: { content: '  private note\n  second line  ' },
  });
  expect(created.status).toBe(201);
  const note = data<ItemNote>(created);
  expect(note).toMatchObject({
    id: 25,
    itemId: 1,
    content: 'private note\n  second line',
    authorId: 1,
    authorName: page.tokens.user.name,
    createdAt: new Date(NOW).toISOString(),
    updatedAt: new Date(NOW).toISOString(),
  });
  const sibling = page.db.read().notes.find((entry) => entry.id === 2);
  page.advance();
  const changed = await page.send({
    method: 'PATCH',
    path: '/items/1/notes/25',
    body: { content: 'updated' },
  });
  expect(changed.status).toBe(200);
  expect(data<ItemNote>(changed)).toEqual({
    ...note,
    content: 'updated',
    updatedAt: new Date(NOW + 1000).toISOString(),
  });
  expect(page.db.read().notes.find((entry) => entry.id === 2)).toEqual(sibling);
  expect(
    (await page.send({ method: 'DELETE', path: '/items/1/notes/25' })).status
  ).toBe(204);
  const restored = await createDemoDatabase({
    storage: page.storage,
    now: () => NOW + 1000,
  });
  expect(restored.read().nextNoteId).toBe(26);
  const next = await page.send({
    method: 'POST',
    path: '/items/1/notes',
    body: { content: 'next' },
  });
  expect(data<ItemNote>(next).id).toBe(26);
});

test('author snapshots remain fixed after profile name changes and note edits', async () => {
  const page = await fixture();
  const original = page.db.read().notes.find((note) => note.id === 1)!;
  page.db.transaction((draft) => {
    draft.admins[0].name = '현재 이름';
  });
  page.advance();
  const edited = await page.send({
    method: 'PATCH',
    path: '/items/1/notes/1',
    body: { content: 'changed' },
  });
  expect(data<ItemNote>(edited)).toMatchObject({
    authorId: 1,
    authorName: original.authorName,
    createdAt: original.createdAt,
  });
  const created = await page.send({
    method: 'POST',
    path: '/items/1/notes',
    body: { content: 'new' },
  });
  expect(data<ItemNote>(created).authorName).toBe('현재 이름');
});

test('administrator can create and edit own notes but no role can overwrite a different author', async () => {
  const page = await fixture();
  const admin = await page.login('admin');
  expect(
    (
      await page.send(
        { method: 'GET', path: '/items/1/notes' },
        admin.accessToken
      )
    ).status
  ).toBe(200);
  const created = await page.send(
    { method: 'POST', path: '/items/1/notes', body: { content: 'admin note' } },
    admin.accessToken
  );
  expect(created.status).toBe(201);
  const ownId = data<ItemNote>(created).id;
  expect(
    (
      await page.send(
        {
          method: 'PATCH',
          path: `/items/1/notes/${ownId}`,
          body: { content: 'admin edit' },
        },
        admin.accessToken
      )
    ).status
  ).toBe(200);
  for (const method of ['PATCH', 'DELETE']) {
    const before = page.db.read().notes;
    const denied = await page.send({
      method,
      path: `/items/1/notes/${ownId}`,
      ...(method === 'PATCH' ? { body: { content: 'super override' } } : {}),
    });
    expect(denied.status).toBe(403);
    expect(code(denied)).toBe('FORBIDDEN');
    expect(page.db.read().notes).toEqual(before);
  }
  expect(
    (
      await page.send(
        { method: 'DELETE', path: `/items/1/notes/${ownId}` },
        admin.accessToken
      )
    ).status
  ).toBe(204);
});

test('operator views notes while mutation, unauthenticated, inactive and password-required access follow the contract', async () => {
  const page = await fixture();
  const manager = await page.login('manager');
  expect(
    (
      await page.send(
        { method: 'GET', path: '/items/1/notes' },
        manager.accessToken
      )
    ).status
  ).toBe(200);
  for (const request of [
    { method: 'POST', path: '/items/1/notes', body: { content: 'x' } },
    { method: 'PATCH', path: '/items/1/notes/1', body: { content: 'x' } },
    { method: 'DELETE', path: '/items/1/notes/1' },
  ])
    expect((await page.send(request, manager.accessToken)).status).toBe(403);
  expect(
    (await page.api.handle({ method: 'GET', path: '/items/1/notes' })).status
  ).toBe(401);
  const forced = data<AuthTokens>(
    await page.api.handle({
      method: 'POST',
      path: '/auth/login',
      body: { email: 'change-password@example.com', password: DEMO_PASSWORD },
    })
  );
  const denied = await page.send(
    { method: 'GET', path: '/items/1/notes' },
    forced.accessToken
  );
  expect(denied.status).toBe(403);
  expect(code(denied)).toBe('PASSWORD_CHANGE_REQUIRED');
  page.db.transaction((draft) => {
    draft.admins[0].status = 'inactive';
  });
  expect(code(await page.send({ method: 'GET', path: '/items/1/notes' }))).toBe(
    'ACCOUNT_INACTIVE'
  );
});

test.each([
  ['GET', '/items/9999/notes'],
  ['GET', '/items/abc/notes'],
  ['GET', '/items/0/notes'],
  ['GET', '/items/9007199254740993/notes'],
  ['PATCH', '/items/2/notes/1'],
  ['DELETE', '/items/2/notes/1'],
  ['PATCH', '/items/1/notes/999'],
  ['DELETE', '/items/1/notes/abc'],
  ['GET', '/items/1/notes/1'],
  ['POST', '/items/1/notes/1'],
  ['PATCH', '/items/1/notes'],
  ['DELETE', '/items/1/notes'],
  ['PUT', '/items/1/notes/1'],
])(
  'missing identities or unsupported method pairs return404: %s %s',
  async (method, path) => {
    const page = await fixture();
    const before = page.db.read().notes;
    const response = await page.send({
      method,
      path,
      ...(['POST', 'PATCH', 'PUT'].includes(method)
        ? { body: { content: 'text' } }
        : {}),
    });
    expect(response.status).toBe(404);
    expect(code(response)).toBe('NOT_FOUND');
    expect(page.db.read().notes).toEqual(before);
  }
);

test.each([
  [undefined],
  [null],
  [{}],
  [[]],
  [{ content: '' }],
  [{ content: ' \n ' }],
  [{ content: 5 }],
  [{ content: 'x'.repeat(1001) }],
  [{ content: 'x', authorId: 1 }],
  [{ content: 'x', authorName: 'spoof' }],
  [{ content: 'x', id: 1 }],
  [{ content: 'x', itemId: 2 }],
  [{ content: 'x', updatedAt: '2026-11-13T00:00:00Z' }],
])('rejects malformed note writes and immutable fields %j', async (body) => {
  const page = await fixture();
  const before = page.db.read().notes;
  for (const path of ['/items/1/notes', '/items/1/notes/1']) {
    const response = await page.send({
      method: path.endsWith('/1') ? 'PATCH' : 'POST',
      path,
      body,
    });
    expect(response.status).toBe(422);
    expect(code(response)).toBe('VALIDATION_FAILED');
  }
  expect(page.db.read().notes).toEqual(before);
});

test('query values and delete bodies are rejected without leaking content into audit summaries', async () => {
  const page = await fixture();
  const secret = 'free-form note content not in audit';
  const created = await page.send({
    method: 'POST',
    path: '/items/1/notes',
    body: { content: secret },
  });
  const id = data<ItemNote>(created).id;
  expect(
    (
      await page.send({
        method: 'GET',
        path: '/items/1/notes',
        query: { page: '1' },
      })
    ).status
  ).toBe(422);
  expect(
    (
      await page.send({
        method: 'POST',
        path: '/items/1/notes',
        query: new URLSearchParams('q=x&q=y'),
        body: { content: secret },
      })
    ).status
  ).toBe(422);
  expect(
    (
      await page.send({
        method: 'DELETE',
        path: `/items/1/notes/${id}`,
        body: { content: secret },
      })
    ).status
  ).toBe(422);
  expect(
    (
      await page.send({
        method: 'PATCH',
        path: `/items/1/notes/${id}`,
        body: { content: secret + ' changed' },
      })
    ).status
  ).toBe(200);
  const logs = page.db
    .read()
    .auditLogs.filter((log) => log.path.includes('/notes'));
  expect(
    logs.some(
      (log) => log.path === `/items/1/notes/${id}` && log.statusCode === 200
    )
  ).toBe(true);
  expect(logs.map((log) => log.params)).toEqual([
    JSON.stringify({ id }),
    null,
    null,
    '{"changedFields":["content"]}',
  ]);
  expect(JSON.stringify(logs)).not.toContain(secret);
});

test.each(['POST', 'PATCH', 'DELETE'])(
  'storage failure rolls back notes, counter and audit atomically (%s)',
  async (method) => {
    const page = await fixture();
    const before = page.db.read();
    const raw = page.raw();
    page.full();
    const response = await page.send({
      method,
      path: method === 'POST' ? '/items/1/notes' : '/items/1/notes/1',
      ...(method === 'DELETE' ? {} : { body: { content: 'not saved' } }),
    });
    expect(response.status).toBe(507);
    expect(code(response)).toBe('DEMO_STORAGE_FULL');
    expect(page.db.read()).toEqual(before);
    expect(page.raw()).toBe(raw);
  }
);

test('item deletion cascades notes in one commit and a failed deletion restores both collections', async () => {
  const page = await fixture();
  expect(
    (
      await page.send({
        method: 'DELETE',
        path: '/items/1',
        body: { name: page.db.read().items[0].name },
      })
    ).status
  ).toBe(204);
  expect(page.db.read().notes.some((note) => note.itemId === 1)).toBe(false);
  expect(page.db.read().notes.some((note) => note.itemId === 2)).toBe(true);
  const before = page.db.read();
  page.full();
  expect(
    (
      await page.send({
        method: 'DELETE',
        path: '/items/2',
        body: { name: before.items.find((item) => item.id === 2)!.name },
      })
    ).status
  ).toBe(507);
  expect(page.db.read()).toEqual(before);
});

test('latest transaction checks revocation, permissions, parent deletion and author ownership', async () => {
  for (const change of ['session', 'role', 'parent', 'author']) {
    const page = await fixture();
    const other = await createDemoDatabase({
      storage: page.storage,
      now: () => NOW,
    });
    page.hook(() =>
      other.transaction((draft) => {
        if (change === 'session') draft.sessions = [];
        else if (change === 'role') draft.admins[0].role = 'manager';
        else if (change === 'parent') {
          draft.items = draft.items.filter((item) => item.id !== 1);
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
        } else {
          draft.notes[0].authorId = 2;
          draft.notes[0].authorName = draft.admins[1].name;
        }
      })
    );
    const response = await page.send({
      method: 'PATCH',
      path: '/items/1/notes/1',
      body: { content: 'stale edit' },
    });
    expect(response.status).toBe(
      change === 'session' ? 401 : change === 'parent' ? 404 : 403
    );
    expect(
      page.db.read().notes.some((note) => note.content === 'stale edit')
    ).toBe(false);
  }
});

test('sequential APIs sharing storage preserve sibling notes and allocate distinct identities', async () => {
  const page = await fixture();
  const otherDb = await createDemoDatabase({
    storage: page.storage,
    now: () => NOW,
  });
  let sequence = 0;
  const other = createDemoApi(otherDb, {
    now: () => NOW,
    token: () => `other-note-${++sequence}`,
  });
  const token = data<AuthTokens>(
    await other.handle({
      method: 'POST',
      path: '/auth/login',
      body: { email: 'admin@example.com', password: DEMO_PASSWORD },
    })
  );
  const second = await other.handle({
    method: 'POST',
    path: '/items/1/notes',
    body: { content: 'other tab' },
    auth: `Bearer ${token.accessToken}`,
  });
  const first = await page.send({
    method: 'POST',
    path: '/items/1/notes',
    body: { content: 'first tab' },
  });
  expect(data<ItemNote>(first).id).not.toBe(data<ItemNote>(second).id);
  expect(
    page.db
      .read()
      .notes.filter((note) => ['other tab', 'first tab'].includes(note.content))
  ).toHaveLength(2);
});

test('old snapshots and invalid note references are strictly rebuilt from the seed', async () => {
  const invalidators = [
    (state: Record<string, unknown>) => {
      delete state.notes;
    },
    (state: Record<string, unknown>) => {
      delete state.nextNoteId;
    },
    (state: Record<string, unknown>) => {
      (state.notes as ItemNote[])[0].itemId = 9999;
    },
    (state: Record<string, unknown>) => {
      (state.notes as ItemNote[])[0].authorId = 9999;
    },
    (state: Record<string, unknown>) => {
      state.nextNoteId = 24;
    },
  ];
  for (const invalidate of invalidators) {
    const page = await fixture();
    const state = JSON.parse(page.raw()!);
    state.items[0].name = 'old marker';
    invalidate(state);
    page.setRaw(JSON.stringify(state));
    const rebuilt = await createDemoDatabase({
      storage: page.storage,
      now: () => NOW + 1000,
    });
    expect(rebuilt.read().notes).toHaveLength(24);
    expect(rebuilt.read().nextNoteId).toBe(25);
    expect(rebuilt.read().items[0].name).not.toBe('old marker');
    expect(rebuilt.read().sessions).toHaveLength(0);
  }
});

test('counter overflow rejects creation without reusing any note identity', async () => {
  const page = await fixture();
  page.db.transaction((draft) => {
    draft.nextNoteId = Number.MAX_SAFE_INTEGER;
  });
  const before = page.db.read().notes;
  const response = await page.send({
    method: 'POST',
    path: '/items/1/notes',
    body: { content: 'overflow' },
  });
  expect(response.status).toBe(409);
  expect(page.db.read().notes).toEqual(before);
});
