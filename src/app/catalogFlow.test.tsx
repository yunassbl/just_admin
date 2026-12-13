import { vi } from 'vitest';
import type { MockInstance } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { PublicApiClient } from '../api/client';
import type { AuthTokens, Plan, SessionUser } from '../api/contracts';
import { createSessionStore } from '../auth/session';
import { labels as l } from '../config/labels';
import { DemoApp as App } from '../test/DemoApp';
import { confirmDemoReset } from '../test/confirmDemoReset';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '최고관리자 예시',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
const tokens: AuthTokens = {
  accessToken: 'catalog-access',
  refreshToken: 'catalog-refresh',
  expiresIn: 900,
  user,
};
const seedPlan: Plan = {
  id: 1,
  code: 'BASIC',
  name: '시드 요금',
  unitPrice: 1000,
  unitCost: 500,
  updatedAt: '2026-11-09T00:00:00.000Z',
};

function fixture() {
  const storage = new Map<string, string>();
  const session = createSessionStore({
    storage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        storage.set(key, value);
      },
      removeItem: (key) => {
        storage.delete(key);
      },
    },
  });
  session.set(tokens);
  let plan: Plan = { ...seedPlan, name: '초기화 전 요금' };
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace('/catalog-api', '');
      let body: unknown;
      if (path === '/me') body = { data: user };
      else if (path === '/plans')
        body = {
          data: [{ ...plan }],
          pagination: { page: 1, limit: 1, total: 1, pages: 1 },
        };
      else if (path === '/auth/login')
        body = {
          data: { ...tokens, accessToken: 'catalog-reset-access' },
        };
      else if (path === '/auth/logout' && init?.method === 'POST')
        return { ok: true, status: 204 } as Response;
      else throw new Error(`Unexpected request: ${init?.method} ${path}`);
      return { ok: true, status: 200, json: async () => body } as Response;
    }
  );
  const api = new PublicApiClient({
    baseUrl: '/catalog-api',
    session,
    fetch: fetcher as typeof fetch,
  });
  return {
    api,
    session,
    fetcher,
    restoreSeed: () => {
      plan = { ...seedPlan };
    },
  };
}

function editPlan() {
  const row = screen.getByRole('row', { name: /BASIC/ });
  fireEvent.click(
    within(row).getByRole('button', { name: new RegExp(l.catalog.edit) })
  );
  fireEvent.change(screen.getByLabelText(l.catalog.name), {
    target: { value: '저장하지 않은 요금' },
  });
}

let consoleError: MockInstance;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error');
});
afterEach(() => {
  try {
    expect(consoleError).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});

test('a rejected dirty-plan logout keeps the session and draft; accepting reaches login without a query', async () => {
  // App's HashRouter uses the synchronous browser window.confirm callback.
  window.location.hash = '#/plans';
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = fixture();
  render(
    <App
      api={page.api}
      session={page.session}
      resetDatabase={async () => undefined}
    />
  );
  await screen.findByText('초기화 전 요금');
  editPlan();
  fireEvent.click(screen.getByRole('button', { name: l.logout }));

  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledWith(l.catalog.unsaved);
  expect(window.location.hash).toBe('#/plans');
  expect(page.session.getSnapshot()?.accessToken).toBe(tokens.accessToken);
  expect(
    (screen.getByLabelText(l.catalog.name) as HTMLInputElement).value
  ).toBe('저장하지 않은 요금');
  expect(
    page.fetcher.mock.calls.some(([url]) =>
      String(url).endsWith('/auth/logout')
    )
  ).toBe(false);

  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: l.logout }));
  await screen.findByRole('heading', { name: l.login });
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(window.location.hash).toBe('#/login');
  expect(page.session.getSnapshot()).toBeNull();
  expect(
    page.fetcher.mock.calls.filter(([url]) =>
      String(url).endsWith('/auth/logout')
    )
  ).toHaveLength(1);
});

test('settings reset follows the dirty-plan leave prompt and restores the plan without an extra native prompt', async () => {
  window.location.hash = '#/plans?tab=fees';
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  const page = fixture();
  let finishReset: () => void = () => undefined;
  const pendingReset = new Promise<void>((resolve) => {
    finishReset = resolve;
  });
  const resetDatabase = vi.fn(async () => {
    await pendingReset;
    page.restoreSeed();
  });
  const { container } = render(
    <App api={page.api} session={page.session} resetDatabase={resetDatabase} />
  );
  await screen.findByText('초기화 전 요금');
  editPlan();
  const shell = container.querySelector('.ja-app');
  expect(screen.queryByRole('button', { name: l.reset })).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: l.settings }));
  await screen.findByRole('heading', { name: l.settings });
  const resetButton = screen.getByRole('button', { name: l.reset });
  fireEvent.click(resetButton);
  const dialog = screen.getByRole('dialog', { name: l.demoReset.title });
  fireEvent.click(within(dialog).getByRole('button', { name: l.cancel }));
  expect(resetDatabase).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(resetButton);
  confirmDemoReset();

  await waitFor(() =>
    expect(screen.queryByLabelText(l.catalog.name)).toBeNull()
  );
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledWith(l.catalog.unsaved);
  expect(window.location.hash).toBe('#/settings');
  expect(page.session.getSnapshot()?.accessToken).toBe(tokens.accessToken);
  expect(container.querySelector('.ja-login')).toBeNull();
  const pending = screen.getByRole('dialog', { name: l.demoReset.title });
  expect(pending.getAttribute('aria-busy')).toBe('true');
  expect(screen.getByRole('main').hasAttribute('inert')).toBe(true);
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(false);

  await act(async () => {
    finishReset();
    await pendingReset;
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(window.location.hash).toBe('#/settings');
  expect(container.querySelector('.ja-app')).toBe(shell);
  expect(container.querySelector('.ja-login')).toBeNull();
  expect(screen.getByRole('main').hasAttribute('inert')).toBe(false);
  expect(document.activeElement).toBe(resetButton);
  expect(page.session.getSnapshot()?.accessToken).toBe('catalog-reset-access');
  await within(screen.getByRole('status')).findByText(l.demoReset.success);
  expect(confirm).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('link', { name: l.plans }));
  await screen.findByText(seedPlan.name);
  expect(screen.queryByLabelText(l.catalog.name)).toBeNull();
  expect(
    page.fetcher.mock.calls.filter(([url]) =>
      String(url).endsWith('/auth/login')
    )
  ).toHaveLength(1);
  expect(
    page.fetcher.mock.calls.filter(([url]) => String(url).endsWith('/plans'))
  ).toHaveLength(2);
  expect(
    page.fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')
  ).toBe(false);
});
