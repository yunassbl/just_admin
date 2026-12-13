import { vi } from 'vitest';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import type {
  AuthTokens,
  Category,
  CategoryInput,
  DataResponse,
  Item,
  ListResponse,
  Plan,
} from '../api/contracts';
import { labels } from '../config/labels';
import { createDemoApi, DemoResponse } from './api';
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

async function fixture() {
  let clock = Date.parse('2026-11-03T10:00:00.000Z');
  let sequence = 0;
  let saved: string | null = null;
  let full = false;
  let unreadable = false;
  const storage = {
    getItem: () => {
      if (unreadable) throw new Error('Storage access denied');
      return saved;
    },
    setItem: (_key: string, value: string) => {
      if (full) throw new Error('QuotaExceededError');
      saved = value;
    },
  };
  const db = await createDemoDatabase({ storage, now: () => clock });
  const api = createDemoApi(db, {
    now: () => clock,
    accessTtlMs: 1000,
    refreshTtlMs: 10000,
    token: () => `opaque-token-${++sequence}`,
  });
  const login = async (
    email = 'super@example.com',
    password = DEMO_PASSWORD
  ) => {
    const response = await api.handle({
      method: 'POST',
      path: '/auth/login',
      body: { email, password },
    });
    expect(response.status).toBe(200);
    return (response.body as { data: AuthTokens }).data;
  };
  return {
    db,
    api,
    login,
    storage,
    now: () => clock,
    advance: (milliseconds: number) => {
      clock += milliseconds;
    },
    setFull: (value = true) => {
      full = value;
    },
    setUnreadable: () => {
      unreadable = true;
    },
    saved: () => saved,
  };
}

function pauseNextDigest() {
  let release: () => void = () => undefined;
  let entered: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let pause = true;
  const digest = webcrypto.subtle.digest.bind(webcrypto.subtle);
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: {
      getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
      subtle: {
        digest: (...arguments_: Parameters<typeof digest>) => {
          if (!pause) return digest(...arguments_);
          pause = false;
          entered();
          return gate.then(() => digest(...arguments_));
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
        configurable: true,
        value: webcrypto,
      });
    },
  };
}

function code(response: DemoResponse) {
  return (response.body as { error: { code: string } }).error.code;
}

test.each([
  ['super', 200, 200, 200],
  ['admin', 403, 200, 200],
  ['manager', 403, 403, 403],
] as const)(
  '%s resource reads follow the role matrix and hide private credential records',
  async (role, plansStatus, adminsStatus, logsStatus) => {
    const { api, login } = await fixture();
    const tokens = await login(`${role}@example.com`);
    const auth = `Bearer ${tokens.accessToken}`;
    for (const path of [
      '/items',
      '/categories',
      '/posts',
      '/items/1',
      '/posts/1',
    ]) {
      const response = await api.handle({ method: 'GET', path, auth });
      expect(response.status).toBe(200);
      expect(JSON.stringify(response.body)).not.toMatch(
        /passwordHash|refreshToken|salt/
      );
    }
    expect(
      (await api.handle({ method: 'GET', path: '/plans', auth })).status
    ).toBe(plansStatus);
    expect(
      (await api.handle({ method: 'GET', path: '/admins', auth })).status
    ).toBe(adminsStatus);
    expect(
      (await api.handle({ method: 'GET', path: '/audit-logs', auth })).status
    ).toBe(logsStatus);
    const dashboard = await api.handle({
      method: 'GET',
      path: '/dashboard',
      auth,
    });
    const data = (dashboard.body as { data: Record<string, unknown> }).data;
    expect(dashboard.status).toBe(200);
    expect(Object.prototype.hasOwnProperty.call(data, 'recentLogs')).toBe(
      role !== 'manager'
    );
    expect((data.itemCounts as { total: number }).total).toBe(120);
  }
);

test('admin can read only their own detail, and unsupported mutations stay explicitly unimplemented', async () => {
  const { api, login } = await fixture();
  const tokens = await login('admin@example.com');
  const auth = `Bearer ${tokens.accessToken}`;
  expect(
    (
      await api.handle({
        method: 'GET',
        path: `/admins/${tokens.user.id}`,
        auth,
      })
    ).status
  ).toBe(200);
  expect(
    (await api.handle({ method: 'GET', path: '/admins/1', auth })).status
  ).toBe(403);
  expect(
    code(
      await api.handle({
        method: 'POST',
        path: '/not-implemented',
        auth,
        body: { name: 'new' },
      })
    )
  ).toBe('NOT_FOUND');
  expect(
    (await api.handle({ method: 'GET', path: '/items/not-an-id', auth })).status
  ).toBe(404);
});

test.each([
  'valid',
  'expired',
  'invalid',
  'inactive',
  'revoked',
  'password-change-required',
] as const)(
  'unimplemented mutations keep 404 and audit only a currently valid %s actor',
  async (scenario) => {
    const { api, db, login, advance } = await fixture();
    const tokens = await login(
      scenario === 'password-change-required'
        ? 'change-password@example.com'
        : 'super@example.com'
    );
    const auth =
      scenario === 'invalid'
        ? 'Bearer never-issued'
        : `Bearer ${tokens.accessToken}`;
    if (scenario === 'expired') advance(1000);
    if (scenario === 'inactive') {
      db.transaction((draft) => {
        const account = draft.admins.find(
          (entry) => entry.id === tokens.user.id
        );
        if (!account) throw new Error('Missing fixture account');
        account.status = 'inactive';
      });
    }
    if (scenario === 'revoked') {
      await api.handle({
        method: 'POST',
        path: '/auth/logout',
        auth,
        body: { refreshToken: tokens.refreshToken },
      });
    }
    const before = db.read().auditLogs.length;
    const known = await api.handle({ method: 'GET', path: '/me', auth });
    if (scenario === 'expired') expect(code(known)).toBe('TOKEN_EXPIRED');
    else if (scenario === 'inactive')
      expect(code(known)).toBe('ACCOUNT_INACTIVE');
    else if (scenario === 'invalid' || scenario === 'revoked')
      expect(code(known)).toBe('UNAUTHORIZED');
    else expect(known.status).toBe(200);
    expect(db.read().auditLogs).toHaveLength(before);

    const response = await api.handle({
      method: 'POST',
      path: '/not-implemented',
      auth,
      body: { email: 'spoofed@example.com', password: 'NeverStoreThis123!' },
    });
    expect(response.status).toBe(404);
    expect(code(response)).toBe('NOT_FOUND');
    const logs = db.read().auditLogs;
    expect(logs).toHaveLength(before + 1);
    const identified =
      scenario === 'valid' || scenario === 'password-change-required';
    expect(logs[logs.length - 1]).toMatchObject({
      actorId: identified ? tokens.user.id : null,
      actorEmail: identified ? tokens.user.email : null,
      actorName: identified ? tokens.user.name : null,
      statusCode: 404,
      method: 'POST',
      path: '/unmatched',
      params: null,
    });
  }
);

test('successful, forbidden, unauthorized and missing resource reads do not append audit entries', async () => {
  const { api, db, login } = await fixture();
  const tokens = await login('manager@example.com');
  const auth = `Bearer ${tokens.accessToken}`;
  const before = db.read().auditLogs;
  const requests = [
    { path: '/items', auth, status: 200 },
    { path: '/plans', auth, status: 403 },
    { path: '/items/999999', auth, status: 404 },
    { path: '/not-implemented', auth, status: 404 },
    { path: '/me', auth: 'Bearer never-issued', status: 401 },
  ];
  for (const request of requests) {
    const response = await api.handle({
      method: 'GET',
      path: request.path,
      auth: request.auth,
    });
    expect(response.status).toBe(request.status);
  }
  expect(db.read().auditLogs).toEqual(before);
});

test('expiration, refresh rotation and logout invalidate old tokens and preserve the logout actor', async () => {
  const { api, db, login, advance } = await fixture();
  expect(code(await api.handle({ method: 'GET', path: '/me' }))).toBe(
    'UNAUTHORIZED'
  );
  const first = await login();
  advance(1001);
  expect(
    code(
      await api.handle({
        method: 'GET',
        path: '/me',
        auth: `Bearer ${first.accessToken}`,
      })
    )
  ).toBe('TOKEN_EXPIRED');
  const refreshed = await api.handle({
    method: 'POST',
    path: '/auth/refresh',
    body: { refreshToken: first.refreshToken },
  });
  expect(refreshed.status).toBe(200);
  const next = (refreshed.body as { data: AuthTokens }).data;
  expect(next.refreshToken).not.toBe(first.refreshToken);
  expect(
    code(
      await api.handle({
        method: 'GET',
        path: '/me',
        auth: `Bearer ${first.accessToken}`,
      })
    )
  ).toBe('UNAUTHORIZED');
  expect(
    code(
      await api.handle({
        method: 'POST',
        path: '/auth/refresh',
        body: { refreshToken: first.refreshToken },
      })
    )
  ).toBe('UNAUTHORIZED');
  expect(
    (
      await api.handle({
        method: 'POST',
        path: '/auth/logout',
        auth: `Bearer ${next.accessToken}`,
        body: { refreshToken: next.refreshToken },
      })
    ).status
  ).toBe(204);
  const logoutLog = db.read().auditLogs.slice(-1)[0];
  expect(logoutLog).toMatchObject({
    actorId: next.user.id,
    path: '/auth/logout',
    statusCode: 204,
    params: null,
  });
  expect(
    code(
      await api.handle({
        method: 'POST',
        path: '/auth/refresh',
        body: { refreshToken: next.refreshToken },
      })
    )
  ).toBe('UNAUTHORIZED');
  expect(
    code(
      await api.handle({
        method: 'GET',
        path: '/me',
        auth: `Bearer ${next.accessToken}`,
      })
    )
  ).toBe('UNAUTHORIZED');
  expect(
    (
      await api.handle({
        method: 'POST',
        path: '/auth/logout',
        body: { refreshToken: next.refreshToken },
      })
    ).status
  ).toBe(204);
});

test('two refreshes cannot both consume the same refresh token, and expired refreshes fail', async () => {
  const { api, login, advance } = await fixture();
  const tokens = await login();
  const requests = await Promise.all(
    [1, 2].map(() =>
      api.handle({
        method: 'POST',
        path: '/auth/refresh',
        body: { refreshToken: tokens.refreshToken },
      })
    )
  );
  expect(requests.map((response) => response.status).sort()).toEqual([
    200, 401,
  ]);
  const latest = (
    requests.find((response) => response.status === 200)!.body as {
      data: AuthTokens;
    }
  ).data;
  advance(10001);
  expect(
    code(
      await api.handle({
        method: 'POST',
        path: '/auth/refresh',
        body: { refreshToken: latest.refreshToken },
      })
    )
  ).toBe('UNAUTHORIZED');
});

test('logout arriving with a rotated refresh token revokes the current linked session without allowing refresh replay', async () => {
  const { api, login } = await fixture();
  const first = await login();
  const refreshed = await api.handle({
    method: 'POST',
    path: '/auth/refresh',
    body: { refreshToken: first.refreshToken },
  });
  const next = (refreshed.body as { data: AuthTokens }).data;
  const [twice, logout] = await Promise.all([
    api.handle({
      method: 'POST',
      path: '/auth/refresh',
      body: { refreshToken: next.refreshToken },
    }),
    api.handle({
      method: 'POST',
      path: '/auth/logout',
      auth: `Bearer ${first.accessToken}`,
      body: { refreshToken: first.refreshToken },
    }),
  ]);
  const current = (twice.body as { data: AuthTokens }).data;
  expect(logout.status).toBe(204);
  expect(
    code(
      await api.handle({
        method: 'GET',
        path: '/me',
        auth: `Bearer ${current.accessToken}`,
      })
    )
  ).toBe('UNAUTHORIZED');
  for (const refreshToken of [
    first.refreshToken,
    next.refreshToken,
    current.refreshToken,
  ]) {
    expect(
      code(
        await api.handle({
          method: 'POST',
          path: '/auth/refresh',
          body: { refreshToken },
        })
      )
    ).toBe('UNAUTHORIZED');
  }
});

test('logout aliases expire with their database session and do not survive a demo reset', async () => {
  const { api, db, login, advance } = await fixture();
  const first = await login();
  await api.handle({
    method: 'POST',
    path: '/auth/refresh',
    body: { refreshToken: first.refreshToken },
  });
  advance(10001);
  await api.handle({
    method: 'POST',
    path: '/auth/logout',
    body: { refreshToken: first.refreshToken },
  });
  expect(db.read().auditLogs.slice(-1)[0].actorId).toBeNull();
  await db.reset();
  const current = await login();
  await api.handle({
    method: 'POST',
    path: '/auth/logout',
    body: { refreshToken: first.refreshToken },
  });
  expect(
    (
      await api.handle({
        method: 'GET',
        path: '/me',
        auth: `Bearer ${current.accessToken}`,
      })
    ).status
  ).toBe(200);
});

test('a failed refresh commit leaves its old refresh token usable', async () => {
  const { api, login, setFull } = await fixture();
  const first = await login();
  setFull();
  expect(
    (
      await api.handle({
        method: 'POST',
        path: '/auth/refresh',
        body: { refreshToken: first.refreshToken },
      })
    ).status
  ).toBe(507);
  setFull(false);
  expect(
    (
      await api.handle({
        method: 'POST',
        path: '/auth/refresh',
        body: { refreshToken: first.refreshToken },
      })
    ).status
  ).toBe(200);
});

test('temporary passwords restrict protected APIs until an atomic password change clears the flag', async () => {
  const { api, db, login } = await fixture();
  const tokens = await login('change-password@example.com');
  const auth = `Bearer ${tokens.accessToken}`;
  expect(tokens.user.mustChangePassword).toBe(true);
  expect((await api.handle({ method: 'GET', path: '/me', auth })).status).toBe(
    200
  );
  for (const path of ['/items', '/categories', '/dashboard', '/admins']) {
    const response = await api.handle({ method: 'GET', path, auth });
    expect(response.status).toBe(403);
    expect(code(response)).toBe('PASSWORD_CHANGE_REQUIRED');
  }
  expect(
    code(
      await api.handle({
        method: 'PUT',
        path: '/me/password',
        auth,
        body: { newPassword: DEMO_PASSWORD },
      })
    )
  ).toBe('SAME_PASSWORD');
  expect(
    code(
      await api.handle({
        method: 'PUT',
        path: '/me/password',
        auth,
        body: { newPassword: 'weak' },
      })
    )
  ).toBe('VALIDATION_FAILED');
  const password = 'Changed123!';
  expect(
    (
      await api.handle({
        method: 'PUT',
        path: '/me/password',
        auth,
        body: { newPassword: password },
      })
    ).status
  ).toBe(204);
  const me = await api.handle({ method: 'GET', path: '/me', auth });
  expect(
    (me.body as { data: AuthTokens['user'] }).data.mustChangePassword
  ).toBe(false);
  expect(
    (await api.handle({ method: 'GET', path: '/items', auth })).status
  ).toBe(200);
  expect(
    code(
      await api.handle({
        method: 'POST',
        path: '/auth/login',
        body: { email: tokens.user.email, password: DEMO_PASSWORD },
      })
    )
  ).toBe('INVALID_CREDENTIALS');
  await login(tokens.user.email, password);
  expect(JSON.stringify(db.read().auditLogs)).not.toContain(password);
});

test.each(['Changed123!\n', 'Changed123?', 'Changed 123!', '변경12345!'])(
  'password changes reject characters outside the shared policy: %j',
  async (newPassword) => {
    const { api, db, login } = await fixture();
    const tokens = await login();
    const credentials = db.read().credentials;
    const response = await api.handle({
      method: 'PUT',
      path: '/me/password',
      auth: `Bearer ${tokens.accessToken}`,
      body: { currentPassword: DEMO_PASSWORD, newPassword },
    });
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        fields: { newPassword: labels.passwordRule },
      },
    });
    expect(db.read().credentials).toEqual(credentials);
  }
);

test('active sessions check current account status, while ordinary changes require the current password', async () => {
  const { api, db, login } = await fixture();
  const tokens = await login('manager@example.com');
  const auth = `Bearer ${tokens.accessToken}`;
  expect(
    code(
      await api.handle({
        method: 'PUT',
        path: '/me/password',
        auth,
        body: { currentPassword: 'wrong', newPassword: 'Changed123!' },
      })
    )
  ).toBe('VALIDATION_FAILED');
  db.transaction((state) => {
    state.admins.find((admin) => admin.id === tokens.user.id)!.status =
      'inactive';
  });
  expect(code(await api.handle({ method: 'GET', path: '/me', auth }))).toBe(
    'ACCOUNT_INACTIVE'
  );
  expect(
    code(
      await api.handle({
        method: 'POST',
        path: '/auth/refresh',
        body: { refreshToken: tokens.refreshToken },
      })
    )
  ).toBe('ACCOUNT_INACTIVE');
  expect(
    code(
      await api.handle({
        method: 'POST',
        path: '/auth/login',
        body: { email: 'inactive@example.com', password: DEMO_PASSWORD },
      })
    )
  ).toBe('ACCOUNT_INACTIVE');
});

test('list reads validate URL values, filter before pagination and use allowlisted sorting', async () => {
  const { api, db, login } = await fixture();
  const tokens = await login();
  const auth = `Bearer ${tokens.accessToken}`;
  const response = await api.handle({
    method: 'GET',
    path: '/items',
    auth,
    query: {
      status: 'active,pending',
      categoryId: '1',
      amountMin: '10000',
      sort: 'amount:asc',
      limit: '20',
      page: '1',
    },
  });
  const body = response.body as ListResponse<Item>;
  const expected = db
    .read()
    .items.filter(
      (item) =>
        ['active', 'pending'].includes(item.status) &&
        item.categoryId === 1 &&
        item.amount >= 10000
    )
    .sort((a, b) => a.amount - b.amount || a.id - b.id);
  expect(response.status).toBe(200);
  expect(body.data).toEqual(expected.slice(0, 20));
  expect(body.pagination).toEqual({
    page: 1,
    limit: 20,
    total: expected.length,
    pages: Math.ceil(expected.length / 20),
  });
  const invalidQueries: Record<string, string>[] = [
    { amountMin: 'abc' },
    { amountMin: '20', amountMax: '1' },
    { q: 'a' },
    { createdFrom: '2026-02-30' },
    { sort: 'password:asc' },
    { page: '0' },
    { status: 'unknown' },
    { limit: '999' },
    { unsupported: 'value' },
  ];
  for (const query of invalidQueries) {
    const invalid = await api.handle({
      method: 'GET',
      path: '/items',
      auth,
      query,
    });
    expect(invalid.status).toBe(422);
    expect(code(invalid)).toBe('VALIDATION_FAILED');
  }
  expect(
    code(
      await api.handle({
        method: 'GET',
        path: '/audit-logs',
        auth,
        query: { from: '2026-01-01', to: '2026-02-01' },
      })
    )
  ).toBe('VALIDATION_FAILED');
});

test('audit logging uses an allowlist and never stores request credentials or upload bodies', async () => {
  const { api, db, login } = await fixture();
  const tokens = await login();
  await api.handle({
    method: 'POST',
    path: '/auth/login',
    body: {
      email: 'nobody@example.com',
      password: 'NeverStoreThis123!',
      nested: { accessToken: 'hidden-secret' },
    },
  });
  await api.handle({
    method: 'POST',
    path: '/uploads',
    auth: `Bearer ${tokens.accessToken}`,
    body: { file: 'data:image/png;base64,secret', cookie: 'hidden-cookie' },
  });
  const logs = db.read().auditLogs.slice(200);
  const failedLogin = logs.find(
    (entry) => entry.actorEmail === 'nobody@example.com'
  );
  expect(failedLogin).toMatchObject({
    actorId: null,
    actorName: null,
    statusCode: 401,
    params: JSON.stringify({ email: 'nobody@example.com' }),
  });
  const serialized = JSON.stringify(logs);
  for (const secret of [
    DEMO_PASSWORD,
    'NeverStoreThis123!',
    'hidden-secret',
    'hidden-cookie',
    'data:image',
    tokens.accessToken,
    tokens.refreshToken,
  ]) {
    expect(serialized).not.toContain(secret);
  }
});

test('a storage failure returns 507 without committing tokens, account changes or success logs', async () => {
  const { api, db, setFull, saved } = await fixture();
  const before = db.read();
  const storedBefore = saved();
  setFull();
  const response = await api.handle({
    method: 'POST',
    path: '/auth/login',
    body: { email: 'super@example.com', password: DEMO_PASSWORD },
  });
  expect(response.status).toBe(507);
  expect(code(response)).toBe('DEMO_STORAGE_FULL');
  expect(db.read()).toEqual(before);
  expect(saved()).toBe(storedBefore);
});

test('login does not accept a password another database changed during hashing', async () => {
  const fixtureA = await fixture();
  const dbB = await createDemoDatabase({
    storage: fixtureA.storage,
    now: fixtureA.now,
  });
  let sequence = 0;
  const apiB = createDemoApi(dbB, {
    now: fixtureA.now,
    token: () => `tab-b-token-${++sequence}`,
  });
  const loginB = await apiB.handle({
    method: 'POST',
    path: '/auth/login',
    body: { email: 'super@example.com', password: DEMO_PASSWORD },
  });
  const tokensB = (loginB.body as { data: AuthTokens }).data;
  const gate = pauseNextDigest();
  try {
    const pending = fixtureA.api.handle({
      method: 'POST',
      path: '/auth/login',
      body: { email: 'super@example.com', password: DEMO_PASSWORD },
    });
    await gate.started;
    expect(
      (
        await apiB.handle({
          method: 'PUT',
          path: '/me/password',
          auth: `Bearer ${tokensB.accessToken}`,
          body: {
            currentPassword: DEMO_PASSWORD,
            newPassword: 'TabBChanged123!',
          },
        })
      ).status
    ).toBe(204);
    const changed = dbB.read();
    gate.release();
    const result = await pending;
    expect(result.status).toBe(409);
    expect(code(result)).toBe('CONFLICT');
    expect(fixtureA.db.read().credentials).toEqual(changed.credentials);
    expect(fixtureA.db.read().sessions).toEqual(changed.sessions);
    expect(fixtureA.db.read().auditLogs.slice(-1)[0]).toMatchObject({
      statusCode: 409,
      actorId: null,
    });
  } finally {
    gate.restore();
  }
});

test.each([
  ['status', 403, 'ACCOUNT_INACTIVE'],
  ['email', 409, 'CONFLICT'],
] as const)(
  'login rechecks current account %s at commit instead of adding an obsolete session',
  async (field, status, errorCode) => {
    const fixtureA = await fixture();
    const dbB = await createDemoDatabase({
      storage: fixtureA.storage,
      now: fixtureA.now,
    });
    const gate = pauseNextDigest();
    try {
      const pending = fixtureA.api.handle({
        method: 'POST',
        path: '/auth/login',
        body: { email: 'super@example.com', password: DEMO_PASSWORD },
      });
      await gate.started;
      dbB.transaction((draft) => {
        if (field === 'status') draft.admins[0].status = 'inactive';
        else draft.admins[0].email = 'changed@example.com';
      });
      gate.release();
      const result = await pending;
      expect(result.status).toBe(status);
      expect(code(result)).toBe(errorCode);
      expect(fixtureA.db.read().sessions).toHaveLength(0);
    } finally {
      gate.restore();
    }
  }
);

test.each(['login', 'password'] as const)(
  '%s cannot commit an obsolete operation after another database resets the seed',
  async (operation) => {
    const fixtureA = await fixture();
    const tokens =
      operation === 'password' ? await fixtureA.login() : undefined;
    const dbB = await createDemoDatabase({
      storage: fixtureA.storage,
      now: fixtureA.now,
    });
    const gate = pauseNextDigest();
    try {
      const pending = fixtureA.api.handle(
        operation === 'login'
          ? {
              method: 'POST',
              path: '/auth/login',
              body: { email: 'super@example.com', password: DEMO_PASSWORD },
            }
          : {
              method: 'PUT',
              path: '/me/password',
              auth: `Bearer ${tokens?.accessToken}`,
              body: {
                currentPassword: DEMO_PASSWORD,
                newPassword: 'BeforeReset123!',
              },
            }
      );
      await gate.started;
      fixtureA.advance(1);
      await dbB.reset();
      const reset = dbB.read();
      gate.release();
      const result = await pending;
      expect(result.status).toBe(409);
      expect(code(result)).toBe('CONFLICT');
      const latest = fixtureA.db.read();
      expect(latest.seededAt).toBe(reset.seededAt);
      expect(latest.credentials).toEqual(reset.credentials);
      expect(latest.sessions).toEqual([]);
      expect(latest.auditLogs.slice(-1)[0].statusCode).toBe(409);
    } finally {
      gate.restore();
    }
  }
);

test.each(['logout', 'password'] as const)(
  'a password change cannot overwrite a %s in another database while its digest is pending',
  async (operation) => {
    const fixtureA = await fixture();
    const tokens = await fixtureA.login();
    const dbB = await createDemoDatabase({
      storage: fixtureA.storage,
      now: fixtureA.now,
    });
    const apiB = createDemoApi(dbB, { now: fixtureA.now });
    const gate = pauseNextDigest();
    try {
      const pending = fixtureA.api.handle({
        method: 'PUT',
        path: '/me/password',
        auth: `Bearer ${tokens.accessToken}`,
        body: { currentPassword: DEMO_PASSWORD, newPassword: 'LateChange123!' },
      });
      await gate.started;
      const changed = await apiB.handle(
        operation === 'logout'
          ? {
              method: 'POST',
              path: '/auth/logout',
              body: { refreshToken: tokens.refreshToken },
            }
          : {
              method: 'PUT',
              path: '/me/password',
              auth: `Bearer ${tokens.accessToken}`,
              body: {
                currentPassword: DEMO_PASSWORD,
                newPassword: 'OtherChange123!',
              },
            }
      );
      expect(changed.status).toBe(204);
      const beforeRelease = dbB.read();
      gate.release();
      const result = await pending;
      expect(result.status).toBe(operation === 'logout' ? 401 : 409);
      expect(code(result)).toBe(
        operation === 'logout' ? 'UNAUTHORIZED' : 'CONFLICT'
      );
      expect(fixtureA.db.read().credentials).toEqual(beforeRelease.credentials);
      expect(fixtureA.db.read().sessions).toEqual(beforeRelease.sessions);
      expect(fixtureA.db.read().auditLogs.slice(-1)[0].statusCode).toBe(
        result.status
      );
    } finally {
      gate.restore();
    }
  }
);

test('password commits recheck access expiration after asynchronous hashing', async () => {
  const { api, db, login, advance } = await fixture();
  const tokens = await login();
  const before = db.read().credentials;
  const gate = pauseNextDigest();
  try {
    const pending = api.handle({
      method: 'PUT',
      path: '/me/password',
      auth: `Bearer ${tokens.accessToken}`,
      body: {
        currentPassword: DEMO_PASSWORD,
        newPassword: 'ExpiredChange123!',
      },
    });
    await gate.started;
    advance(1001);
    gate.release();
    const result = await pending;
    expect(result.status).toBe(401);
    expect(code(result)).toBe('TOKEN_EXPIRED');
    expect(db.read().credentials).toEqual(before);
  } finally {
    gate.restore();
  }
});

test('storage synchronization failures return a 507 envelope at the handle boundary', async () => {
  const { api, setUnreadable } = await fixture();
  setUnreadable();
  const result = await api.handle({ method: 'GET', path: '/me' });
  expect(result.status).toBe(507);
  expect(code(result)).toBe('DEMO_STORAGE_FULL');
});

test('sequential failed logins in two tabs preserve both audit entries', async () => {
  const first = await fixture();
  const secondDb = await createDemoDatabase({
    storage: first.storage,
    now: first.now,
  });
  const secondApi = createDemoApi(secondDb, { now: first.now });
  for (const [api, email] of [
    [secondApi, 'tab-b@example.com'],
    [first.api, 'tab-a@example.com'],
  ] as const) {
    const result = await api.handle({
      method: 'POST',
      path: '/auth/login',
      body: { email, password: 'incorrect' },
    });
    expect(result.status).toBe(401);
  }
  const logs = first.db.read().auditLogs.slice(-2);
  expect(logs.map((entry) => entry.actorEmail)).toEqual([
    'tab-b@example.com',
    'tab-a@example.com',
  ]);
  expect(logs.map((entry) => entry.id)).toEqual([201, 202]);
  expect(secondDb.read()).toEqual(first.db.read());
});

test('a successful commit is not reported as rolled back because of a subsequent storage read failure', async () => {
  const { api, db, storage } = await fixture();
  const read = storage.getItem.bind(storage);
  const write = storage.setItem.bind(storage);
  let committed = false;
  const readSpy = vi.spyOn(storage, 'getItem').mockImplementation(() => {
    if (committed) throw new Error('Reads blocked after commit');
    return read();
  });
  const writeSpy = vi
    .spyOn(storage, 'setItem')
    .mockImplementation((key, value) => {
      write(key, value);
      committed = true;
    });
  try {
    const result = await api.handle({
      method: 'POST',
      path: '/auth/login',
      body: { email: 'super@example.com', password: DEMO_PASSWORD },
    });
    expect(result.status).toBe(200);
    expect((await api.handle({ method: 'GET', path: '/me' })).status).toBe(507);
  } finally {
    readSpy.mockRestore();
    writeSpy.mockRestore();
  }
  expect(db.read().sessions).toHaveLength(1);
  expect(db.read().auditLogs.slice(-1)[0].statusCode).toBe(200);
});

const categoryValues: CategoryInput = {
  code: 'CATEGORY_NEW',
  name: '새 분류',
  sortOrder: 0,
  isActive: true,
  description: '합성 분류 설명',
};

test.each(['super', 'admin'])(
  '%s can create, edit, list and delete a category with atomic audit records',
  async (role) => {
    const { api, db, login } = await fixture();
    const tokens = await login(`${role}@example.com`);
    const auth = `Bearer ${tokens.accessToken}`;
    const created = await api.handle({
      method: 'POST',
      path: '/categories',
      auth,
      body: categoryValues,
    });
    const category = (created.body as DataResponse<Category>).data;
    expect(created.status).toBe(201);
    expect(category).toEqual({
      ...categoryValues,
      id: 9,
      createdAt: '2026-11-03T10:00:00.000Z',
    });
    const path = `/categories/${category.id}`;
    const edited = await api.handle({
      method: 'PATCH',
      path,
      auth,
      body: { code: category.code, name: '수정 분류', isActive: false },
    });
    expect(edited.status).toBe(200);
    expect((edited.body as DataResponse<Category>).data).toEqual({
      ...category,
      name: '수정 분류',
      isActive: false,
    });
    const list = await api.handle({ method: 'GET', path: '/categories', auth });
    const listed = list.body as ListResponse<Category>;
    expect(list.status).toBe(200);
    expect(listed.pagination).toEqual({
      page: 1,
      limit: 9,
      total: 9,
      pages: 1,
    });
    expect(listed.data.map((entry) => entry.sortOrder)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(listed.data[0].isActive).toBe(false);
    expect(await api.handle({ method: 'DELETE', path, auth })).toEqual({
      status: 204,
    });
    expect(db.read().categories).toHaveLength(8);
    expect(db.read().auditLogs.slice(-3)).toMatchObject([
      {
        method: 'POST',
        path: '/categories',
        statusCode: 201,
        actorId: tokens.user.id,
        params: '{"id":9}',
      },
      {
        method: 'PATCH',
        path,
        statusCode: 200,
        actorId: tokens.user.id,
        params: '{"changedFields":["name","isActive"],"isActive":false}',
      },
      {
        method: 'DELETE',
        path,
        statusCode: 204,
        actorId: tokens.user.id,
        params: null,
      },
    ]);
  }
);

test('category lists return every active and inactive row in stable sort order without read auditing', async () => {
  const { api, db, login } = await fixture();
  const tokens = await login('manager@example.com');
  db.transaction((draft) => {
    draft.categories[0].sortOrder = 3;
    draft.categories[1].sortOrder = 0;
    draft.categories[2].sortOrder = 3;
  });
  const before = db.read();
  const response = await api.handle({
    method: 'GET',
    path: '/categories',
    auth: `Bearer ${tokens.accessToken}`,
  });
  const body = response.body as ListResponse<Category>;
  expect(body.data.map((entry) => entry.id)).toEqual([2, 1, 3, 4, 5, 6, 7, 8]);
  expect(body.data.filter((entry) => !entry.isActive)).toHaveLength(2);
  expect(db.read().auditLogs).toEqual(before.auditLogs);
});

test.each(['active', 'pending', 'paused', 'closed'] as const)(
  'a category referenced by an item in state %s cannot be deleted',
  async (status) => {
    const { api, db, login } = await fixture();
    const tokens = await login();
    const auth = `Bearer ${tokens.accessToken}`;
    const created = await api.handle({
      method: 'POST',
      path: '/categories',
      auth,
      body: { ...categoryValues, isActive: false },
    });
    const category = (created.body as DataResponse<Category>).data;
    db.transaction((draft) => {
      draft.items[0].categoryId = category.id;
      draft.items[0].status = status;
    });
    const before = db.read();
    const response = await api.handle({
      method: 'DELETE',
      path: `/categories/${category.id}`,
      auth,
    });
    expect(response.status).toBe(409);
    expect(code(response)).toBe('CATEGORY_IN_USE');
    expect(db.read().categories).toEqual(before.categories);
    expect(db.read().items).toEqual(before.items);
    expect(db.read().auditLogs.slice(-1)[0].statusCode).toBe(409);
  }
);

test('category validation, duplicate codes and immutable codes return field errors without modifying data', async () => {
  const { api, db, login } = await fixture();
  const tokens = await login();
  const auth = `Bearer ${tokens.accessToken}`;
  const before = db.read().categories;
  const badInputs = [
    null,
    { ...categoryValues, code: 'CATEGORY-BAD' },
    { ...categoryValues, name: ' ' },
    { ...categoryValues, sortOrder: '0' },
    { ...categoryValues, sortOrder: Number.MAX_SAFE_INTEGER + 1 },
    { ...categoryValues, isActive: 'true' },
    { ...categoryValues, description: '설'.repeat(201) },
    { ...categoryValues, code: before[0].code },
  ];
  for (const body of badInputs) {
    const response = await api.handle({
      method: 'POST',
      path: '/categories',
      auth,
      body,
    });
    expect(response.status).toBe(422);
    expect(code(response)).toBe('VALIDATION_FAILED');
    expect(
      Object.keys(
        (response.body as { error: { fields: Record<string, string> } }).error
          .fields
      )
    ).not.toHaveLength(0);
    expect(db.read().categories).toEqual(before);
  }
  const changedCode = await api.handle({
    method: 'PATCH',
    path: '/categories/1',
    auth,
    body: { code: 'CHANGED_CODE' },
  });
  expect(changedCode.status).toBe(422);
  expect(
    (changedCode.body as { error: { fields: Record<string, string> } }).error
      .fields.code
  ).toBeTruthy();
  expect(db.read().categories).toEqual(before);
});

test('super can edit plan values while preserving code and updating its timestamp', async () => {
  const { api, db, login, advance, now } = await fixture();
  const tokens = await login();
  const before = db.read().plans[0];
  advance(1);
  const response = await api.handle({
    method: 'PATCH',
    path: '/plans/1',
    auth: `Bearer ${tokens.accessToken}`,
    body: {
      name: '수정 요금',
      unitPrice: 0,
      unitCost: Number.MAX_SAFE_INTEGER,
      code: before.code,
    },
  });
  expect(response.status).toBe(200);
  expect((response.body as DataResponse<Plan>).data).toEqual({
    ...before,
    name: '수정 요금',
    unitPrice: 0,
    unitCost: Number.MAX_SAFE_INTEGER,
    updatedAt: new Date(now()).toISOString(),
  });
  expect(db.read().auditLogs.slice(-1)[0]).toMatchObject({
    method: 'PATCH',
    path: '/plans/1',
    statusCode: 200,
    actorId: tokens.user.id,
    params:
      '{"changedFields":["name","unitPrice","unitCost"],"unitPrice":0,"unitCost":9007199254740991}',
  });
});

test.each(['admin', 'manager'])(
  '%s cannot update plans and a manager cannot mutate categories',
  async (role) => {
    const { api, db, login } = await fixture();
    const tokens = await login(`${role}@example.com`);
    const auth = `Bearer ${tokens.accessToken}`;
    const before = db.read();
    const plan = await api.handle({
      method: 'PATCH',
      path: '/plans/1',
      auth,
      body: { name: '금지된 변경' },
    });
    expect(plan.status).toBe(403);
    expect(code(plan)).toBe('FORBIDDEN');
    if (role === 'manager') {
      for (const request of [
        { method: 'POST', path: '/categories' },
        { method: 'PATCH', path: '/categories/1' },
        { method: 'DELETE', path: '/categories/1' },
      ]) {
        const response = await api.handle({
          ...request,
          auth,
          body: categoryValues,
        });
        expect(response.status).toBe(403);
        expect(code(response)).toBe('FORBIDDEN');
      }
    }
    expect(db.read().plans).toEqual(before.plans);
    expect(db.read().categories).toEqual(before.categories);
  }
);

test('plan validation rejects bad numbers, missing names, and attempts to change code', async () => {
  const { api, db, login } = await fixture();
  const tokens = await login();
  const auth = `Bearer ${tokens.accessToken}`;
  const before = db.read().plans;
  for (const body of [
    null,
    { name: ' ' },
    { name: '가'.repeat(31) },
    { unitPrice: '0' },
    { unitPrice: 0.1 },
    { unitCost: -1 },
    { unitCost: Number.MAX_SAFE_INTEGER + 1 },
    { code: 'CHANGED_CODE' },
  ]) {
    const response = await api.handle({
      method: 'PATCH',
      path: '/plans/1',
      auth,
      body,
    });
    expect(response.status).toBe(422);
    expect(code(response)).toBe('VALIDATION_FAILED');
    expect(db.read().plans).toEqual(before);
  }
});

test('new mutations validate ids and queries while unrelated unimplemented routes stay 404', async () => {
  const { api, login } = await fixture();
  const tokens = await login();
  const auth = `Bearer ${tokens.accessToken}`;
  for (const request of [
    { method: 'PATCH', path: '/categories/99999' },
    { method: 'DELETE', path: '/categories/99999' },
    { method: 'PATCH', path: '/plans/99999' },
    { method: 'PATCH', path: '/categories/0' },
    { method: 'PATCH', path: '/plans/not-an-id' },
    { method: 'DELETE', path: '/categories/9007199254740992' },
    { method: 'POST', path: '/plans' },
    { method: 'DELETE', path: '/plans/1' },
    { method: 'GET', path: '/categories/1' },
  ]) {
    const response = await api.handle({
      ...request,
      auth,
      body: categoryValues,
    });
    expect(response.status).toBe(404);
    expect(code(response)).toBe('NOT_FOUND');
  }
  const query = await api.handle({
    method: 'POST',
    path: '/categories',
    auth,
    body: categoryValues,
    query: { unsupported: 'value' },
  });
  expect(query.status).toBe(422);
  expect(code(query)).toBe('VALIDATION_FAILED');
});

test.each([
  'create-category',
  'edit-category',
  'delete-category',
  'edit-plan',
] as const)(
  '%s returns 507 without committing data or audit records when persistence fails',
  async (operation) => {
    const { api, db, login, setFull, saved } = await fixture();
    const tokens = await login();
    const auth = `Bearer ${tokens.accessToken}`;
    const created = await api.handle({
      method: 'POST',
      path: '/categories',
      auth,
      body: categoryValues,
    });
    const category = (created.body as DataResponse<Category>).data;
    const before = db.read();
    const storedBefore = saved();
    setFull();
    const request =
      operation === 'create-category'
        ? {
            method: 'POST',
            path: '/categories',
            body: { ...categoryValues, code: 'ANOTHER_CATEGORY' },
          }
        : operation === 'edit-category'
        ? {
            method: 'PATCH',
            path: `/categories/${category.id}`,
            body: { name: '저장 실패 이름' },
          }
        : operation === 'delete-category'
        ? { method: 'DELETE', path: `/categories/${category.id}` }
        : { method: 'PATCH', path: '/plans/1', body: { unitPrice: 0 } };
    const response = await api.handle({ ...request, auth });
    expect(response.status).toBe(507);
    expect(code(response)).toBe('DEMO_STORAGE_FULL');
    expect(db.read()).toEqual(before);
    expect(saved()).toBe(storedBefore);
  }
);

test('category creation allocates ids and rejects duplicate codes from the latest transaction state', async () => {
  const { api, db, login } = await fixture();
  const tokens = await login();
  const auth = `Bearer ${tokens.accessToken}`;
  const transaction = db.transaction.bind(db);
  for (const duplicate of [false, true]) {
    const boundary = vi
      .spyOn(db, 'transaction')
      .mockImplementationOnce((change) => {
        transaction((draft) => {
          draft.categories.push({
            ...categoryValues,
            id: duplicate ? 11 : 9,
            code: duplicate ? 'DUPLICATE_CODE' : 'OTHER_TAB',
            createdAt: draft.seededAt,
          });
          draft.nextCategoryId = duplicate ? 12 : 10;
        });
        return transaction(change);
      });
    try {
      const response = await api.handle({
        method: 'POST',
        path: '/categories',
        auth,
        body: {
          ...categoryValues,
          code: duplicate ? 'DUPLICATE_CODE' : 'LOCAL_TAB',
        },
      });
      expect(response.status).toBe(duplicate ? 422 : 201);
      if (duplicate) expect(code(response)).toBe('VALIDATION_FAILED');
      else expect((response.body as DataResponse<Category>).data.id).toBe(10);
      const categories = db.read().categories;
      expect(new Set(categories.map((entry) => entry.id)).size).toBe(
        categories.length
      );
      expect(new Set(categories.map((entry) => entry.code)).size).toBe(
        categories.length
      );
    } finally {
      boundary.mockRestore();
    }
  }
});

test('category deletion rechecks references introduced after the request snapshot', async () => {
  const { api, db, login } = await fixture();
  const tokens = await login();
  const auth = `Bearer ${tokens.accessToken}`;
  const created = await api.handle({
    method: 'POST',
    path: '/categories',
    auth,
    body: categoryValues,
  });
  const category = (created.body as DataResponse<Category>).data;
  const transaction = db.transaction.bind(db);
  const boundary = vi
    .spyOn(db, 'transaction')
    .mockImplementationOnce((change) => {
      transaction((draft) => {
        draft.items[0].categoryId = category.id;
        draft.items[0].status = 'closed';
      });
      return transaction(change);
    });
  try {
    const response = await api.handle({
      method: 'DELETE',
      path: `/categories/${category.id}`,
      auth,
    });
    expect(response.status).toBe(409);
    expect(code(response)).toBe('CATEGORY_IN_USE');
    expect(db.read().categories.some((entry) => entry.id === category.id)).toBe(
      true
    );
    expect(db.read().items[0].categoryId).toBe(category.id);
  } finally {
    boundary.mockRestore();
  }
});

test.each(['category', 'plan'] as const)(
  '%s partial updates preserve fields from a newer transaction and detect removal',
  async (resource) => {
    const { api, db, login } = await fixture();
    const tokens = await login();
    const auth = `Bearer ${tokens.accessToken}`;
    const created = await api.handle({
      method: 'POST',
      path: '/categories',
      auth,
      body: categoryValues,
    });
    const category = (created.body as DataResponse<Category>).data;
    const path =
      resource === 'category' ? `/categories/${category.id}` : '/plans/1';
    const transaction = db.transaction.bind(db);
    for (const removed of [false, true]) {
      const boundary = vi
        .spyOn(db, 'transaction')
        .mockImplementationOnce((change) => {
          transaction((draft) => {
            if (resource === 'category') {
              if (removed)
                draft.categories = draft.categories.filter(
                  (entry) => entry.id !== category.id
                );
              else {
                const row = draft.categories.find(
                  (entry) => entry.id === category.id
                );
                if (!row) throw new Error('Missing category fixture');
                row.description = '다른 탭의 최신 설명';
              }
            } else if (removed)
              draft.plans = draft.plans.filter((entry) => entry.id !== 1);
            else draft.plans[0].unitCost = 4321;
          });
          return transaction(change);
        });
      try {
        const response = await api.handle({
          method: 'PATCH',
          path,
          auth,
          body: { name: '내가 수정한 이름' },
        });
        expect(response.status).toBe(removed ? 404 : 200);
        if (removed) expect(code(response)).toBe('NOT_FOUND');
        else if (resource === 'category')
          expect(
            (response.body as DataResponse<Category>).data.description
          ).toBe('다른 탭의 최신 설명');
        else
          expect((response.body as DataResponse<Plan>).data.unitCost).toBe(
            4321
          );
      } finally {
        boundary.mockRestore();
      }
    }
  }
);

test.each(['category', 'plan'] as const)(
  '%s mutations recheck the current role inside the committing transaction',
  async (resource) => {
    const { api, db, login } = await fixture();
    const tokens = await login();
    const transaction = db.transaction.bind(db);
    const before = db.read();
    const boundary = vi
      .spyOn(db, 'transaction')
      .mockImplementationOnce((change) => {
        transaction((draft) => {
          draft.admins[0].role = 'manager';
        });
        return transaction(change);
      });
    try {
      const response = await api.handle({
        method: 'PATCH',
        path: resource === 'category' ? '/categories/1' : '/plans/1',
        auth: `Bearer ${tokens.accessToken}`,
        body: { name: '허용되지 않는 이름' },
      });
      expect(response.status).toBe(403);
      expect(code(response)).toBe('FORBIDDEN');
      expect(db.read().categories).toEqual(before.categories);
      expect(db.read().plans).toEqual(before.plans);
      expect(db.read().auditLogs.slice(-1)[0].statusCode).toBe(403);
    } finally {
      boundary.mockRestore();
    }
  }
);

test.each([
  ['expired', 401, 'TOKEN_EXPIRED'],
  ['revoked', 401, 'UNAUTHORIZED'],
  ['inactive', 403, 'ACCOUNT_INACTIVE'],
  ['password-required', 403, 'PASSWORD_CHANGE_REQUIRED'],
] as const)(
  'catalog mutations reject a session that becomes %s before commit',
  async (scenario, status, expectedCode) => {
    const { api, db, login, advance } = await fixture();
    const tokens = await login();
    const before = db.read();
    const transaction = db.transaction.bind(db);
    const boundary = vi
      .spyOn(db, 'transaction')
      .mockImplementationOnce((change) => {
        if (scenario === 'expired') advance(1000);
        else
          transaction((draft) => {
            if (scenario === 'revoked') {
              draft.sessions = draft.sessions.filter(
                (session) => session.accessToken !== tokens.accessToken
              );
            } else if (scenario === 'inactive')
              draft.admins[0].status = 'inactive';
            else draft.credentials[0].mustChangePassword = true;
          });
        return transaction(change);
      });
    try {
      const response = await api.handle({
        method: 'PATCH',
        path: '/plans/1',
        auth: `Bearer ${tokens.accessToken}`,
        body: { name: '세션 변경 후 이름' },
      });
      expect(response.status).toBe(status);
      expect(code(response)).toBe(expectedCode);
      expect(db.read().plans).toEqual(before.plans);
      expect(db.read().categories).toEqual(before.categories);
      expect(db.read().auditLogs.slice(-1)[0].statusCode).toBe(status);
    } finally {
      boundary.mockRestore();
    }
  }
);

test('category id exhaustion returns a conflict without persisting an invalid id', async () => {
  const { api, db, login } = await fixture();
  const tokens = await login();
  db.transaction((draft) => {
    draft.nextCategoryId = Number.MAX_SAFE_INTEGER;
  });
  const before = db.read().categories;
  const response = await api.handle({
    method: 'POST',
    path: '/categories',
    auth: `Bearer ${tokens.accessToken}`,
    body: categoryValues,
  });
  expect(response.status).toBe(409);
  expect(code(response)).toBe('CONFLICT');
  expect(db.read().categories).toEqual(before);
});
