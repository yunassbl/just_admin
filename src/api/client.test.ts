import { vi, type Mock } from 'vitest';
import type { AuthTokens, SessionUser } from './contracts';
import { ApiError, PublicApiClient } from './client';
import { createSessionStore, SessionStore } from '../auth/session';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '데모 관리자',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};

function authTokens(suffix: string, account = user): AuthTokens {
  return {
    accessToken: `access-${suffix}`,
    refreshToken: `refresh-${suffix}`,
    expiresIn: 900,
    user: account,
  };
}

function createSession(loggedIn = true) {
  const session = createSessionStore({
    storage: {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    },
  });
  if (loggedIn) session.set(authTokens('old'));
  return session;
}

function response(body: unknown, status = 200): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as Response;
}

function apiFailure(code: string, status = 401) {
  return response({ error: { code, message: `message:${code}` } }, status);
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function clientWith(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
  session: SessionStore = createSession()
) {
  const fetcher = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init)
  );
  return {
    client: new PublicApiClient({
      baseUrl: '/public-api/',
      session,
      fetch: fetcher as typeof fetch,
    }),
    session,
    fetcher,
  };
}

async function waitUntil(predicate: () => boolean) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (predicate()) return;
    await Promise.resolve();
  }
  throw new Error('Expected request was not started');
}

function csvResponse(blob: Blob, type = 'text/csv; charset=utf-8') {
  return {
    status: 200,
    ok: true,
    headers: new Headers({ 'Content-Type': type }),
    blob: vi.fn().mockResolvedValue(blob),
    json: vi.fn(),
  } as unknown as Response;
}

test('downloads CSV as an unchanged Blob, with authentication and without JSON decoding', async () => {
  const blob = new Blob(['\uFEFF코드,이름\r\nITEM-1,예시\r\n'], {
    type: 'text/csv; charset=utf-8',
  });
  const reply = csvResponse(blob);
  const { client, fetcher } = clientWith(async () => reply);
  await expect(client.download('/exports/1/file')).resolves.toBe(blob);
  expect(reply.blob).toHaveBeenCalledTimes(1);
  expect(reply.json).not.toHaveBeenCalled();
  expect(fetcher.mock.calls[0][1]?.headers).toEqual({
    Accept: 'text/csv',
    Authorization: 'Bearer access-old',
  });
});

test.each(['text/html', 'application/json', 'text/csv-invalid'])(
  'rejects a successful non-CSV response (%s) without creating a file',
  async (type) => {
    const reply = csvResponse(new Blob(['wrong']), type);
    const { client } = clientWith(async () => reply);
    await expect(client.download('/exports/1/file')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      status: 502,
    });
    expect(reply.blob).not.toHaveBeenCalled();
  }
);

test('preserves structured export errors and retries a CSV download once after JSON token refresh', async () => {
  const blob = new Blob(['\uFEFF코드\r\n']);
  let pending = true;
  const { client, fetcher } = clientWith(async (url, init) => {
    if (url.endsWith('/auth/refresh')) {
      expect(init?.headers).toMatchObject({ Accept: 'application/json' });
      return response({ data: authTokens('new') });
    }
    if (pending) return apiFailure('EXPORT_NOT_READY', 409);
    return (init?.headers as Record<string, string>).Authorization ===
      'Bearer access-old'
      ? apiFailure('TOKEN_EXPIRED')
      : csvResponse(blob);
  });
  const sessionActive = client.captureSession();
  await expect(client.download('/exports/1/file')).rejects.toMatchObject({
    code: 'EXPORT_NOT_READY',
    status: 409,
  });
  pending = false;
  await expect(client.download('/exports/1/file')).resolves.toBe(blob);
  expect(sessionActive()).toBe(true);
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/public-api/exports/1/file',
    '/public-api/exports/1/file',
    '/public-api/auth/refresh',
    '/public-api/exports/1/file',
  ]);
});

test.each(['logout', 'replacement', 'reset'])(
  'discards a late CSV body after %s and invalidates a captured session',
  async (change) => {
    const pending = deferred<Blob>();
    const reply = csvResponse(new Blob());
    (reply.blob as Mock).mockReturnValue(pending.promise);
    const { client, session } = clientWith(async (url) =>
      url.endsWith('/auth/logout') ? response(undefined, 204) : reply
    );
    const active = client.captureSession();
    const request = client.download('/exports/1/file');
    const rejected = expect(request).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    await waitUntil(() => (reply.blob as Mock).mock.calls.length === 1);
    if (change === 'logout') await client.signOut();
    else if (change === 'replacement') session.set(authTokens('other'));
    else session.advanceEpoch();
    expect(active()).toBe(false);
    pending.resolve(new Blob(['late']));
    await rejected;
  }
);

test('does not revive a captured login after signing into the same account again', async () => {
  const { client } = clientWith(async (url) =>
    url.endsWith('/auth/logout')
      ? response(undefined, 204)
      : response({ data: authTokens('again') })
  );
  const active = client.captureSession();
  await client.signOut();
  await client.signIn(user.email, 'example');
  expect(active()).toBe(false);
  expect(client.captureSession()()).toBe(true);
});

test('sends query values and JSON bodies, handles 204, and preserves API field errors', async () => {
  const replies = [
    response({ data: [] }),
    response(undefined, 204),
    response(
      {
        error: {
          code: 'VALIDATION_FAILED',
          message: '입력 확인',
          fields: { name: '필수' },
        },
      },
      422
    ),
  ];
  const { client, fetcher } = clientWith(async () => {
    const next = replies.shift();
    if (!next) throw new Error('Unexpected request');
    return next;
  });
  await expect(
    client.get('/items', { q: '한 글', page: 0, skip: undefined })
  ).resolves.toEqual({ data: [] });
  expect(fetcher.mock.calls[0][0]).toBe(
    '/public-api/items?q=%ED%95%9C+%EA%B8%80&page=0'
  );
  expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({
    Authorization: 'Bearer access-old',
  });
  await expect(client.delete('/items/1')).resolves.toBeUndefined();
  await expect(client.patch('/items/1', { name: '' })).rejects.toMatchObject({
    status: 422,
    code: 'VALIDATION_FAILED',
    message: '입력 확인',
    fields: { name: '필수' },
  });
  expect(fetcher.mock.calls[2][1]?.body).toBe('{"name":""}');
});

test('sends FormData unchanged without a JSON content type and keeps JSON calls unchanged', async () => {
  const form = new FormData();
  form.append('purpose', 'item-attachment');
  form.append(
    'file',
    new File(['example'], 'example.txt', { type: 'text/plain' })
  );
  const metadata = { data: { id: 25, name: 'example.txt', size: 7 } };
  const { client, fetcher } = clientWith(async () => response(metadata, 201));
  await expect(client.post('/uploads', form)).resolves.toEqual(metadata);
  expect(fetcher.mock.calls[0][1]?.body).toBe(form);
  expect(fetcher.mock.calls[0][1]?.headers).toEqual({
    Accept: 'application/json',
    Authorization: 'Bearer access-old',
  });
  await client.post('/uploads', {
    purpose: 'item-attachment',
    name: 'metadata',
  });
  expect(fetcher.mock.calls[1][1]).toMatchObject({
    body: '{"purpose":"item-attachment","name":"metadata"}',
    headers: { 'Content-Type': 'application/json' },
  });
  expect(form.getAll('purpose')).toEqual(['item-attachment']);
  expect(form.getAll('file')).toHaveLength(1);
});

test('retries an expired upload once with the same FormData after one JSON token refresh', async () => {
  const form = new FormData();
  form.append('purpose', 'post-image');
  const { client, fetcher } = clientWith(async (url, init) => {
    if (url.endsWith('/auth/refresh')) {
      expect(init?.body).toBe('{"refreshToken":"refresh-old"}');
      return response({ data: authTokens('fresh') });
    }
    expect(init?.body).toBe(form);
    expect(init?.headers).not.toHaveProperty('Content-Type');
    return (init?.headers as Record<string, string>).Authorization ===
      'Bearer access-old'
      ? apiFailure('TOKEN_EXPIRED')
      : response({ data: { id: 1 } }, 201);
  });
  await expect(client.post('/uploads', form)).resolves.toEqual({
    data: { id: 1 },
  });
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/public-api/uploads',
    '/public-api/auth/refresh',
    '/public-api/uploads',
  ]);
  expect(fetcher.mock.calls[0][1]?.body).toBe(fetcher.mock.calls[2][1]?.body);
  expect(form.getAll('purpose')).toEqual(['post-image']);
});

test('ignores a completed upload response after another account replaces its epoch', async () => {
  const pending = deferred<Response>();
  const form = new FormData();
  form.append('purpose', 'item-attachment');
  const { client, session, fetcher } = clientWith(async () => pending.promise);
  const uploading = client.post('/uploads', form);
  const rejected = expect(uploading).rejects.toMatchObject({
    code: 'SESSION_CHANGED',
  });
  session.set(authTokens('other', { ...user, id: 2 }));
  pending.resolve(response({ data: { id: 1 } }, 201));
  await rejected;
  expect(session.getSnapshot()?.user.id).toBe(2);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('does not retry an upload when logout wins a pending token refresh', async () => {
  const pendingRefresh = deferred<Response>();
  const form = new FormData();
  form.append('purpose', 'item-attachment');
  const { client, session, fetcher } = clientWith(async (url) => {
    if (url.endsWith('/auth/refresh')) return pendingRefresh.promise;
    if (url.endsWith('/auth/logout')) return response(undefined, 204);
    return apiFailure('TOKEN_EXPIRED');
  });
  const uploading = client.post('/uploads', form);
  const rejected = expect(uploading).rejects.toMatchObject({
    code: 'SESSION_CHANGED',
  });
  await waitUntil(() =>
    fetcher.mock.calls.some(([url]) => String(url).endsWith('/auth/refresh'))
  );
  await client.signOut();
  pendingRefresh.resolve(response({ data: authTokens('late') }));
  await rejected;
  expect(
    fetcher.mock.calls.filter(([url]) => String(url).endsWith('/uploads'))
  ).toHaveLength(1);
  expect(session.getSnapshot()).toBeNull();
});

test('shares one token refresh between concurrent expired requests, including loadMe', async () => {
  const refreshing = deferred<Response>();
  const refreshedUser = { ...user, name: '갱신된 이름' };
  let refreshCalls = 0;
  const { client, session, fetcher } = clientWith(async (url, init) => {
    if (url.endsWith('/auth/refresh')) {
      refreshCalls += 1;
      expect(JSON.parse(String(init?.body))).toEqual({
        refreshToken: 'refresh-old',
      });
      return refreshing.promise;
    }
    if (
      (init?.headers as Record<string, string>).Authorization ===
      'Bearer access-old'
    ) {
      return apiFailure('TOKEN_EXPIRED');
    }
    return response({ data: url.endsWith('/me') ? refreshedUser : ['item'] });
  });
  const items = client.get('/items');
  const me = client.loadMe();
  await waitUntil(() => refreshCalls === 1);
  refreshing.resolve(response({ data: authTokens('fresh') }));
  await expect(items).resolves.toEqual({ data: ['item'] });
  await expect(me).resolves.toEqual(refreshedUser);
  expect(refreshCalls).toBe(1);
  expect(fetcher).toHaveBeenCalledTimes(5);
  expect(session.getSnapshot()?.accessToken).toBe('access-fresh');
  expect(session.getSnapshot()?.user.name).toBe('갱신된 이름');
});

test('accepts a successful in-flight GET when only another request refreshed the same session', async () => {
  const delayedGet = deferred<Response>();
  let refreshCalls = 0;
  const { client, session } = clientWith(async (url, init) => {
    if (url.endsWith('/slow')) return delayedGet.promise;
    if (url.endsWith('/auth/refresh')) {
      refreshCalls += 1;
      return response({ data: authTokens('fresh') });
    }
    return (init?.headers as Record<string, string>).Authorization ===
      'Bearer access-old'
      ? apiFailure('TOKEN_EXPIRED')
      : response({ data: ['fresh'] });
  });
  const slow = client.get('/slow');
  await client.get('/items');
  expect(session.getSnapshot()?.accessToken).toBe('access-fresh');
  delayedGet.resolve(response({ data: ['slow-but-valid'] }));
  await expect(slow).resolves.toEqual({ data: ['slow-but-valid'] });
  expect(refreshCalls).toBe(1);
});

test('reuses a completed refresh for a delayed expired response', async () => {
  const delayed = deferred<Response>();
  let slowCalls = 0;
  let refreshCalls = 0;
  const { client } = clientWith(async (url, init) => {
    if (url.endsWith('/auth/refresh')) {
      refreshCalls += 1;
      return response({ data: authTokens('fresh') });
    }
    if (url.endsWith('/slow') && ++slowCalls === 1) return delayed.promise;
    return (init?.headers as Record<string, string>).Authorization ===
      'Bearer access-old'
      ? apiFailure('TOKEN_EXPIRED')
      : response({ data: [] });
  });
  const slow = client.get('/slow');
  await client.get('/items');
  delayed.resolve(apiFailure('TOKEN_EXPIRED'));
  await expect(slow).resolves.toEqual({ data: [] });
  expect(refreshCalls).toBe(1);
  expect(slowCalls).toBe(2);
});

test('clears the session on shared refresh failure without repeating the refresh', async () => {
  const refreshing = deferred<Response>();
  let refreshCalls = 0;
  const { client, session } = clientWith(async (url) => {
    if (url.endsWith('/auth/refresh')) {
      refreshCalls += 1;
      return refreshing.promise;
    }
    return apiFailure('TOKEN_EXPIRED');
  });
  const outcomes = Promise.allSettled([client.get('/one'), client.get('/two')]);
  await waitUntil(() => refreshCalls === 1);
  refreshing.resolve(apiFailure('UNAUTHORIZED'));
  const results = await outcomes;
  expect(results.map((result) => result.status)).toEqual([
    'rejected',
    'rejected',
  ]);
  expect(refreshCalls).toBe(1);
  expect(session.getSnapshot()).toBeNull();
});

test('retries a request at most once even when its new token is rejected', async () => {
  const { client, session, fetcher } = clientWith(async (url) =>
    url.endsWith('/auth/refresh')
      ? response({ data: authTokens('fresh') })
      : apiFailure('TOKEN_EXPIRED')
  );
  await expect(client.get('/items')).rejects.toMatchObject({
    code: 'TOKEN_EXPIRED',
  });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(session.getSnapshot()).toBeNull();
});

test('does not accept a refresh response for a different account', async () => {
  const { client, session, fetcher } = clientWith(async (url) =>
    url.endsWith('/auth/refresh')
      ? response({ data: authTokens('wrong-account', { ...user, id: 2 }) })
      : apiFailure('TOKEN_EXPIRED')
  );
  await expect(client.get('/items')).rejects.toMatchObject({
    code: 'INVALID_RESPONSE',
  });
  expect(session.getSnapshot()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test('an old token rejection cannot clear a token already replaced by another request', async () => {
  const delayed = deferred<Response>();
  const { client, session } = clientWith(async (url, init) => {
    if (url.endsWith('/slow')) return delayed.promise;
    if (url.endsWith('/auth/refresh'))
      return response({ data: authTokens('fresh') });
    return (init?.headers as Record<string, string>).Authorization ===
      'Bearer access-old'
      ? apiFailure('TOKEN_EXPIRED')
      : response({ data: [] });
  });
  const slow = client.get('/slow');
  const rejected = expect(slow).rejects.toMatchObject({
    code: 'SESSION_CHANGED',
  });
  await client.get('/items');
  delayed.resolve(apiFailure('UNAUTHORIZED'));
  await rejected;
  expect(session.getSnapshot()?.accessToken).toBe('access-fresh');
});

test('keeps authentication on ordinary 403 and never auto-refreshes login failures', async () => {
  const { client, session, fetcher } = clientWith(async (url) =>
    url.endsWith('/auth/login')
      ? apiFailure('INVALID_CREDENTIALS')
      : apiFailure('FORBIDDEN', 403)
  );
  await expect(client.get('/admins')).rejects.toMatchObject({
    status: 403,
    code: 'FORBIDDEN',
  });
  await expect(
    client.signIn('wrong@example.com', 'wrong')
  ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  expect(session.getSnapshot()?.accessToken).toBe('access-old');
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test('logout clears locally immediately and sends captured tokens even if its server request fails', async () => {
  const loggingOut = deferred<Response>();
  const { client, session, fetcher } = clientWith(
    async () => loggingOut.promise
  );
  const logout = client.signOut();
  expect(session.getSnapshot()).toBeNull();
  expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({
    Authorization: 'Bearer access-old',
  });
  expect(fetcher.mock.calls[0][1]?.body).toBe('{"refreshToken":"refresh-old"}');
  loggingOut.reject(new Error('offline'));
  await expect(logout).resolves.toBeUndefined();
  expect(session.getSnapshot()).toBeNull();
});

test('late refresh after logout cannot resurrect authentication or retry the old request', async () => {
  const refreshing = deferred<Response>();
  let refreshStarted = false;
  const { client, session, fetcher } = clientWith(async (url) => {
    if (url.endsWith('/auth/refresh')) {
      refreshStarted = true;
      return refreshing.promise;
    }
    return url.endsWith('/auth/logout')
      ? response(undefined, 204)
      : apiFailure('TOKEN_EXPIRED');
  });
  const pending = client.get('/items');
  const rejected = expect(pending).rejects.toMatchObject({
    code: 'SESSION_CHANGED',
  });
  await waitUntil(() => refreshStarted);
  await client.signOut();
  refreshing.resolve(response({ data: authTokens('late') }));
  await rejected;
  expect(session.getSnapshot()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test('late refresh and logout failures cannot clear a newly signed-in account', async () => {
  const refreshing = deferred<Response>();
  const loggingOut = deferred<Response>();
  const nextUser: SessionUser = {
    ...user,
    id: 2,
    email: 'admin@example.com',
    role: 'admin',
  };
  let refreshStarted = false;
  const { client, session } = clientWith(async (url) => {
    if (url.endsWith('/auth/refresh')) {
      refreshStarted = true;
      return refreshing.promise;
    }
    if (url.endsWith('/auth/logout')) return loggingOut.promise;
    if (url.endsWith('/auth/login'))
      return response({ data: authTokens('next', nextUser) });
    return apiFailure('TOKEN_EXPIRED');
  });
  const pending = client.get('/items');
  const rejected = expect(pending).rejects.toMatchObject({
    code: 'SESSION_CHANGED',
  });
  await waitUntil(() => refreshStarted);
  const logout = client.signOut();
  await client.signIn(nextUser.email, 'password');
  refreshing.resolve(apiFailure('UNAUTHORIZED'));
  loggingOut.reject(new Error('offline'));
  await rejected;
  await logout;
  expect(session.getSnapshot()?.user.id).toBe(nextUser.id);
  expect(session.getSnapshot()?.accessToken).toBe('access-next');
});

test.each([200, 401])(
  'ignores a late sign-in response (%i) when a newer attempt has started',
  async (status) => {
    const older = deferred<Response>();
    const newer = deferred<Response>();
    const { client, session } = clientWith(
      async (_url, init) =>
        JSON.parse(String(init?.body)).email === 'old@example.com'
          ? older.promise
          : newer.promise,
      createSession(false)
    );
    const oldLogin = client.signIn('old@example.com', 'password');
    const rejected = expect(oldLogin).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    const newLogin = client.signIn('new@example.com', 'password');
    older.resolve(
      status === 200
        ? response({ data: authTokens('older') })
        : apiFailure('INVALID_CREDENTIALS')
    );
    await rejected;
    expect(session.getSnapshot()).toBeNull();
    newer.resolve(response({ data: authTokens('newer') }));
    await newLogin;
    expect(session.getSnapshot()?.accessToken).toBe('access-newer');
  }
);

test('prepares a session replacement without publishing a signed-out snapshot or sending protected requests', async () => {
  const preparing = deferred<void>();
  const signingIn = deferred<Response>();
  const { client, session, fetcher } = clientWith(async (url) =>
    url.endsWith('/auth/login')
      ? signingIn.promise
      : response({ data: ['fresh'] })
  );
  const previous = session.getSnapshot();
  const epoch = session.getEpoch();
  const listener = vi.fn();
  session.subscribe(listener);
  const prepare = vi.fn(() => preparing.promise);
  const replacement = client.signIn(user.email, 'password', { prepare });

  expect(prepare).toHaveBeenCalledTimes(1);
  expect(session.getEpoch()).toBe(epoch + 1);
  expect(session.getSnapshot()).toBe(previous);
  expect(listener).not.toHaveBeenCalled();
  await expect(client.get('/items')).rejects.toMatchObject({
    code: 'SESSION_CHANGED',
  });
  expect(fetcher).not.toHaveBeenCalled();

  preparing.resolve();
  await waitUntil(() => fetcher.mock.calls.length === 1);
  await expect(client.loadMe()).rejects.toMatchObject({
    code: 'SESSION_CHANGED',
  });
  expect(session.getSnapshot()).toBe(previous);
  expect(listener).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledTimes(1);
  signingIn.resolve(response({ data: authTokens('replacement') }));
  await expect(replacement).resolves.toEqual(user);
  expect(session.getEpoch()).toBe(epoch + 2);
  expect(session.getSnapshot()?.accessToken).toBe('access-replacement');
  expect(listener).toHaveBeenCalledTimes(1);
  await expect(client.get('/items')).resolves.toEqual({ data: ['fresh'] });
  expect(fetcher.mock.calls[1][1]?.headers).toMatchObject({
    Authorization: 'Bearer access-replacement',
  });
});

test.each(['UNAUTHORIZED', 'TOKEN_EXPIRED', 'success'])(
  'ignores an old GET response (%s) while preparing a replacement',
  async (outcome) => {
    const older = deferred<Response>();
    const preparing = deferred<void>();
    const { client, session, fetcher } = clientWith(async (url) =>
      url.endsWith('/slow')
        ? older.promise
        : response({ data: authTokens('replacement') })
    );
    const pending = client.get('/slow');
    const rejected = expect(pending).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    const replacement = client.signIn(user.email, 'password', {
      prepare: () => preparing.promise,
    });
    older.resolve(
      outcome === 'success'
        ? response({ data: ['outdated'] })
        : apiFailure(outcome)
    );
    await rejected;
    expect(session.getSnapshot()?.accessToken).toBe('access-old');
    expect(fetcher).toHaveBeenCalledTimes(1);
    preparing.resolve();
    await replacement;
    expect(session.getSnapshot()?.accessToken).toBe('access-replacement');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(
      fetcher.mock.calls.some(([url]) => String(url).endsWith('/auth/refresh'))
    ).toBe(false);
  }
);

test.each([200, 401])(
  'ignores an already pending refresh response (%i) after replacement preparation starts',
  async (status) => {
    const refreshing = deferred<Response>();
    const preparing = deferred<void>();
    const { client, session, fetcher } = clientWith(async (url) => {
      if (url.endsWith('/auth/refresh')) return refreshing.promise;
      if (url.endsWith('/auth/login'))
        return response({ data: authTokens('replacement') });
      return apiFailure('TOKEN_EXPIRED');
    });
    const pending = client.get('/items');
    const rejected = expect(pending).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    await waitUntil(() => fetcher.mock.calls.length === 2);
    const replacement = client.signIn(user.email, 'password', {
      prepare: () => preparing.promise,
    });
    refreshing.resolve(
      status === 200
        ? response({ data: authTokens('outdated') })
        : apiFailure('UNAUTHORIZED')
    );
    await rejected;
    expect(session.getSnapshot()?.accessToken).toBe('access-old');
    expect(fetcher).toHaveBeenCalledTimes(2);
    preparing.resolve();
    await replacement;
    expect(session.getSnapshot()?.accessToken).toBe('access-replacement');
    expect(fetcher).toHaveBeenCalledTimes(3);
  }
);

test.each([
  { phase: 'prepare', action: 'logout', status: 200 },
  { phase: 'prepare', action: 'login', status: 200 },
  { phase: 'login', action: 'logout', status: 200 },
  { phase: 'login', action: 'login', status: 200 },
  { phase: 'login', action: 'login', status: 401 },
])(
  'gives a later $action precedence over replacement during $phase (old response: $status)',
  async ({ phase, action, status }) => {
    const preparing = deferred<void>();
    const replacementResponse = deferred<Response>();
    const newerResponse = deferred<Response>();
    const nextUser = {
      ...user,
      id: 2,
      email: 'admin@example.com',
      role: 'admin' as const,
    };
    let replacementCalls = 0;
    let newerCalls = 0;
    const { client, session } = clientWith(async (url, init) => {
      if (url.endsWith('/auth/logout')) return response(undefined, 204);
      if (JSON.parse(String(init?.body)).email === nextUser.email) {
        newerCalls += 1;
        return newerResponse.promise;
      }
      replacementCalls += 1;
      return replacementResponse.promise;
    });
    const replacement = client.signIn(user.email, 'password', {
      prepare: () => preparing.promise,
    });
    const rejected = expect(replacement).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    if (phase === 'login') {
      preparing.resolve();
      await waitUntil(() => replacementCalls === 1);
    }
    const newer =
      action === 'logout'
        ? client.signOut()
        : client.signIn(nextUser.email, 'password');
    if (action === 'login') {
      expect(newerCalls).toBe(1);
      expect(session.getSnapshot()?.accessToken).toBe('access-old');
    }
    if (phase === 'prepare') preparing.resolve();
    else
      replacementResponse.resolve(
        status === 200
          ? response({ data: authTokens('outdated') })
          : apiFailure('INVALID_CREDENTIALS')
      );
    await rejected;
    expect(replacementCalls).toBe(phase === 'prepare' ? 0 : 1);
    if (action === 'login') {
      // The older operation must yield before the newer login commits an epoch.
      expect(session.getSnapshot()?.accessToken).toBe('access-old');
      newerResponse.resolve(response({ data: authTokens('newer', nextUser) }));
    }
    await newer;
    expect(session.getSnapshot()?.accessToken ?? null).toBe(
      action === 'logout' ? null : 'access-newer'
    );
  }
);

test('preserves the existing session when preparation itself fails and releases the request pause', async () => {
  const preparing = deferred<void>();
  const failure = new Error('reset failed');
  const { client, session, fetcher } = clientWith(async () =>
    response({ data: ['original'] })
  );
  const previous = session.getSnapshot();
  const replacement = client.signIn(user.email, 'password', {
    prepare: () => preparing.promise,
  });
  const rejected = expect(replacement).rejects.toBe(failure);
  preparing.reject(failure);
  await rejected;
  expect(session.getSnapshot()).toBe(previous);
  expect(fetcher).not.toHaveBeenCalled();
  await expect(client.get('/items')).resolves.toEqual({ data: ['original'] });
  expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({
    Authorization: 'Bearer access-old',
  });
});

test.each([
  { outcome: 'quota', code: 'DEMO_STORAGE_FULL' },
  { outcome: 'network', code: 'NETWORK_ERROR' },
  { outcome: 'malformed', code: 'INVALID_RESPONSE' },
])(
  'ends the invalidated old session when login after preparation fails ($outcome)',
  async ({ outcome, code }) => {
    const { client, session, fetcher } = clientWith(async () => {
      if (outcome === 'network') throw new Error('offline');
      return outcome === 'quota'
        ? apiFailure('DEMO_STORAGE_FULL', 507)
        : response({ data: { accessToken: 'incomplete' } });
    });
    await expect(
      client.signIn(user.email, 'password', {
        prepare: async () => undefined,
      })
    ).rejects.toMatchObject({ code });
    expect(session.getSnapshot()).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  }
);

test('loadMe from a previous session cannot overwrite the new account', async () => {
  const oldMe = deferred<Response>();
  const { client, session } = clientWith(async () => oldMe.promise);
  const pending = client.loadMe();
  const rejected = expect(pending).rejects.toMatchObject({
    code: 'SESSION_CHANGED',
  });
  session.set(
    authTokens('newer', { ...user, id: 2, email: 'admin@example.com' })
  );
  oldMe.resolve(response({ data: { ...user, name: '오래된 응답' } }));
  await rejected;
  expect(session.getSnapshot()?.user.id).toBe(2);
});

test('normalizes network errors and non-JSON server failures', async () => {
  const { client } = clientWith(async (url) => {
    if (url.endsWith('/offline')) throw new Error('offline');
    const failed = response(undefined, 503);
    failed.json = async () => {
      throw new Error('html');
    };
    return failed;
  });
  await expect(client.get('/offline')).rejects.toBeInstanceOf(ApiError);
  await expect(client.get('/offline')).rejects.toMatchObject({
    status: 0,
    code: 'NETWORK_ERROR',
  });
  await expect(client.get('/proxy')).rejects.toMatchObject({
    status: 503,
    code: 'HTTP_ERROR',
  });
});
