import { vi } from 'vitest';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import type {
  Admin,
  AuthTokens,
  DataResponse,
  ListResponse,
  AdminSummary,
} from '../api/contracts';
import { createDemoApi, DemoRequest, DemoResponse } from './api';
import { createDemoDatabase } from './db';
import { DEMO_PASSWORD } from './seed';
import { isValidPassword } from '../shared/validation';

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
afterEach(() => vi.restoreAllMocks());
const input = {
  email: 'new-admin@example.com',
  name: '새 관리자',
  role: 'admin',
};
const data = <T>(response: DemoResponse) =>
  (response.body as DataResponse<T>).data;
const code = (response: DemoResponse) =>
  (response.body as { error: { code: string } }).error.code;
async function fixture(role = 'super') {
  let raw: string | null = null,
    full = false,
    clock = Date.parse('2026-11-11T09:00:00Z'),
    sequence = 0;
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      if (full) throw new Error('QuotaExceededError');
      raw = value;
    },
  };
  const db = await createDemoDatabase({ storage, now: () => clock });
  const api = createDemoApi(db, {
    now: () => clock,
    token: () => `admin-test-${++sequence}`,
  });
  const login = async (
    email = `${role}@example.com`,
    password = DEMO_PASSWORD
  ) =>
    api.handle({
      method: 'POST',
      path: '/auth/login',
      body: { email, password },
    });
  const signed = await login();
  expect(signed.status).toBe(200);
  const tokens = data<AuthTokens>(signed);
  const auth = `Bearer ${tokens.accessToken}`;
  const send = (request: Omit<DemoRequest, 'auth'>) =>
    api.handle({ ...request, auth });
  return {
    db,
    api,
    send,
    login,
    tokens,
    auth,
    storage,
    saved: () => raw,
    setFull: (value = true) => {
      full = value;
    },
    advance: () => {
      clock += 1000;
    },
  };
}
function pauseDigest() {
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const digest = webcrypto.subtle.digest.bind(webcrypto.subtle);
  let paused = false;
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: {
      getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
      subtle: {
        digest: (...args: Parameters<typeof digest>) => {
          if (paused) return digest(...args);
          paused = true;
          entered();
          return gate.then(() => digest(...args));
        },
      },
    },
  });
  return {
    started,
    release,
    restore: () => {
      release();
      Object.defineProperty(globalThis, 'crypto', {
        value: webcrypto,
        configurable: true,
      });
    },
  };
}

test('new administrator has response-only temporary password, then must change it before using protected APIs', async () => {
  const f = await fixture();
  const response = await f.send({
    method: 'POST',
    path: '/admins',
    body: { ...input, email: ' NEW-ADMIN@EXAMPLE.COM ', name: ' 새 관리자 ' },
  });
  expect(response.status).toBe(201);
  const created = data<{ admin: Admin; tempPassword: string }>(response);
  expect(created.admin).toMatchObject({
    ...input,
    id: 9,
    status: 'active',
    passwordChangedAt: null,
    lastLoginAt: null,
  });
  expect(isValidPassword(created.tempPassword)).toBe(true);
  expect(f.saved()).not.toContain(created.tempPassword);
  expect(JSON.stringify(f.db.read().auditLogs)).not.toMatch(
    /passwordHash|salt|tempPassword/
  );
  for (const path of ['/admins', '/admins/9'])
    expect(
      JSON.stringify((await f.send({ method: 'GET', path })).body)
    ).not.toContain(created.tempPassword);
  const login = await f.login(input.email, created.tempPassword);
  expect(login.status).toBe(200);
  const tokens = data<AuthTokens>(login);
  expect(tokens.user.mustChangePassword).toBe(true);
  const auth = `Bearer ${tokens.accessToken}`;
  expect(
    code(await f.api.handle({ method: 'GET', path: '/items', auth }))
  ).toBe('PASSWORD_CHANGE_REQUIRED');
  expect(
    (
      await f.api.handle({
        method: 'PUT',
        path: '/me/password',
        auth,
        body: { newPassword: 'Changed123!' },
      })
    ).status
  ).toBe(204);
  expect(
    data<AuthTokens>(await f.login(input.email, 'Changed123!')).user
      .mustChangePassword
  ).toBe(false);
  expect(code(await f.login(input.email, created.tempPassword))).toBe(
    'INVALID_CREDENTIALS'
  );
});

test.each(['admin', 'manager', 'change-password'])(
  '%s cannot create, edit, or reset administrator credentials',
  async (role) => {
    const f = await fixture(role);
    for (const request of [
      { method: 'POST', path: '/admins', body: input },
      { method: 'PATCH', path: '/admins/2', body: { name: '새 이름' } },
      { method: 'POST', path: '/admins/2/reset-password' },
    ]) {
      const result = await f.send(request);
      expect(result.status).toBe(403);
      expect(code(result)).toBe(
        role === 'change-password' ? 'PASSWORD_CHANGE_REQUIRED' : 'FORBIDDEN'
      );
    }
  }
);

test('administrator list/detail access follows own-row policy while managers are denied', async () => {
  const f = await fixture('admin');
  expect((await f.send({ method: 'GET', path: '/admins' })).status).toBe(200);
  expect((await f.send({ method: 'GET', path: '/admins/2' })).status).toBe(200);
  expect((await f.send({ method: 'GET', path: '/admins/1' })).status).toBe(403);
});

test('duplicate email is case-insensitive and includes deleted accounts; validation does not write a new account', async () => {
  const f = await fixture();
  const old = f.db.read().admins;
  for (const email of ['SUPER@EXAMPLE.COM', 'deleted@example.com']) {
    const target = email.startsWith('SUPER')
      ? email
      : f.db
          .read()
          .admins.find((a) => a.status === 'deleted')!
          .email.toUpperCase();
    const response = await f.send({
      method: 'POST',
      path: '/admins',
      body: { ...input, email: target },
    });
    expect(response.status).toBe(409);
    expect(code(response)).toBe('EMAIL_TAKEN');
  }
  expect(f.db.read().admins).toEqual(old);
});

test('partial patch retains omitted fields, allows unchanged self fields, and prevents immutable fields', async () => {
  const f = await fixture();
  const original = f.db.read().admins[0];
  const own = await f.send({
    method: 'PATCH',
    path: '/admins/1',
    body: { name: '새 최고관리자', role: 'super', status: 'active' },
  });
  expect(own.status).toBe(200);
  expect(data<Admin>(own)).toEqual({ ...original, name: '새 최고관리자' });
  expect(
    (
      await f.send({
        method: 'PATCH',
        path: '/admins/2',
        body: { name: '다른 이름' },
      })
    ).status
  ).toBe(200);
  for (const field of [
    'id',
    'email',
    'createdAt',
    'passwordChangedAt',
    'salt',
    'tempPassword',
  ])
    expect(
      (
        await f.send({
          method: 'PATCH',
          path: '/admins/2',
          body: { [field]: 'bad' },
        })
      ).status
    ).toBe(422);
  expect(
    (await f.send({ method: 'PATCH', path: '/admins/2', body: {} })).status
  ).toBe(422);
});

test('self protection and last-active-super protection have stable precedence', async () => {
  const f = await fixture();
  expect(
    code(
      await f.send({
        method: 'PATCH',
        path: '/admins/1',
        body: { role: 'admin' },
      })
    )
  ).toBe('SELF_CHANGE_FORBIDDEN');
  expect(
    code(
      await f.send({
        method: 'PATCH',
        path: '/admins/1',
        body: { status: 'inactive' },
      })
    )
  ).toBe('SELF_CHANGE_FORBIDDEN');
  f.db.transaction((draft) => {
    draft.admins.find((a) => a.id === 6)!.status = 'inactive';
  });
  expect(
    code(
      await f.send({
        method: 'PATCH',
        path: '/admins/1',
        body: { role: 'admin' },
      })
    )
  ).toBe('LAST_SUPER_ADMIN');
  expect(
    code(
      await f.send({
        method: 'PATCH',
        path: '/admins/1',
        body: { status: 'deleted' },
      })
    )
  ).toBe('LAST_SUPER_ADMIN');
  expect(
    (
      await f.send({
        method: 'PATCH',
        path: '/admins/1',
        body: { name: '이름 변경' },
      })
    ).status
  ).toBe(200);
});

test('reset revokes every old access/refresh session and only newly issued password can log in', async () => {
  const f = await fixture();
  const first = data<AuthTokens>(await f.login('admin@example.com'));
  const second = data<AuthTokens>(await f.login('admin@example.com'));
  const reset = await f.send({
    method: 'POST',
    path: '/admins/2/reset-password',
  });
  expect(reset.status).toBe(200);
  const password = data<{ tempPassword: string }>(reset).tempPassword;
  expect(isValidPassword(password)).toBe(true);
  expect(f.saved()).not.toContain(password);
  for (const tokens of [first, second]) {
    expect(
      (
        await f.api.handle({
          method: 'GET',
          path: '/me',
          auth: `Bearer ${tokens.accessToken}`,
        })
      ).status
    ).toBe(401);
    expect(
      (
        await f.api.handle({
          method: 'POST',
          path: '/auth/refresh',
          body: { refreshToken: tokens.refreshToken },
        })
      ).status
    ).toBe(401);
  }
  expect((await f.login('admin@example.com')).status).toBe(401);
  expect(
    data<AuthTokens>(await f.login('admin@example.com', password)).user
      .mustChangePassword
  ).toBe(true);
  const again = data<{ tempPassword: string }>(
    await f.send({ method: 'POST', path: '/admins/2/reset-password' })
  ).tempPassword;
  expect(again).not.toBe(password);
  expect((await f.login('admin@example.com', password)).status).toBe(401);
});

test('self reset returns its password before invalidating subsequent protected calls', async () => {
  const f = await fixture();
  const reset = await f.send({
    method: 'POST',
    path: '/admins/1/reset-password',
  });
  expect(reset.status).toBe(200);
  const password = data<{ tempPassword: string }>(reset).tempPassword;
  expect((await f.send({ method: 'GET', path: '/me' })).status).toBe(401);
  expect(
    data<AuthTokens>(await f.login('super@example.com', password)).user
      .mustChangePassword
  ).toBe(true);
  expect(
    f.db
      .read()
      .auditLogs.filter((entry) => entry.path === '/admins/1/reset-password')
      .pop()?.actorId
  ).toBe(1);
});

test('role/status changes revoke target sessions; reactivation does not restore the old session', async () => {
  const f = await fixture();
  const tokens = data<AuthTokens>(await f.login('admin@example.com'));
  expect(
    (
      await f.send({
        method: 'PATCH',
        path: '/admins/2',
        body: { status: 'inactive' },
      })
    ).status
  ).toBe(200);
  expect(
    (
      await f.send({
        method: 'PATCH',
        path: '/admins/2',
        body: { status: 'active' },
      })
    ).status
  ).toBe(200);
  expect(
    (
      await f.api.handle({
        method: 'GET',
        path: '/me',
        auth: `Bearer ${tokens.accessToken}`,
      })
    ).status
  ).toBe(401);
  expect(
    (
      await f.send({
        method: 'PATCH',
        path: '/admins/2',
        body: { role: 'manager' },
      })
    ).status
  ).toBe(200);
});

test.each([
  { method: 'POST', path: '/admins', body: input },
  { method: 'PATCH', path: '/admins/2', body: { name: '저장 실패' } },
  { method: 'POST', path: '/admins/2/reset-password' },
])('quota rollback is atomic for $method $path', async (request) => {
  const f = await fixture();
  const before = f.db.read();
  f.setFull();
  const response = await f.send(request);
  expect(response.status).toBe(507);
  expect(code(response)).toBe('DEMO_STORAGE_FULL');
  expect(f.db.read()).toEqual(before);
  expect(JSON.stringify(response)).not.toMatch(
    /tempPassword|passwordHash|salt/
  );
});

test('admin URL filters share strict validation and summaries apply before pagination', async () => {
  const f = await fixture();
  const response = await f.send({
    method: 'GET',
    path: '/admins',
    query: new URLSearchParams(
      'email=%40example.com&name=예시&role=admin&status=active&limit=20'
    ),
  });
  expect(response.status).toBe(200);
  const result = response.body as ListResponse<Admin, AdminSummary>;
  expect(
    result.data.every((a) => a.role === 'admin' && a.status === 'active')
  ).toBe(true);
  expect(result.summary?.total).toBe(result.pagination.total);
  for (const query of [
    'name=x',
    'role=bad',
    'status=bad',
    'email=',
    'page=0',
    'limit=30',
    'email=a&email=b',
    '__proto__=x',
  ])
    expect(
      (
        await f.send({
          method: 'GET',
          path: '/admins',
          query: new URLSearchParams(query),
        })
      ).status
    ).toBe(422);
});

test.each(['/admins/abc', '/admins/0', '/admins/999'])(
  'invalid/missing administrator %s is 404',
  async (path) => {
    const f = await fixture();
    expect(
      (await f.send({ method: 'PATCH', path, body: { name: '새 이름' } }))
        .status
    ).toBe(404);
    expect(
      (await f.send({ method: 'POST', path: path + '/reset-password' })).status
    ).toBe(404);
  }
);

test('unsupported methods, unexpected body/query fields, and unauthenticated writes are refused', async () => {
  const f = await fixture();
  for (const request of [
    { method: 'DELETE', path: '/admins/2' },
    { method: 'PATCH', path: '/admins/2/reset-password', body: {} },
    { method: 'POST', path: '/admins/2', body: input },
  ])
    expect((await f.send(request)).status).toBe(404);
  for (const request of [
    { method: 'POST', path: '/admins', body: { ...input, status: 'active' } },
    {
      method: 'POST',
      path: '/admins/2/reset-password',
      body: { password: 'bad' },
    },
    { method: 'POST', path: '/admins/2/reset-password', query: { q: 'bad' } },
  ])
    expect((await f.send(request)).status).toBe(422);
  expect(
    (await f.api.handle({ method: 'POST', path: '/admins', body: input }))
      .status
  ).toBe(401);
});

test('hashing gaps recheck latest permission and latest duplicate email at commit time', async () => {
  const f = await fixture();
  let pause = pauseDigest();
  try {
    const pending = f.send({ method: 'POST', path: '/admins', body: input });
    await pause.started;
    f.db.transaction((d) => {
      d.admins[0].role = 'manager';
    });
    pause.release();
    expect((await pending).status).toBe(403);
  } finally {
    pause.restore();
  }
  f.db.transaction((d) => {
    d.admins[0].role = 'super';
  });
  pause = pauseDigest();
  try {
    const pending = f.send({ method: 'POST', path: '/admins', body: input });
    await pause.started;
    f.db.transaction((d) => {
      d.admins.find((a) => a.id === 2)!.email = input.email;
    });
    pause.release();
    expect(code(await pending)).toBe('EMAIL_TAKEN');
  } finally {
    pause.restore();
  }
  expect(f.db.read().admins).toHaveLength(8);
});

test('reset during password hashing discards the old administrative request', async () => {
  const f = await fixture();
  const pause = pauseDigest();
  try {
    const pending = f.send({
      method: 'POST',
      path: '/admins/2/reset-password',
    });
    await pause.started;
    f.advance();
    await f.db.reset();
    pause.release();
    expect(code(await pending)).toBe('CONFLICT');
  } finally {
    pause.restore();
  }
  expect(
    f.db.read().credentials.find((c) => c.adminId === 2)?.mustChangePassword
  ).toBe(false);
});

test('refresh cannot resurrect a session removed immediately before its transaction', async () => {
  const f = await fixture();
  const target = data<AuthTokens>(await f.login('admin@example.com'));
  const transact = f.db.transaction.bind(f.db);
  vi.spyOn(f.db, 'transaction').mockImplementationOnce((change) => {
    transact((d) => {
      d.sessions = d.sessions.filter((s) => s.adminId !== 2);
      d.credentials.find((c) => c.adminId === 2)!.mustChangePassword = true;
    });
    return transact(change);
  });
  const refresh = await f.api.handle({
    method: 'POST',
    path: '/auth/refresh',
    body: { refreshToken: target.refreshToken },
  });
  expect(refresh.status).toBe(401);
  expect(f.db.read().sessions.some((s) => s.adminId === 2)).toBe(false);
});

test('admin audit records preserve actor/path and only allowlisted role/status values', async () => {
  const f = await fixture();
  const created = data<{ admin: Admin; tempPassword: string }>(
    await f.send({ method: 'POST', path: '/admins', body: input })
  );
  await f.send({
    method: 'PATCH',
    path: `/admins/${created.admin.id}`,
    body: { name: '숨긴 이름', role: 'manager' },
  });
  await f.send({
    method: 'POST',
    path: `/admins/${created.admin.id}/reset-password`,
  });
  const records = f.db
    .read()
    .auditLogs.filter((a) => a.path.startsWith('/admins'));
  expect(records.map((a) => a.path)).toEqual([
    '/admins',
    '/admins/9',
    '/admins/9/reset-password',
  ]);
  expect(records.every((a) => a.actorId === 1)).toBe(true);
  expect(records.map((a) => a.params)).toEqual([
    '{"role":"admin","id":9}',
    '{"changedFields":["name","role"],"role":"manager"}',
    null,
  ]);
  expect(JSON.stringify(records)).not.toMatch(
    /new-admin@example|숨긴 이름|tempPassword|passwordHash|salt/
  );
  expect(JSON.stringify(records)).not.toContain(created.tempPassword);
});

test('revoking the acting session during hashing rejects the pending creation without credentials being written', async () => {
  const f = await fixture();
  const before = f.db.read();
  const pause = pauseDigest();
  try {
    const pending = f.send({ method: 'POST', path: '/admins', body: input });
    await pause.started;
    f.db.transaction((draft) => {
      draft.sessions = draft.sessions.filter(
        (session) => session.adminId !== 1
      );
    });
    pause.release();
    const result = await pending;
    expect(result.status).toBe(401);
    expect(code(result)).toBe('UNAUTHORIZED');
  } finally {
    pause.restore();
  }
  expect(f.db.read().admins).toEqual(before.admins);
  expect(f.db.read().credentials).toEqual(before.credentials);
  expect(
    f.db
      .read()
      .auditLogs.filter((entry) => entry.path === '/admins')
      .pop()
  ).toMatchObject({ actorId: 1, statusCode: 401 });
});
