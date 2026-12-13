import { vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PublicApiClient } from '../api/client';
import type { AuthTokens, SessionUser } from '../api/contracts';
import { createSessionStore } from '../auth/session';
import { branding } from '../config/app';
import { labels as l } from '../config/labels';
import { App, createAppRouter } from './App';

const user: SessionUser = {
  id: 3,
  email: 'operator@example.com',
  name: '운영 담당자',
  role: 'manager',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
const tokens: AuthTokens = {
  accessToken: 'access',
  refreshToken: 'refresh',
  expiresIn: 900,
  user,
};

function fixture() {
  const saved = new Map<string, string>();
  const session = createSessionStore({
    storage: {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value),
      removeItem: (key) => saved.delete(key),
    },
  });
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/auth/logout'))
        return { ok: true, status: 204 } as Response;
      const body = path.endsWith('/auth/login')
        ? { data: tokens }
        : path.endsWith('/me')
        ? { data: user }
        : {
            data: [],
            pagination: { page: 2, limit: 20, total: 120, pages: 6 },
          };
      return {
        ok: true,
        status: 200,
        json: async () => body,
      } as Response;
    }
  );
  const api = new PublicApiClient({
    baseUrl: 'https://backend.example/api',
    session,
    fetch: fetcher as typeof fetch,
  });
  return { session, api, fetcher };
}

let consoleError: MockInstance;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error');
});
afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled();
  consoleError.mockRestore();
  window.history.replaceState({}, '', '/');
});

test.each(['hash', 'browser'] as const)(
  'API %s login starts empty, uses the configured backend and preserves a deep link without demo controls',
  async (router) => {
    window.history.replaceState(
      {},
      '',
      router === 'browser'
        ? '/portal/login?redirect=%2Fitems%3Fpage%3D2'
        : '/#/login?redirect=%2Fitems%3Fpage%3D2'
    );
    const { api, session, fetcher } = fixture();
    const appRouter = createAppRouter({
      api,
      session,
      runtime: { router, routerBasename: '/portal' },
    });
    render(<App router={appRouter} />);
    const email = screen.getByLabelText('이메일') as HTMLInputElement;
    const password = screen.getByLabelText('비밀번호') as HTMLInputElement;
    expect(document.title).toBe(`${l.login} · ${branding.name}`);
    expect(email.value).toBe('');
    expect(password.value).toBe('');
    expect(screen.queryByRole('button', { name: '최고관리자' })).toBeNull();
    expect(screen.queryByRole('button', { name: '데모 초기화' })).toBeNull();
    expect(screen.queryByText('DEMO')).toBeNull();
    fireEvent.change(email, { target: { value: user.email } });
    fireEvent.change(password, { target: { value: 'Entered123!' } });
    expect(password.placeholder).toBe(l.passwordPlaceholder.login);
    expect(password.autocomplete).toBe('current-password');
    const showPassword = screen.getByRole('button', {
      name: l.passwordVisibility.show,
    });
    fireEvent.click(showPassword);
    expect(password.type).toBe('text');
    expect(password.value).toBe('Entered123!');
    expect(
      screen.getByRole('button', { name: l.passwordVisibility.hide })
    ).toBe(showPassword);
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '로그인' }));
    await screen.findByRole('heading', { name: '메뉴명1' });
    expect(document.title).toBe(`${l.items} · ${branding.name}`);
    await waitFor(() =>
      expect(
        fetcher.mock.calls.some(([url]) => String(url).includes('/items?'))
      ).toBe(true)
    );
    expect(
      fetcher.mock.calls.some(([url]) => String(url).endsWith('/dashboard'))
    ).toBe(false);
    expect(session.getSnapshot()?.user).toEqual(user);
    expect(
      fetcher.mock.calls.every(([url]) =>
        String(url).startsWith('https://backend.example/api/')
      )
    ).toBe(true);
    const login = fetcher.mock.calls.find(([url]) =>
      String(url).endsWith('/auth/login')
    );
    expect(JSON.parse(String(login?.[1]?.body))).toEqual({
      email: user.email,
      password: 'Entered123!',
    });
    expect(screen.queryByText('DEMO')).toBeNull();
    expect(screen.queryByRole('button', { name: '데모 초기화' })).toBeNull();
    if (router === 'browser') {
      expect(window.location.pathname).toBe('/portal/items');
      expect(window.location.search).toBe('?page=2');
      expect(window.location.hash).toBe('');
    } else expect(window.location.hash).toBe('#/items?page=2');

    fireEvent.click(screen.getByRole('link', { name: l.settings }));
    await screen.findByRole('heading', { name: l.settings });
    expect(
      screen.queryByRole('heading', { name: l.demoReset.section })
    ).toBeNull();
    expect(screen.queryByRole('button', { name: l.reset })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }));
    await screen.findByRole('heading', { name: '로그인' });
    expect(document.title).toBe(`${l.login} · ${branding.name}`);
    expect(session.getSnapshot()).toBeNull();
    expect((screen.getByLabelText('이메일') as HTMLInputElement).value).toBe(
      ''
    );
    expect((screen.getByLabelText('비밀번호') as HTMLInputElement).value).toBe(
      ''
    );
    expect((screen.getByLabelText(l.password) as HTMLInputElement).type).toBe(
      'password'
    );
  }
);

test('API session restoration still denies an operator route before reading protected data', async () => {
  window.history.replaceState({}, '', '/portal/admins');
  const { api, session, fetcher } = fixture();
  session.set(tokens);
  const appRouter = createAppRouter({
    api,
    session,
    runtime: { router: 'browser', routerBasename: '/portal' },
  });
  render(<App router={appRouter} />);
  await screen.findByRole('heading', { name: '403' });
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/me'))).toBe(
    true
  );
  expect(
    fetcher.mock.calls.some(([url]) => String(url).endsWith('/admins'))
  ).toBe(false);
  expect(screen.queryByRole('button', { name: '데모 초기화' })).toBeNull();
});
