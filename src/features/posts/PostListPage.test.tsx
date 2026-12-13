import { vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createTestRouter, TestRouter } from '../../test/TestRouter';
import { ApiError, PublicApiClient } from '../../api/client';
import type {
  ListResponse,
  Post,
  PostState,
  SessionUser,
} from '../../api/contracts';
import { postState } from '../../shared/posts';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { messages } from '../../config/messages';
import { toastAnnouncer } from '../../test/toastAnnouncer';
import { PostListPage } from './PostListPage';

const NOW = Date.parse('2026-11-15T03:00:00.000Z');
let now = NOW;
const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '최고관리자',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
function post(id: number, state: PostState = 'scheduled'): Post {
  return {
    id,
    title: `${id}번 게시물`,
    type: id === 2 ? 'image' : 'text',
    body: id === 2 ? '' : '게시물 본문',
    imageUploadId: id === 2 ? 1 : null,
    imageUrl: id === 2 ? 'data:image/png;base64,iVBORw0KGgo=' : null,
    linkUrl: 'https://example.com/posts',
    startAt: new Date(
      NOW + (state === 'scheduled' ? 3_600_000 : -7_200_000)
    ).toISOString(),
    endAt: new Date(
      NOW + (state === 'ended' ? -3_600_000 : 7_200_000)
    ).toISOString(),
    isActive: state !== 'paused',
    state,
    createdBy: { id: 1, name: user.name },
    createdAt: '2026-11-14T03:00:00.000Z',
  };
}
const rows = [post(1), post(2, 'live'), post(3, 'ended'), post(4, 'paused')];
function list(
  data = rows,
  pagination: Partial<ListResponse<Post>['pagination']> = {}
): ListResponse<Post> {
  return {
    data,
    pagination: {
      page: 1,
      limit: 30,
      total: data.length,
      pages: 1,
      ...pagination,
    },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (value: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function fixture({
  path = '/posts',
  role = 'super',
  read,
}: {
  path?: string;
  role?: SessionUser['role'];
  read?: (path: string) => Promise<unknown>;
} = {}) {
  const router = createTestRouter([path]);
  const get = vi.fn((path: string) =>
    read ? read(path) : Promise.resolve(list())
  );
  const pause = vi.fn().mockResolvedValue({ data: post(1, 'paused') });
  const remove = vi.fn().mockResolvedValue(undefined);
  const api = {
    get,
    post: pause,
    delete: remove,
  } as unknown as PublicApiClient;
  const view = (nextUser = { ...user, role }, paused = false) => (
    <TestRouter router={router} toasts>
      <ReadPauseContext.Provider value={paused}>
        <PostListPage api={api} user={nextUser} />
      </ReadPauseContext.Provider>
    </TestRouter>
  );
  const page = render(view());
  return {
    ...page,
    router,
    get,
    pause,
    remove,
    api,
    update: (nextUser = { ...user, role }, paused = false) =>
      page.rerender(view(nextUser, paused)),
  };
}
const button = (name: string) =>
  screen.getByRole('button', { name }) as HTMLButtonElement;
const confirmButton = (action: string) =>
  within(screen.getByRole('dialog')).getByRole('button', {
    name: action,
  });

beforeEach(() => {
  now = NOW;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test.each([
  '?q=' + '가'.repeat(51),
  '?q=',
  '?state=unknown',
  '?state=',
  '?from=2026-02-30',
  '?from=2026-11-16&to=2026-11-15',
  '?page=0',
  '?limit=20',
  '?q=a&q=b',
  '?extra=x',
  '?__proto__=x',
])(
  'invalid direct URL preserves errors and never queries posts (%s)',
  async (query) => {
    const page = fixture({ path: '/posts' + query });
    await toastAnnouncer('error').findByText('검색 조건을 확인해 주세요.');
    expect(page.get).not.toHaveBeenCalled();
    expect(screen.queryByRole('table')).toBeNull();
  }
);

test('all filters commit to the URL with page one, and browser back restores the submitted values', async () => {
  const page = fixture({ path: '/posts?page=2' });
  await screen.findByText('1번 게시물');
  fireEvent.change(screen.getByLabelText('조회 필터1 · 제목'), {
    target: { value: ' 공지 ' },
  });
  fireEvent.change(screen.getByLabelText('조회 필터2 · 상태'), {
    target: { value: 'live' },
  });
  fireEvent.change(screen.getByLabelText('게시 기간 시작'), {
    target: { value: '2026-11-01' },
  });
  fireEvent.change(screen.getByLabelText('게시 기간 끝'), {
    target: { value: '2026-11-30' },
  });
  fireEvent.submit(button('검색').closest('form')!);
  await waitFor(() =>
    expect(
      Object.fromEntries(new URLSearchParams(page.router.state.location.search))
    ).toEqual({
      q: '공지',
      state: 'live',
      from: '2026-11-01',
      to: '2026-11-30',
    })
  );
  expect(page.get.mock.calls[page.get.mock.calls.length - 1][0]).toBe(
    '/posts?q=%EA%B3%B5%EC%A7%80&state=live&from=2026-11-01&to=2026-11-30'
  );
  await act(() => page.router.navigate(-1));
  await waitFor(() =>
    expect(
      (screen.getByLabelText('조회 필터1 · 제목') as HTMLInputElement).value
    ).toBe('')
  );
  expect(page.router.state.location.search).toBe('?page=2');
});

test('a direct URL restores one-character title, state, dates, page, and return links', async () => {
  const path = '/posts?q=x&state=live&from=2026-11-01&to=2026-11-30&page=2';
  const page = fixture({ path });
  await screen.findByText('1번 게시물');
  expect(
    (screen.getByLabelText('조회 필터1 · 제목') as HTMLInputElement).value
  ).toBe('x');
  expect(
    (screen.getByLabelText('조회 필터2 · 상태') as HTMLSelectElement).value
  ).toBe('live');
  expect(
    (screen.getByLabelText('게시 기간 시작') as HTMLInputElement).value
  ).toBe('2026-11-01');
  expect(page.get).toHaveBeenCalledWith(path);
  expect(screen.getByRole('link', { name: '등록' }).getAttribute('href')).toBe(
    '/posts/new?from=' + encodeURIComponent(path)
  );
  expect(
    screen.getByRole('link', { name: '1번 게시물 수정' }).getAttribute('href')
  ).toBe('/posts/1/edit?from=' + encodeURIComponent(path));
});

test('unknown state and invalid date remain visible and can be repaired without clearing the title', async () => {
  const page = fixture({ path: '/posts?q=x&state=unknown&from=broken' });
  expect(
    (
      screen.getByRole('option', {
        name: '알 수 없는 값 (unknown)',
      }) as HTMLOptionElement
    ).selected
  ).toBe(true);
  const dateInput = screen.getByLabelText('게시 기간 시작') as HTMLInputElement;
  expect(dateInput.type).toBe('text');
  expect(dateInput.value).toBe('broken');
  expect(toastAnnouncer('error').getByText(/^게시 기간 시작:/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('조회 필터2 · 상태'), {
    target: { value: '' },
  });
  fireEvent.change(dateInput, { target: { value: '2026-11-01' } });
  fireEvent.click(button('검색'));
  await screen.findByText('1번 게시물');
  expect(page.router.state.location.search).toBe('?q=x&from=2026-11-01');
  expect(
    (screen.getByLabelText('게시 기간 시작') as HTMLInputElement).type
  ).toBe('date');
});

test('invalid draft keeps the existing results and focuses its first visible error control', async () => {
  const page = fixture();
  await screen.findByText('1번 게시물');
  fireEvent.change(screen.getByLabelText('조회 필터1 · 제목'), {
    target: { value: '가'.repeat(51) },
  });
  fireEvent.click(button('검색'));
  expect(toastAnnouncer('error').getByText(/^제목:/)).toBeTruthy();
  expect(document.activeElement).toBe(
    screen.getByLabelText('조회 필터1 · 제목')
  );
  expect(page.get).toHaveBeenCalledTimes(1);
  expect(page.router.state.location.search).toBe('');
  expect(screen.getByText('1번 게시물')).toBeTruthy();
});

test('same URL search refreshes once without adding history and reset clears all filters', async () => {
  const page = fixture({ path: '/posts?q=x&state=live' });
  await screen.findByText('1번 게시물');
  const key = page.router.state.location.key;
  fireEvent.click(button('검색'));
  await waitFor(() => expect(page.get).toHaveBeenCalledTimes(2));
  expect(page.router.state.location.key).toBe(key);
  fireEvent.click(button('검색 초기화'));
  await waitFor(() => expect(page.router.state.location.search).toBe(''));
});

test('out-of-range pages explain the limit and offer the first page while pagination remains 30 per page', async () => {
  const page = fixture({
    path: '/posts?page=9',
    read: async () => list([], { page: 9, total: 45, pages: 2 }),
  });
  await screen.findByRole('table');
  expect(
    screen.getByText('페이지 범위를 벗어났습니다. 1~2페이지를 선택해 주세요.')
  ).toBeTruthy();
  expect(screen.queryByText('30건씩 표시')).toBeNull();
  expect(screen.queryByRole('combobox', { name: '페이지당 개수' })).toBeNull();
  expect(button('이전').disabled).toBe(true);
  expect(button('다음').disabled).toBe(true);
  fireEvent.click(button('첫 페이지로'));
  await waitFor(() => expect(page.router.state.location.search).toBe(''));
});

test('admin sees each shared state action policy, previews and safe external links', async () => {
  const page = fixture({ role: 'admin' });
  await screen.findByText('1번 게시물');
  expect(button('1번 게시물 중지').disabled).toBe(false);
  expect(button('1번 게시물 삭제').disabled).toBe(false);
  expect(button('2번 게시물 중지').disabled).toBe(false);
  const liveDelete = button('2번 게시물 삭제');
  expect(liveDelete.disabled).toBe(false);
  expect(button('3번 게시물 중지').disabled).toBe(true);
  expect(button('3번 게시물 삭제').disabled).toBe(false);
  expect(button('4번 게시물 중지').disabled).toBe(true);
  expect(button('4번 게시물 삭제').disabled).toBe(false);
  const hint = '게시 중인 게시물은 먼저 중지한 뒤 삭제할 수 있습니다.';
  expect(
    screen.getByRole('button', { name: '2번 게시물 삭제', description: hint })
  ).toBe(liveDelete);
  expect(screen.getByText(hint).hasAttribute('hidden')).toBe(true);
  fireEvent.click(liveDelete);
  expect(toastAnnouncer('error').getByText(hint)).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(page.remove).not.toHaveBeenCalled();
  expect(
    screen.getByRole('img', { name: '2번 게시물 미리보기' }).getAttribute('src')
  ).toContain('data:image/png');
  screen
    .getAllByRole('link', { name: 'https://example.com/posts' })
    .forEach((link) => {
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.getAttribute('target')).toBe('_blank');
    });
});

test('manager can read and filter but has no create, edit, pause or delete actions', async () => {
  fixture({ role: 'manager' });
  await screen.findByText('1번 게시물');
  expect(screen.queryByRole('link', { name: '등록' })).toBeNull();
  expect(screen.queryByRole('link', { name: /게시물 수정/ })).toBeNull();
  expect(
    screen.queryByRole('button', { name: /게시물 (중지|삭제)/ })
  ).toBeNull();
  expect(screen.queryByRole('columnheader', { name: '작업' })).toBeNull();
  expect(button('검색').disabled).toBe(false);
  const updateHint = screen
    .getByText(
      '상태는 게시 시작·종료 시각에 갱신하며, 상태 검색 결과는 30초마다 확인합니다.'
    )
    .closest<HTMLElement>('.ja-filter-hint');
  expect(updateHint?.closest('.ja-filter-actions')).toBeTruthy();
  expect(
    screen
      .getByRole('combobox', { name: '조회 필터2 · 상태' })
      .getAttribute('aria-describedby')
  ).toBe(updateHint?.id);
  expect(screen.queryByRole('navigation', { name: '페이지 이동' })).toBeNull();
});

test('confirmation supports keyboard focus trapping, Escape and cancel without requests', async () => {
  const page = fixture();
  await screen.findByText('1번 게시물');
  const origin = button('1번 게시물 삭제');
  expect(origin.classList.contains('ja-danger')).toBe(true);
  fireEvent.click(origin);
  const dialog = within(screen.getByRole('dialog', { name: '메뉴명4 삭제' }));
  expect(dialog.getByText('1번 게시물')).toBeTruthy();
  expect(dialog.getByText('게시 기간')).toBeTruthy();
  const close = dialog.getByRole('button', {
    name: '닫기',
  });
  expect(document.activeElement).toBe(close);
  fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(confirmButton('삭제'));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(origin);
  fireEvent.click(button('1번 게시물 중지'));
  fireEvent.click(confirmButton('취소'));
  expect(page.pause).not.toHaveBeenCalled();
  expect(page.remove).not.toHaveBeenCalled();
});

test('pause confirms once, refetches, announces success and focuses the row edit action', async () => {
  let currentRows = rows;
  const page = fixture({ read: async () => list(currentRows) });
  page.pause.mockImplementation(async () => {
    currentRows = rows.map((entry) =>
      entry.id === 1 ? post(1, 'paused') : entry
    );
    return { data: currentRows[0] };
  });
  await screen.findByText('1번 게시물');
  fireEvent.click(button('1번 게시물 중지'));
  fireEvent.click(confirmButton('중지'));
  await toastAnnouncer('success').findByText('게시물을 중지했습니다.');
  await waitFor(() => expect(page.get).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: '1번 게시물 수정' })
    )
  );
  expect(page.pause).toHaveBeenCalledTimes(1);
  expect(page.pause).toHaveBeenCalledWith('/posts/1/pause');
  expect(button('1번 게시물 중지').disabled).toBe(true);
});

test('delete confirms once, removes the row after refetch and focuses the list heading', async () => {
  let currentRows = rows;
  const page = fixture({ read: async () => list(currentRows) });
  page.remove.mockImplementation(async () => {
    currentRows = rows.filter((entry) => entry.id !== 3);
  });
  await screen.findByText('3번 게시물');
  fireEvent.click(button('3번 게시물 삭제'));
  fireEvent.click(confirmButton('삭제'));
  await toastAnnouncer('success').findByText('게시물을 삭제했습니다.');
  await waitFor(() => expect(screen.queryByText('3번 게시물')).toBeNull());
  expect(page.remove).toHaveBeenCalledWith('/posts/3');
  expect(document.activeElement).toBe(
    screen.getByRole('heading', { name: '메뉴명4' })
  );
});

test('pending confirmation blocks duplicate submissions and keyboard dismissal', async () => {
  const pending = deferred<unknown>();
  const page = fixture();
  page.remove.mockReturnValue(pending.promise);
  await screen.findByText('3번 게시물');
  fireEvent.click(button('3번 게시물 삭제'));
  fireEvent.click(confirmButton('삭제'));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect((confirmButton('취소') as HTMLButtonElement).disabled).toBe(true);
  expect(page.remove).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(undefined));
});

test('507 keeps the confirmation and focuses its error, allowing a retry without losing the target', async () => {
  const page = fixture();
  page.pause
    .mockRejectedValueOnce(new ApiError(507, 'DEMO_STORAGE_FULL', 'quota'))
    .mockResolvedValueOnce({ data: post(1, 'paused') });
  await screen.findByText('1번 게시물');
  fireEvent.click(button('1번 게시물 중지'));
  fireEvent.click(confirmButton('중지'));
  const error = await within(screen.getByRole('dialog')).findByRole('alert');
  expect(error.textContent).toContain('저장 공간');
  expect(document.activeElement).toBe(error);
  expect(page.get).toHaveBeenCalledTimes(1);
  fireEvent.click(confirmButton('중지'));
  await toastAnnouncer('success').findByText('게시물을 중지했습니다.');
  expect(page.pause).toHaveBeenNthCalledWith(2, '/posts/1/pause');
});

test('a server state conflict closes the obsolete confirmation and reloads the current state with an alert', async () => {
  const page = fixture();
  await screen.findByText('1번 게시물');
  const refreshed = deferred<ListResponse<Post>>();
  page.get.mockReturnValueOnce(refreshed.promise);
  page.remove.mockRejectedValue(new ApiError(409, 'POST_IS_LIVE', 'live'));
  fireEvent.click(button('1번 게시물 삭제'));
  fireEvent.click(confirmButton('삭제'));
  await waitFor(() => expect(page.get).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(toastAnnouncer('error').getByText(messages.POST_IS_LIVE)).toBeTruthy();
  await act(async () => refreshed.resolve(list([post(1, 'live')])));
  expect(within(screen.getByRole('table')).getByText('게시 중')).toBeTruthy();
  const liveDelete = button('1번 게시물 삭제');
  expect(liveDelete.disabled).toBe(false);
  expect(liveDelete.getAttribute('aria-describedby')).toBe(
    'post-live-delete-hint'
  );
  expect(page.remove).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(
    screen.getByRole('heading', { name: '메뉴명4' })
  );
});

test('a state boundary reached before confirmation prevents an obsolete mutation locally', async () => {
  const entry = { ...post(1), startAt: new Date(NOW + 1000).toISOString() };
  const page = fixture({ read: async () => list([entry]) });
  await screen.findByText('1번 게시물');
  fireEvent.click(button('1번 게시물 삭제'));
  now += 1001;
  fireEvent.click(confirmButton('삭제'));
  await toastAnnouncer('error').findByText(
    '게시물 상태가 변경되었습니다. 목록을 새로고친 뒤 다시 확인해 주세요.'
  );
  expect(page.remove).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(page.get).toHaveBeenCalledTimes(2);
});

test('read failures preserve URL filters and retry the same request', async () => {
  const page = fixture({
    path: '/posts?q=x',
    read: async () => {
      throw new ApiError(0, 'NETWORK_ERROR', 'network');
    },
  });
  const retry = await screen.findByRole('button', { name: '다시 시도' });
  expect(retry.closest('[role="alert"]')).not.toBeNull();
  expect(
    (screen.getByLabelText('조회 필터1 · 제목') as HTMLInputElement).value
  ).toBe('x');
  page.get.mockResolvedValue(list());
  fireEvent.click(retry);
  await screen.findByText('1번 게시물');
  expect(page.get).toHaveBeenNthCalledWith(2, '/posts?q=x');
  expect(page.router.state.location.search).toBe('?q=x');
});

test('a late previous-filter response cannot replace the current result', async () => {
  const old = deferred<unknown>();
  const page = fixture({
    path: '/posts?q=old',
    read: async (path) =>
      path.includes('old')
        ? old.promise
        : list([{ ...post(1), title: '새 결과' }]),
  });
  await act(() => page.router.navigate('/posts?q=new'));
  await screen.findByText('새 결과');
  await act(async () =>
    old.resolve(list([{ ...post(1), title: '오래된 결과' }]))
  );
  expect(screen.queryByText('오래된 결과')).toBeNull();
});

test('changing URL cancels a pending modal scope and ignores its late result and notice', async () => {
  const pending = deferred<unknown>();
  const page = fixture();
  page.remove.mockReturnValue(pending.promise);
  await screen.findByText('3번 게시물');
  fireEvent.click(button('3번 게시물 삭제'));
  fireEvent.click(confirmButton('삭제'));
  await act(() => page.router.navigate('/posts?q=new'));
  await waitFor(() => expect(page.get).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(async () => pending.resolve(undefined));
  expect(screen.queryByText('게시물을 삭제했습니다.')).toBeNull();
  expect(page.get).toHaveBeenCalledTimes(2);
});

test.each(['reset', 'account', 'permission'] as const)(
  '%s changes cancel an open modal and invalidate its pending request',
  async (change) => {
    const pending = deferred<unknown>();
    const page = fixture();
    page.remove.mockReturnValue(pending.promise);
    await screen.findByText('3번 게시물');
    fireEvent.click(button('3번 게시물 삭제'));
    fireEvent.click(confirmButton('삭제'));
    page.update(
      change === 'account'
        ? { ...user, id: 2 }
        : change === 'permission'
        ? { ...user, role: 'manager' }
        : user,
      change === 'reset'
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => pending.resolve(undefined));
    expect(screen.queryByText('게시물을 삭제했습니다.')).toBeNull();
    if (change === 'reset') {
      expect(page.get).toHaveBeenCalledTimes(1);
      page.update(user, false);
      await waitFor(() => expect(page.get).toHaveBeenCalledTimes(2));
    }
  }
);

test('SESSION_CHANGED silently discards an action result without a success notice or refetch', async () => {
  const page = fixture();
  page.pause.mockRejectedValue(new ApiError(409, 'SESSION_CHANGED', 'epoch'));
  await screen.findByText('1번 게시물');
  fireEvent.click(button('1번 게시물 중지'));
  fireEvent.click(confirmButton('중지'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('alert').textContent).toBe('');
  expect(screen.queryByText('게시물을 중지했습니다.')).toBeNull();
  expect(page.get).toHaveBeenCalledTimes(1);
});

test('one timer updates actions at the nearest state boundary and cleans up on unmount', async () => {
  vi.useFakeTimers();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const entry = {
    ...post(1),
    startAt: new Date(NOW + 1000).toISOString(),
    endAt: new Date(NOW + 10_000).toISOString(),
  };
  const page = fixture({
    read: async () => list([{ ...entry, state: postState(entry, now) }]),
  });
  await act(async () => {
    await Promise.resolve();
  });
  expect(button('1번 게시물 삭제').disabled).toBe(false);
  expect(vi.getTimerCount()).toBe(1);
  now += 1001;
  await act(async () => {
    vi.advanceTimersByTime(1001);
    await Promise.resolve();
  });
  const liveDelete = button('1번 게시물 삭제');
  expect(liveDelete.disabled).toBe(false);
  expect(liveDelete.getAttribute('aria-describedby')).toBe(
    'post-live-delete-hint'
  );
  expect(page.get).toHaveBeenCalledTimes(2);
  page.unmount();
  act(() => {
    vi.advanceTimersByTime(30_000);
  });
  expect(page.get).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

test('a response arriving after a state boundary immediately displays the new state and actions', async () => {
  const pending = deferred<unknown>();
  const entry = {
    ...post(1),
    startAt: new Date(NOW + 1000).toISOString(),
  };
  fixture({ read: () => pending.promise });
  now += 2000;
  await act(async () => pending.resolve(list([{ ...entry, state: 'live' }])));
  const remove = button('1번 게시물 삭제');
  expect(remove.disabled).toBe(false);
  expect(remove.getAttribute('aria-describedby')).toBe('post-live-delete-hint');
  expect(within(remove.closest('tr')!).getByText('게시 중')).toBeTruthy();
});

test('an empty state-filter result is checked again after 30 seconds', async () => {
  vi.useFakeTimers();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const page = fixture({ path: '/posts?state=live' });
  page.get
    .mockResolvedValueOnce(list([]))
    .mockResolvedValueOnce(list([post(2, 'live')]));
  // The initial effect already requested once; replace its response using a fresh filter navigation.
  await act(() => page.router.navigate('/posts?state=live&q=x'));
  await act(async () => {
    await Promise.resolve();
  });
  expect(
    within(screen.getByRole('table')).getByText('조건에 맞는 항목이 없습니다.')
  ).toBeTruthy();
  now += 30_000;
  await act(async () => {
    vi.advanceTimersByTime(30_000);
    await Promise.resolve();
  });
  expect(screen.getByText('2번 게시물')).toBeTruthy();
  expect(page.get).toHaveBeenLastCalledWith('/posts?state=live&q=x');
  page.unmount();
});
