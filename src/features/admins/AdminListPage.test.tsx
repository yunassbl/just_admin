import { vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { createTestRouter, TestRouter } from '../../test/TestRouter';
import type { PublicApiClient } from '../../api/client';
import type { Admin, SessionUser } from '../../api/contracts';
import { toastAnnouncer } from '../../test/toastAnnouncer';
import { AdminListPage } from './AdminListPage';

const user: SessionUser = {
  id: 2,
  email: 'admin@example.com',
  name: '관리자 예시',
  role: 'admin',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
const rows: Admin[] = [
  {
    id: 1,
    email: 'super@example.com',
    name: '최고관리자',
    role: 'super',
    status: 'active',
    createdAt: '2026-11-11T00:00:00Z',
    lastLoginAt: null,
    passwordChangedAt: null,
  },
  {
    id: 2,
    email: user.email,
    name: user.name,
    role: 'admin',
    status: 'active',
    createdAt: '2026-11-11T00:00:00Z',
    lastLoginAt: '2026-11-11T00:00:00Z',
    passwordChangedAt: null,
  },
];
const list = {
  data: rows,
  pagination: { page: 1, limit: 20, total: 2, pages: 1 },
  summary: { total: 2, active: 2, inactive: 0 },
};
function fixture(
  path = '/admins',
  role: SessionUser['role'] = 'admin',
  read?: (path: string) => Promise<unknown>
) {
  const router = createTestRouter([path]);
  const get = vi.fn((path: string) =>
    read ? read(path) : Promise.resolve(list)
  );
  const page = render(
    <TestRouter router={router} toasts>
      <AdminListPage
        api={{ get } as unknown as PublicApiClient}
        user={{ ...user, role }}
      />
    </TestRouter>
  );
  return { router, get, ...page };
}

test.each([
  '?name=x',
  '?role=owner',
  '?status=unknown',
  '?email=',
  '?page=0',
  '?limit=30',
  '?name=one&name=two',
  '?__proto__=x',
])('invalid admin URL does not query data: %s', async (query) => {
  const page = fixture(`/admins${query}`);
  await toastAnnouncer('error').findByText('검색 조건을 확인해 주세요.');
  expect(page.get).not.toHaveBeenCalled();
  expect(screen.queryByRole('table')).toBeNull();
});

test('all four filters use the URL and browser navigation restores values', async () => {
  const page = fixture('/admins?page=2');
  await screen.findByText(user.name);
  fireEvent.change(screen.getByLabelText('이메일'), {
    target: { value: 'admin@' },
  });
  fireEvent.change(screen.getByLabelText('이름'), {
    target: { value: '예시' },
  });
  fireEvent.change(screen.getByLabelText('역할'), {
    target: { value: 'admin' },
  });
  fireEvent.change(screen.getByLabelText('상태'), {
    target: { value: 'active' },
  });
  fireEvent.click(screen.getByRole('button', { name: '검색' }));
  await waitFor(() =>
    expect(
      new URLSearchParams(page.router.state.location.search).get('name')
    ).toBe('예시')
  );
  expect(
    new URLSearchParams(page.router.state.location.search).get('page')
  ).toBeNull();
  expect(
    Object.fromEntries(new URLSearchParams(page.router.state.location.search))
  ).toEqual({ email: 'admin@', name: '예시', role: 'admin', status: 'active' });
  await act(() => page.router.navigate(-1));
  await waitFor(() =>
    expect((screen.getByLabelText('이름') as HTMLInputElement).value).toBe('')
  );
  expect(page.router.state.location.search).toBe('?page=2');
});

test('admin sees the full permitted list with a detail link only for their own account', async () => {
  fixture('/admins?role=admin');
  await screen.findByText(user.name);
  expect(
    screen.getByRole('link', { name: user.name }).getAttribute('href')
  ).toContain('/admins/2?from=%2Fadmins%3Frole%3Dadmin');
  expect(screen.queryByRole('link', { name: rows[0].name })).toBeNull();
  expect(screen.queryByRole('link', { name: '등록' })).toBeNull();
});

test('administrator counts include deleted accounts from the filtered summary', async () => {
  const page = fixture('/admins?name=예시', 'super', async () => ({
    ...list,
    summary: { total: 8, active: 6, inactive: 1 },
  }));
  await screen.findByText(user.name);
  const cards = page.container.querySelectorAll('.ja-kpis .ja-card');
  expect(Array.from(cards, (card) => card.textContent)).toEqual([
    '전체8명',
    '사용6명',
    '사용 안 함1명',
    '삭제1명',
  ]);
});

test('super has creation and all detail links while search history is preserved', async () => {
  fixture('/admins?name=예시', 'super');
  await screen.findByText(user.name);
  expect(
    screen.getByRole('link', { name: '등록' }).getAttribute('href')
  ).toContain('/admins/new?from=');
  expect(screen.getByRole('link', { name: rows[0].name })).toBeTruthy();
});

test('same URL resubmit refreshes exactly once without adding another history entry', async () => {
  const page = fixture();
  await screen.findByText(user.name);
  const key = page.router.state.location.key;
  fireEvent.click(screen.getByRole('button', { name: '검색' }));
  await waitFor(() => expect(page.get).toHaveBeenCalledTimes(2));
  expect(page.router.state.location.key).toBe(key);
});

test('unknown role stays visible and can be removed independently', async () => {
  const page = fixture('/admins?email=example&role=owner');
  expect(
    (
      screen.getByRole('option', {
        name: '알 수 없는 값 (owner)',
      }) as HTMLOptionElement
    ).selected
  ).toBe(true);
  fireEvent.change(screen.getByLabelText('역할'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: '검색' }));
  await screen.findByText(user.name);
  expect(page.router.state.location.search).toBe('?email=example');
});

test('a late previous-filter response does not replace the current admin result', async () => {
  let finish!: (data: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const page = fixture('/admins?name=old', 'super', (path) =>
    path.includes('old')
      ? pending
      : Promise.resolve({ ...list, data: [{ ...rows[0], name: '최신 결과' }] })
  );
  await act(() => page.router.navigate('/admins?name=new'));
  await screen.findByText('최신 결과');
  await act(async () =>
    finish({ ...list, data: [{ ...rows[0], name: '이전 결과' }] })
  );
  expect(screen.queryByText('이전 결과')).toBeNull();
  expect(screen.getByText('최신 결과')).toBeTruthy();
});
