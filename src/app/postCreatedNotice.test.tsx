import { vi } from 'vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { TestRouter } from '../test/TestRouter';
import { PublicApiClient } from '../api/client';
import type { Post, SessionUser } from '../api/contracts';
import { createSessionStore } from '../auth/session';
import { PostEditorPage } from '../features/posts/PostEditorPage';
import { PostListPage } from '../features/posts/PostListPage';
import { NavigationNoticeProvider } from '../shared/routing/NavigationNotice';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '최고관리자 예시',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};

test('creation announces success and focuses the filtered list heading even when the new post is excluded', async () => {
  const session = createSessionStore({
    storage: {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    },
  });
  session.set({
    accessToken: 'notice-access',
    refreshToken: 'notice-refresh',
    expiresIn: 900,
    user,
  });
  const fetcher = vi.fn(
    async (_input: RequestInfo | URL, init?: RequestInit) => {
      const creating = init?.method === 'POST';
      const body = creating ? JSON.parse(String(init?.body)) : {};
      const post: Post = {
        ...body,
        id: 13,
        imageUrl: null,
        state: 'scheduled',
        createdBy: { id: 1, name: user.name },
        createdAt: '2026-11-16T00:00:00.000Z',
      };
      return {
        ok: true,
        status: creating ? 201 : 200,
        json: async () =>
          creating
            ? { data: post }
            : {
                data: [],
                pagination: { page: 1, limit: 30, total: 0, pages: 0 },
              },
      } as Response;
    }
  );
  const api = new PublicApiClient({
    baseUrl: '/api',
    session,
    fetch: fetcher as typeof fetch,
  });
  render(
    <TestRouter
      initialEntries={['/posts/new?from=%2Fposts%3Fstate%3Dended']}
      toasts
    >
      <NavigationNoticeProvider scope="user1">
        <Routes>
          <Route
            path="/posts/new"
            element={<PostEditorPage api={api} user={user} />}
          />
          <Route
            path="/posts"
            element={<PostListPage api={api} user={user} />}
          />
        </Routes>
      </NavigationNoticeProvider>
    </TestRouter>
  );
  fireEvent.change(screen.getByLabelText(/제목/), {
    target: { value: '새 예정 게시물' },
  });
  fireEvent.change(screen.getByLabelText(/게시 시작 일시/), {
    target: { value: '2027-01-01T09:00' },
  });
  fireEvent.change(screen.getByLabelText(/게시 종료 일시/), {
    target: { value: '2027-01-02T09:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: '저장' }));
  await within(screen.getByRole('status')).findByText('게시물을 등록했습니다.');
  const heading = screen.getByRole('heading', { name: '메뉴명4' });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  const results = within(screen.getByRole('table'));
  await results.findByText('조건에 맞는 항목이 없습니다.');
  expect(results.getByRole('button', { name: '검색 초기화' })).toBeTruthy();
  expect(
    (screen.getByLabelText('조회 필터2 · 상태') as HTMLSelectElement).value
  ).toBe('ended');
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')
  ).toHaveLength(1);
});
