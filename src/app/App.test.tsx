import { vi } from 'vitest';
import type { MockInstance } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { PublicApiClient } from '../api/client';
import type { AuthTokens, SessionUser } from '../api/contracts';
import { createSessionStore } from '../auth/session';
import { DemoApp } from '../test/DemoApp';
import { internalRedirect } from './internalRedirect';
import { DemoStorageError } from '../demo/db';
import { labels as l } from '../config/labels';
import { confirmDemoReset } from '../test/confirmDemoReset';

let consoleError: MockInstance;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error');
});
afterEach(() => {
  try {
    expect(consoleError).not.toHaveBeenCalled();
  } finally {
    consoleError.mockRestore();
  }
});

const user: SessionUser = {
  id: 3,
  email: 'manager@example.com',
  name: '취급자 예시',
  role: 'manager',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
const tokens: AuthTokens = {
  accessToken: 'sample-access',
  refreshToken: 'sample-refresh',
  expiresIn: 900,
  user,
};

function fixture() {
  const saved = new Map<string, string>();
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => {
      saved.set(key, value);
    },
    removeItem: (key: string) => {
      saved.delete(key);
    },
  };
  const session = createSessionStore({ storage });
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input).replace('/demo-api', '');
    const body =
      path === '/auth/login'
        ? { data: tokens }
        : path === '/me'
        ? { data: user }
        : {
            data: {
              itemCounts: {
                total: 120,
                byStatus: { active: 30, pending: 30, paused: 30, closed: 30 },
              },
              amountTotal: 500,
              livePosts: 3,
              topUsage: [],
            },
          };
    return { ok: true, status: 200, json: async () => body } as Response;
  });
  const api = new PublicApiClient({
    baseUrl: '/demo-api',
    session,
    fetch: fetcher as typeof fetch,
  });
  return { session, api, fetcher };
}

test.each([
  'https://example.com',
  '//example.com',
  '/\\example.com',
  '/items\n',
  '/missing',
  '/login',
  '/items/0',
  '/admins/0',
  '/admins/2/extra',
  '/posts/0/edit',
  '/posts/1/edit/extra',
])('rejects unsupported login return path %j', (path) => {
  expect(internalRedirect(path)).toBe('/dashboard');
});

test('preserves a supported list query or detail return path', () => {
  expect(internalRedirect('/items?q=ITEM&page=2')).toBe('/items?q=ITEM&page=2');
  expect(internalRedirect('/items/12')).toBe('/items/12');
  expect(internalRedirect('/admins/new?from=%2Fadmins')).toBe(
    '/admins/new?from=%2Fadmins'
  );
  expect(internalRedirect('/admins/2/edit')).toBe('/admins/2/edit');
  expect(internalRedirect('/admins/2')).toBe('/admins/2');
  expect(internalRedirect('/items/new?from=%2Fitems%3Fpage%3D2')).toBe(
    '/items/new?from=%2Fitems%3Fpage%3D2'
  );
  expect(internalRedirect('/posts/new?from=%2Fposts')).toBe(
    '/posts/new?from=%2Fposts'
  );
  expect(internalRedirect('/posts/2/edit')).toBe('/posts/2/edit');
});

test('role login uses the API and shows only the operator navigation', async () => {
  window.location.hash = '#/login';
  const { api, session, fetcher } = fixture();
  render(
    <DemoApp
      api={api}
      session={session}
      resetDatabase={async () => undefined}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '취급자' }));
  await screen.findByRole('heading', { name: '대시보드' });
  await waitFor(() => expect(screen.getByText('120')).toBeTruthy());
  expect(session.getSnapshot()?.user.role).toBe('manager');
  expect(
    fetcher.mock.calls.some(([url]) => String(url).endsWith('/auth/login'))
  ).toBe(true);
  expect(screen.queryByRole('link', { name: /관리자 관리/ })).toBeNull();
  expect(screen.queryByRole('link', { name: /사용 기록/ })).toBeNull();
  expect(screen.queryByRole('link', { name: /메뉴명3/ })).toBeNull();
});

test('restored operator sessions reject a direct forbidden route without requesting its data', async () => {
  window.location.hash = '#/admins';
  const { api, session, fetcher } = fixture();
  session.set(tokens);
  render(
    <DemoApp
      api={api}
      session={session}
      resetDatabase={async () => undefined}
    />
  );
  await screen.findByRole('heading', { name: '403' });
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/me'))).toBe(
    true
  );
  expect(
    fetcher.mock.calls.some(([url]) => String(url).endsWith('/admins'))
  ).toBe(false);
});

test('logout during a pending demo reset prevents automatic sign in', async () => {
  window.location.hash = '#/settings';
  const { api, session, fetcher } = fixture();
  session.set(tokens);
  let completeReset: () => void = () => undefined;
  const pendingReset = new Promise<void>((resolve) => {
    completeReset = resolve;
  });
  render(
    <DemoApp api={api} session={session} resetDatabase={() => pendingReset} />
  );
  await screen.findByRole('heading', { name: l.settings });
  confirmDemoReset();
  fireEvent.click(screen.getByRole('button', { name: l.logout }));
  await screen.findByRole('heading', { name: l.login });
  await act(async () => {
    completeReset();
    await pendingReset;
  });
  expect(session.getSnapshot()).toBeNull();
  expect(
    fetcher.mock.calls.some(([url]) => String(url).endsWith('/auth/login'))
  ).toBe(false);
});

test('a failed demo reset preserves the current session and displays the storage error', async () => {
  window.location.hash = '#/settings';
  const { api, session } = fixture();
  session.set(tokens);
  render(
    <DemoApp
      api={api}
      session={session}
      resetDatabase={async () => {
        throw new DemoStorageError();
      }}
    />
  );
  await screen.findByRole('heading', { name: l.settings });
  confirmDemoReset();
  await waitFor(() => {
    const alerts = screen
      .getAllByRole('alert')
      .map(({ textContent }) => textContent)
      .filter(Boolean);
    expect(alerts).toEqual([expect.stringMatching(/저장 공간/)]);
  });
  expect(session.getSnapshot()?.accessToken).toBe(tokens.accessToken);
});

test('resetting from settings retains its route and shell, never renders login, and reloads the seed data', async () => {
  const hash = '#/settings?tab=demo';
  window.location.hash = '#/items/1?tab=detail';
  const { api, session, fetcher } = fixture();
  session.set(tokens);
  let finishReset: () => void = () => undefined;
  const resetPromise = new Promise<void>((resolve) => {
    finishReset = resolve;
  });
  let finishLogin: (value: Response) => void = () => undefined;
  const loginPromise = new Promise<Response>((resolve) => {
    finishLogin = resolve;
  });
  let resetFinished = false;
  fetcher.mockImplementation(async (input) => {
    const path = String(input);
    if (path.endsWith('/auth/login')) return loginPromise;
    if (path.endsWith('/notes') || path.endsWith('/attachments'))
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [],
          pagination: { page: 1, limit: 0, total: 0, pages: 1 },
        }),
      } as Response;
    if (path.endsWith('/categories'))
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [{ id: 1, name: '예시 분류', isActive: true }],
          pagination: { page: 1, limit: 1, total: 1, pages: 1 },
        }),
      } as Response;
    const data = path.endsWith('/me')
      ? user
      : {
          id: 1,
          code: 'ITEM-0001',
          name: resetFinished ? '초기 항목' : '수정한 항목',
          status: 'active',
          categoryId: 1,
          ownerName: '',
          ownerEmail: '',
          ownerPhone: '',
          usage: 0,
          limit: 1,
          startDate: null,
          createdAt: '2026-11-11T00:00:00Z',
          updatedAt: '2026-11-11T00:00:00Z',
          amount: 1000,
          memo: '',
        };
    return { ok: true, status: 200, json: async () => ({ data }) } as Response;
  });
  const addedLoginNodes: Element[] = [];
  const observer = new MutationObserver((records) => {
    records.forEach((record) =>
      record.addedNodes.forEach((node) => {
        if (
          node instanceof Element &&
          (node.matches('.ja-login') || node.querySelector('.ja-login'))
        )
          addedLoginNodes.push(node);
      })
    );
  });
  try {
    const { container } = render(
      <DemoApp api={api} session={session} resetDatabase={() => resetPromise} />
    );
    await screen.findByRole('heading', { name: '수정한 항목' });
    const shell = container.querySelector('.ja-app');
    observer.observe(container, { childList: true, subtree: true });
    await act(() => {
      window.location.hash = hash;
    });
    await screen.findByRole('heading', { name: l.settings });
    confirmDemoReset();
    expect(window.location.hash).toBe(hash);
    expect(session.getSnapshot()?.accessToken).toBe(tokens.accessToken);
    expect(container.querySelector('.ja-login')).toBeNull();
    await act(async () => {
      resetFinished = true;
      finishReset();
      await resetPromise;
    });
    await waitFor(() =>
      expect(
        fetcher.mock.calls.some(([url]) => String(url).endsWith('/auth/login'))
      ).toBe(true)
    );
    expect(window.location.hash).toBe(hash);
    expect(container.querySelector('.ja-login')).toBeNull();
    await act(async () => {
      finishLogin({
        ok: true,
        status: 200,
        json: async () => ({
          data: { ...tokens, accessToken: 'reset-access' },
        }),
      } as Response);
      await loginPromise;
    });
    expect(window.location.hash).toBe(hash);
    expect(container.querySelector('.ja-app')).toBe(shell);
    expect(addedLoginNodes).toEqual([]);
    expect(session.getSnapshot()?.user.role).toBe(user.role);
    expect(session.getSnapshot()?.accessToken).toBe('reset-access');
    await act(() => {
      window.location.hash = '#/items/1?tab=detail';
    });
    await screen.findByRole('heading', { name: '초기 항목' });
    expect(screen.queryByRole('heading', { name: '수정한 항목' })).toBeNull();
    expect(
      fetcher.mock.calls.filter(([url]) => String(url).endsWith('/items/1'))
    ).toHaveLength(2);
  } finally {
    observer.disconnect();
  }
});

test.each(['/dashboard', '/change-password'])(
  'explicit logout from %s reaches login without a return query',
  async (path) => {
    window.location.hash = `#${path}`;
    const { api, session } = fixture();
    session.set(tokens);
    render(
      <DemoApp
        api={api}
        session={session}
        resetDatabase={async () => undefined}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: '로그아웃' }));
    await screen.findByRole('heading', { name: '로그인' });
    expect(window.location.hash).toBe('#/login');
    expect(session.getSnapshot()).toBeNull();
  }
);
