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
import { createTestRouter, TestRouter } from '../test/TestRouter';
import type { PublicApiClient } from '../api/client';
import type { Admin, Item, Post, SessionUser } from '../api/contracts';
import { branding } from '../config/app';
import { labels as l } from '../config/labels';
import { ThemeProvider } from '../shared/theme/ThemeProvider';
import { AppRoutes } from './AppRoutes';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '예시 관리자',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
const admin: Admin = {
  id: 2,
  email: 'admin@example.com',
  name: '기존 관리자',
  role: 'admin',
  status: 'active',
  createdAt: '2026-11-17T00:00:00.000Z',
  lastLoginAt: null,
  passwordChangedAt: null,
};
const item: Item = {
  id: 1,
  code: 'ITEM-0001',
  name: '항목 예시',
  categoryId: 1,
  status: 'active',
  startDate: null,
  ownerName: '',
  ownerEmail: '',
  ownerPhone: '',
  amount: 0,
  usage: 0,
  limit: 1,
  memo: '',
  createdAt: admin.createdAt,
  updatedAt: admin.createdAt,
};
const post: Post = {
  id: 1,
  title: '게시물 예시',
  type: 'text',
  body: '',
  imageUploadId: null,
  imageUrl: null,
  linkUrl: null,
  startAt: '2026-11-01T00:00:00.000Z',
  endAt: '2026-12-01T00:00:00.000Z',
  isActive: true,
  state: 'live',
  createdBy: { id: 1, name: user.name },
  createdAt: admin.createdAt,
};
function fixture(path: string, account = user) {
  let current = { ...admin };
  const router = createTestRouter([path]);
  const empty = {
    data: [],
    pagination: { page: 1, limit: 20, total: 0, pages: 0 },
  };
  const get = vi.fn(async (url: string) => {
    if (/^\/admins\/\d+$/.test(url))
      return { data: { ...current, id: Number(url.split('/')[2]) } };
    if (url === '/items/1') return { data: { ...item } };
    if (url === '/posts/1') return { data: { ...post } };
    if (url === '/dashboard')
      return {
        data: {
          itemCounts: {
            total: 0,
            byStatus: { active: 0, pending: 0, paused: 0, closed: 0 },
          },
          amountTotal: 0,
          livePosts: 0,
          topUsage: [],
        },
      };
    return empty;
  });
  const patch = vi.fn(async (_path: string, body: Partial<Admin>) => {
    current = { ...current, ...body };
    return { data: { ...current } };
  });
  const api = { get, patch } as unknown as PublicApiClient;
  const page = render(
    <TestRouter router={router} toasts>
      <ThemeProvider>
        <AppRoutes api={api} user={account} />
      </ThemeProvider>
    </TestRouter>
  );
  return { ...page, router, get, patch };
}
let error: MockInstance;
beforeEach(() => {
  error = vi.spyOn(console, 'error');
});
afterEach(() => {
  try {
    expect(error).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});

test.each([
  ['/dashboard', l.dashboard],
  ['/items', l.items],
  ['/items/new', l.item.createTitle],
  ['/items/1', item.name],
  ['/admins', l.admins],
  ['/admins/new', l.admin.createTitle],
  ['/admins/2', admin.name],
  ['/admins/2/edit', l.admin.editTitle],
  ['/categories', l.categories],
  ['/plans', l.plans],
  ['/posts', l.posts],
  ['/posts/new', l.post.createTitle],
  ['/posts/1/edit', l.post.editTitle],
  ['/audit-logs?from=2026-11-17&to=2026-11-17', l.auditLogs],
  ['/me', l.me],
])('renders the intended screen for %s', async (path, heading) => {
  fixture(path);
  await screen.findByRole('heading', { name: heading });
});

test.each(['super', 'admin', 'manager'] as const)(
  '%s can open the settings screen without an API request',
  (role) => {
    const page = fixture('/settings', { ...user, role });
    expect(
      screen.getByRole('heading', { name: l.settings, level: 1 })
    ).toBeTruthy();
    expect(
      screen.getByRole('group', { name: l.settingsPage.theme })
    ).toBeTruthy();
    expect(document.title).toBe(`${l.settings} · ${branding.name}`);
    expect(page.get).not.toHaveBeenCalled();
  }
);

test.each([
  '/items/new',
  '/admins',
  '/admins/new',
  '/admins/2',
  '/admins/2/edit',
  '/plans',
  '/posts/new',
  '/posts/1/edit',
  '/audit-logs',
])('manager is denied %s before the feature can read data', (path) => {
  const page = fixture(path, { ...user, role: 'manager' });
  expect(screen.getByRole('heading', { name: '403' })).toBeTruthy();
  expect(page.get).not.toHaveBeenCalled();
});

test('admin retains own-detail access while another admin and management routes stay forbidden', async () => {
  const page = fixture('/admins/2', { ...user, id: 2, role: 'admin' });
  await screen.findByRole('heading', { name: admin.name });
  expect(page.get).toHaveBeenCalledWith('/admins/2');
  page.get.mockClear();
  await act(() => page.router.navigate('/admins/1'));
  expect(screen.getByRole('heading', { name: '403' })).toBeTruthy();
  expect(page.get).not.toHaveBeenCalled();
  await act(() => page.router.navigate('/admins/2/edit'));
  expect(screen.getByRole('heading', { name: '403' })).toBeTruthy();
  expect(page.get).not.toHaveBeenCalled();
});

test.each([
  '/items/1/extra',
  '/admins/2/edit/extra',
  '/posts/settings/nested',
  '/dashboard/extra',
  '/me/settings',
])('unknown nested path %s renders only 404 without a data request', (path) => {
  const page = fixture(path);
  expect(screen.getByRole('heading', { name: '404' })).toBeTruthy();
  expect(page.get).not.toHaveBeenCalled();
});

test('the root redirect still resolves to the dashboard', async () => {
  const page = fixture('/');
  await screen.findByRole('heading', { name: l.dashboard });
  expect(page.router.state.location.pathname).toBe('/dashboard');
});

test('the tab title follows screen changes, including forbidden and unknown routes', async () => {
  const page = fixture('/dashboard', { ...user, role: 'manager' });
  await screen.findByRole('heading', { name: l.dashboard });
  expect(document.title).toBe(`${l.dashboard} · ${branding.name}`);

  await act(() => page.router.navigate('/items?page=2'));
  await screen.findByRole('heading', { name: l.items });
  expect(document.title).toBe(`${l.items} · ${branding.name}`);

  await act(() => page.router.navigate('/admins'));
  expect(document.title).toBe(`권한 없음 · ${branding.name}`);

  await act(() => page.router.navigate('/missing'));
  expect(document.title).toBe(`페이지를 찾을 수 없음 · ${branding.name}`);

  await act(() => page.router.navigate(-1));
  expect(document.title).toBe(`권한 없음 · ${branding.name}`);
});

test('saving an admin edit preserves its one-time notice and focus through the detail route transition', async () => {
  const page = fixture('/admins/2/edit?from=%2Fadmins%3Frole%3Dadmin');
  await screen.findByLabelText(new RegExp(`^${l.name}`));
  fireEvent.change(screen.getByLabelText(new RegExp(`^${l.name}`)), {
    target: { value: '저장한 관리자' },
  });
  fireEvent.click(screen.getByRole('button', { name: l.save }));
  await screen.findByRole('heading', { name: '저장한 관리자' });
  expect(page.router.state.location.pathname).toBe('/admins/2');
  expect(page.router.state.location.search).toBe(
    '?from=%2Fadmins%3Frole%3Dadmin'
  );
  expect(
    within(screen.getByRole('status')).getByText(l.admin.saved)
  ).toBeTruthy();
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: l.admin.edit })
    )
  );
  expect(page.patch).toHaveBeenCalledTimes(1);
});
