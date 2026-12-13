import { vi } from 'vitest';
import type { Mock } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createTestRouter, TestRouter } from '../../test/TestRouter';
import { toastAnnouncer } from '../../test/toastAnnouncer';
import { ApiError } from '../../api/client';
import type { PublicApiClient } from '../../api/client';
import type { Item, SessionUser } from '../../api/contracts';
import { labels } from '../../config/labels';
import { messages } from '../../config/messages';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ItemListPage } from './ItemListPage';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '예시',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
const row: Item = {
  id: 1,
  code: 'ITEM-0001',
  name: '항목 예시',
  categoryId: 1,
  status: 'active',
  ownerName: '김예시',
  ownerEmail: 'sample@example.com',
  ownerPhone: '010-1234-5678',
  amount: 10000,
  usage: 12,
  limit: 10,
  startDate: '2026-11-11',
  memo: '추가 메모',
  createdAt: '2026-11-11T00:00:00Z',
  updatedAt: '2026-11-11T00:00:00Z',
};
const response = {
  data: [row],
  pagination: { page: 1, limit: 20, total: 45, pages: 3 },
  summary: {
    total: 45,
    byStatus: { active: 15, pending: 10, paused: 10, closed: 10 },
  },
};
function fixture(
  path = '/items',
  role: SessionUser['role'] = 'super',
  getItems?: (path: string) => Promise<unknown>
) {
  const router = createTestRouter([path]);
  const get = vi.fn(async (path: string) =>
    path === '/categories'
      ? {
          data: [{ id: 1, name: '예시 분류', isActive: true }],
          pagination: { page: 1, limit: 1, total: 1, pages: 1 },
        }
      : getItems
      ? getItems(path)
      : response
  );
  const post = vi.fn().mockResolvedValue({ data: { updated: 1 } });
  const api = { get, post } as unknown as PublicApiClient;
  const page = render(
    <TestRouter router={router} toasts>
      <ReadPauseContext.Provider value={false}>
        <ItemListPage api={api} user={{ ...user, role }} />
      </ReadPauseContext.Provider>
    </TestRouter>
  );
  return { router, get, post, api, ...page };
}
const itemsCalls = (get: Mock) =>
  get.mock.calls.filter(([path]) => String(path).startsWith('/items'));

test.each([
  '?amountMin=abc',
  '?q=x',
  '?status=wrong',
  '?page=2&page=3',
  '?createdFrom=2026-02-30',
  '?limit=30',
  '?unknown=x',
  '?__proto__=x',
])('invalid direct URL never queries items (%s)', async (query) => {
  const page = fixture(`/items${query}`);
  await toastAnnouncer('error').findByText(labels.itemList.validation);
  expect(itemsCalls(page.get)).toHaveLength(0);
  expect(screen.queryByText(row.code)).toBeNull();
});

test('all five filter types apply to the URL, and navigation restores the submitted form', async () => {
  const page = fixture();
  const keyword = `조회 필터1 · ${labels.itemName} / ${labels.code}`;
  await screen.findByText(row.code);
  fireEvent.change(screen.getByLabelText(keyword), {
    target: { value: '예시' },
  });
  fireEvent.click(screen.getByLabelText('사용'));
  fireEvent.click(screen.getByLabelText('대기'));
  fireEvent.change(screen.getByLabelText('조회 필터3 · 분류'), {
    target: { value: '1' },
  });
  fireEvent.change(screen.getByLabelText('등록일 시작'), {
    target: { value: '2026-11-01' },
  });
  fireEvent.change(screen.getByLabelText('등록일 끝'), {
    target: { value: '2026-11-11' },
  });
  fireEvent.change(screen.getByLabelText('최소 금액'), {
    target: { value: '100' },
  });
  fireEvent.change(screen.getByLabelText('최대 금액'), {
    target: { value: '20000' },
  });
  expect(screen.queryByText(/적용된 조건/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '검색' }));
  await waitFor(() =>
    expect(page.router.state.location.search).toContain(
      'status=active%2Cpending'
    )
  );
  const query = new URLSearchParams(page.router.state.location.search);
  expect(screen.getByText('적용된 조건 5개')).toBeTruthy();
  expect(Object.fromEntries(query)).toEqual({
    q: '예시',
    status: 'active,pending',
    categoryId: '1',
    createdFrom: '2026-11-01',
    createdTo: '2026-11-11',
    amountMin: '100',
    amountMax: '20000',
  });
  await act(() =>
    page.router.navigate('/items?q=다른&limit=50&page=2&sort=name:asc')
  );
  await waitFor(() =>
    expect((screen.getByLabelText(keyword) as HTMLInputElement).value).toBe(
      '다른'
    )
  );
  expect(screen.getByText('적용된 조건 1개')).toBeTruthy();
  await act(() => page.router.navigate(-1));
  await waitFor(() =>
    expect((screen.getByLabelText('최소 금액') as HTMLInputElement).value).toBe(
      '100'
    )
  );
});

test('invalid submitted ranges keep the current URL and do not query invalid filters', async () => {
  const page = fixture();
  await screen.findByText(row.code);
  fireEvent.change(screen.getByLabelText('최소 금액'), {
    target: { value: '100' },
  });
  fireEvent.change(screen.getByLabelText('최대 금액'), {
    target: { value: '20' },
  });
  const before = itemsCalls(page.get).length;
  fireEvent.click(screen.getByRole('button', { name: '검색' }));
  await toastAnnouncer('error').findByText(labels.itemList.validation);
  expect(document.activeElement).toBe(screen.getByLabelText('최대 금액'));
  expect(page.router.state.location.search).toBe('');
  expect(itemsCalls(page.get)).toHaveLength(before);
});

test('list and expanded row mask contacts, highlight overuse, and encode list return in the link', async () => {
  fixture('/items?status=active&page=2');
  await screen.findByText(row.code);
  expect(screen.getByText('김**')).toBeTruthy();
  expect(screen.getByText('010-****-5678')).toBeTruthy();
  expect(
    screen
      .getByText(/12 \/ 10 · 초과/)
      .closest('td')
      ?.classList.contains('ja-usage-over')
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: `${row.code} 펼치기` }));
  expect(screen.getByText('s***@example.com')).toBeTruthy();
  expect(screen.queryByText(row.ownerName)).toBeNull();
  expect(screen.queryByText(row.ownerEmail)).toBeNull();
  expect(screen.queryByText(row.ownerPhone)).toBeNull();
  expect(
    screen.getByRole('link', { name: row.code }).getAttribute('href')
  ).toContain('from=%2Fitems%3Fstatus%3Dactive%26page%3D2');
});

test('page, sort, limit, and returning back clear the previous selection', async () => {
  const page = fixture();
  await screen.findByText(row.code);
  fireEvent.click(screen.getByLabelText('현재 페이지 전체 선택'));
  expect(screen.getByText('1개 선택됨')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '다음' }));
  await waitFor(() =>
    expect(page.router.state.location.search).toContain('page=2')
  );
  const change = () =>
    screen.getByRole<HTMLButtonElement>('button', { name: '선택 상태 변경' });
  await waitFor(() => expect(change().disabled).toBe(true));
  expect(
    screen.getByRole('button', {
      name: '선택 상태 변경',
      description: '목록에서 항목을 선택해 주세요.',
    })
  ).toBe(change());
  expect(screen.queryByText('1개 선택됨')).toBeNull();
  await act(() => page.router.navigate(-1));
  await screen.findByText(row.code);
  expect(change().disabled).toBe(true);
  expect(screen.queryByText('1개 선택됨')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /항목명2/ }));
  await waitFor(() =>
    expect(page.router.state.location.search).toContain('sort=name%3Aasc')
  );
  expect(page.router.state.location.search).not.toContain('page=');
  const pageSize = screen.getByRole<HTMLSelectElement>('combobox', {
    name: '페이지당 개수',
  });
  expect(pageSize.selectedOptions[0].textContent).toBe('20개씩 보기');
  expect(
    screen
      .getByRole('table', { name: '메뉴명1 목록' })
      .compareDocumentPosition(pageSize) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  fireEvent.change(pageSize, {
    target: { value: '50' },
  });
  await waitFor(() =>
    expect(page.router.state.location.search).toContain('limit=50')
  );
});

test('numbered pages mark the current page and navigate through the URL without a redundant range', async () => {
  const page = fixture('/items?status=active&page=5', 'super', async (path) => {
    const current = Number(
      new URL(path, 'http://localhost').searchParams.get('page') ?? '1'
    );
    return {
      ...response,
      pagination: { page: current, limit: 20, total: 231, pages: 12 },
    };
  });
  const navigation = within(
    await screen.findByRole('navigation', { name: '페이지 이동' })
  );
  expect(screen.queryByText(/231건 중/)).toBeNull();
  expect(
    navigation
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent)
  ).toEqual([
    '이전',
    '1페이지',
    '4페이지',
    '5페이지',
    '6페이지',
    '12페이지',
    '다음',
  ]);
  expect(
    navigation
      .getByRole('button', { name: '5페이지' })
      .getAttribute('aria-current')
  ).toBe('page');
  expect(navigation.getAllByText('…')).toHaveLength(2);
  fireEvent.click(screen.getByLabelText(`${row.code} 선택`));
  expect(screen.getByText('1개 선택됨')).toBeTruthy();
  fireEvent.click(navigation.getByRole('button', { name: '12페이지' }));
  await screen.findByRole('button', { name: '12페이지', current: 'page' });
  expect(page.router.state.location.search).toBe('?status=active&page=12');
  expect(screen.queryByText(/231건 중/)).toBeNull();
  expect(screen.queryByText('1개 선택됨')).toBeNull();
  expect(
    screen
      .getByRole('button', { name: '12페이지' })
      .getAttribute('aria-current')
  ).toBe('page');
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: '다음' }).disabled
  ).toBe(true);
});

test('bulk status change confirms once, submits selected visible IDs and reloads', async () => {
  const page = fixture();
  await screen.findByText(row.code);
  fireEvent.click(screen.getByLabelText(`${row.code} 선택`));
  fireEvent.change(screen.getByLabelText('변경할 상태'), {
    target: { value: 'paused' },
  });
  const change = screen.getByRole('button', { name: '선택 상태 변경' });
  fireEvent.click(change);
  const dialogElement = screen.getByRole('dialog');
  const dialog = within(dialogElement);
  expect(dialog.getByText('1개 항목을 중지 상태로 변경할까요?')).toBeTruthy();
  expect(
    document.getElementById(
      dialogElement.getAttribute('aria-describedby') ?? ''
    )?.textContent
  ).toBe('1개 항목을 중지 상태로 변경할까요?');
  expect(document.activeElement).toBe(
    dialog.getByRole('button', { name: '닫기' })
  );
  expect(page.post).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: '취소' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(change);
  expect(page.post).not.toHaveBeenCalled();
  fireEvent.click(change);
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: '선택 상태 변경',
    })
  );
  await waitFor(() =>
    expect(page.post).toHaveBeenCalledWith('/items/bulk-status', {
      ids: [1],
      status: 'paused',
    })
  );
  await waitFor(() => expect(itemsCalls(page.get).length).toBe(2));
  expect(screen.queryByText('1개 선택됨')).toBeNull();
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: '선택 상태 변경' })
      .disabled
  ).toBe(true);
  expect(page.post).toHaveBeenCalledTimes(1);
  expect(
    toastAnnouncer('success').getByText('1개 항목의 상태를 변경했습니다.')
  ).toBeTruthy();
});

test.each([false, true])(
  'a rejected bulk update retains selection and preserves user-moved focus (%s)',
  async (moveFocus) => {
    const page = fixture();
    let reject!: (error: ApiError) => void;
    page.post.mockReturnValueOnce(
      new Promise((_, rejectRequest) => {
        reject = rejectRequest;
      })
    );
    await screen.findByText(row.code);
    fireEvent.click(screen.getByLabelText(`${row.code} 선택`));
    const change = screen.getByRole('button', { name: '선택 상태 변경' });
    fireEvent.click(change);
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '선택 상태 변경',
      })
    );
    const heading = screen.getByRole('heading', { name: '메뉴명1' });
    const keyword = screen.getByRole('textbox', {
      name: labels.itemList.keyword,
    });
    keyword.focus();
    if (!moveFocus) keyword.blur();
    await act(async () =>
      reject(new ApiError(507, 'DEMO_STORAGE_FULL', 'full'))
    );
    await toastAnnouncer('error').findByText(messages.DEMO_STORAGE_FULL);
    expect(document.activeElement).toBe(moveFocus ? keyword : heading);
    expect(screen.getByText('1개 선택됨')).toBeTruthy();
    expect(page.post).toHaveBeenCalledTimes(1);
  }
);

test('manager has view only without creation or selection actions', async () => {
  fixture('/items', 'manager');
  await screen.findByText(row.code);
  expect(screen.queryByRole('link', { name: '등록' })).toBeNull();
  expect(screen.queryByLabelText('현재 페이지 전체 선택')).toBeNull();
  expect(screen.queryByRole('button', { name: '선택 상태 변경' })).toBeNull();
});

test('a late result from a previous URL never replaces the latest result', async () => {
  let finish!: (value: unknown) => void;
  const first = new Promise((resolve) => {
    finish = resolve;
  });
  const page = fixture('/items?q=old', 'super', (path) =>
    path.includes('old')
      ? first
      : Promise.resolve({ ...response, data: [{ ...row, name: '최신 결과' }] })
  );
  await act(() => page.router.navigate('/items?q=new'));
  await screen.findByText('최신 결과');
  await act(async () =>
    finish({ ...response, data: [{ ...row, name: '이전 결과' }] })
  );
  expect(screen.queryByText('이전 결과')).toBeNull();
  expect(screen.getByText('최신 결과')).toBeTruthy();
});

test('submitting the same search refreshes without adding an identical history entry', async () => {
  const page = fixture();
  await screen.findByText(row.code);
  const key = page.router.state.location.key;
  fireEvent.click(screen.getByRole('button', { name: '검색' }));
  await waitFor(() => expect(itemsCalls(page.get)).toHaveLength(2));
  expect(page.router.state.location.key).toBe(key);
});

test('reset discards a pending bulk completion and permits a new bulk operation', async () => {
  const page = fixture();
  await screen.findByText(row.code);
  let finish!: (value: unknown) => void;
  page.post.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const view = (paused: boolean) => (
    <TestRouter router={page.router} toasts>
      <ReadPauseContext.Provider value={paused}>
        <ItemListPage api={page.api} user={user} />
      </ReadPauseContext.Provider>
    </TestRouter>
  );
  fireEvent.click(screen.getByLabelText(`${row.code} 선택`));
  fireEvent.click(screen.getByRole('button', { name: '선택 상태 변경' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  page.rerender(view(true));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(page.post).not.toHaveBeenCalled();
  page.rerender(view(false));
  await screen.findByText(row.code);

  const changeSelected = () => {
    fireEvent.click(screen.getByLabelText(`${row.code} 선택`));
    fireEvent.click(screen.getByRole('button', { name: '선택 상태 변경' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '선택 상태 변경',
      })
    );
  };
  changeSelected();
  page.rerender(view(true));
  page.rerender(view(false));
  await screen.findByText(row.code);
  changeSelected();
  await waitFor(() => expect(page.post).toHaveBeenCalledTimes(2));
  await toastAnnouncer('success').findByText('1개 항목의 상태를 변경했습니다.');
  await act(async () => finish({ data: { updated: 99 } }));
  expect(
    toastAnnouncer('success').queryByText('99개 항목의 상태를 변경했습니다.')
  ).toBeNull();
});

test('invalid URL dates remain visible and editable without querying until repaired', async () => {
  const page = fixture('/items?q=ITEM&createdFrom=abc');
  const input = screen.getByLabelText('등록일 시작') as HTMLInputElement;
  expect(input.type).toBe('text');
  expect(input.value).toBe('abc');
  expect(itemsCalls(page.get)).toHaveLength(0);
  fireEvent.change(input, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: '검색' }));
  await screen.findByText(row.code);
  expect(page.router.state.location.search).toBe('?q=ITEM');
});

test('invalid URL status can be unchecked independently while other filters remain', async () => {
  const page = fixture('/items?q=ITEM&status=foo');
  fireEvent.click(screen.getByLabelText('알 수 없는 상태 (foo)'));
  fireEvent.click(screen.getByRole('button', { name: '검색' }));
  await screen.findByText(row.code);
  expect(page.router.state.location.search).toBe('?q=ITEM');
});

test('an unknown category stays explicitly selected instead of appearing as all', async () => {
  fixture('/items?categoryId=999');
  const option = await screen.findByRole('option', {
    name: '알 수 없는 분류 (999)',
  });
  expect((option as HTMLOptionElement).selected).toBe(true);
});

test('out-of-range pagination offers first page while preserving all other filters', async () => {
  const page = fixture('/items?q=ITEM&page=99', 'super', async () => ({
    ...response,
    data: [],
    pagination: { page: 99, limit: 20, total: 45, pages: 3 },
  }));
  await screen.findByText(
    '페이지 범위를 벗어났습니다. 1~3페이지를 선택해 주세요.'
  );
  expect(screen.queryByText(labels.emptyTable.filtered)).toBeNull();
  expect(
    (screen.getByRole('button', { name: '이전' }) as HTMLButtonElement).disabled
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '첫 페이지로' }));
  await waitFor(() =>
    expect(page.router.state.location.search).toBe('?q=ITEM')
  );
});

test('an empty search has one full-width row with the existing reset action', async () => {
  const page = fixture('/items?q=missing', 'super', async (path) =>
    path.includes('?')
      ? { data: [], pagination: { page: 1, limit: 20, total: 0, pages: 0 } }
      : response
  );
  const message = await screen.findByText(labels.emptyTable.filtered);
  expect(message.closest('td')?.colSpan).toBe(11);
  expect(screen.getAllByText(labels.emptyTable.filtered)).toHaveLength(1);
  expect(document.activeElement).toBe(document.body);
  const empty = within(message.closest('tr')!);
  expect(empty.getByText(labels.emptyTable.filterHint)).toBeTruthy();
  expect(empty.queryByRole('link', { name: labels.catalog.create })).toBeNull();
  fireEvent.click(empty.getByRole('button', { name: labels.itemList.reset }));
  await screen.findByRole('link', { name: row.code });
  expect(page.router.state.location.search).toBe('');
});

test('search error summaries identify conditions without visible form controls', async () => {
  const { router, get } = fixture('/items?page=0');
  const message = '페이지: 1 이상의 정수를 입력해 주세요.';
  expect(await toastAnnouncer('error').findByText(message)).toBeTruthy();
  expect(document.activeElement).toBe(
    screen.getByRole('heading', { name: labels.items, level: 1 })
  );
  fireEvent.click(screen.getByRole('button', { name: labels.dismissNotice }));
  expect(toastAnnouncer('error').queryByText(message)).toBeNull();

  await act(async () => router.navigate('/items?page=bad'));
  expect(toastAnnouncer('error').getByText(message)).toBeTruthy();
  expect(itemsCalls(get)).toEqual([]);
});
