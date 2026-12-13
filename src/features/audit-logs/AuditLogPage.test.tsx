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
import type { AuditLog, ListResponse, SessionUser } from '../../api/contracts';
import { localDay } from '../../shared/auditLogs';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { toastAnnouncer } from '../../test/toastAnnouncer';
import { AuditLogPage } from './AuditLogPage';

const NOW = Date.parse('2026-11-16T03:00:00.000Z');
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
const row: AuditLog = {
  id: 1,
  actorId: 2,
  actorEmail: 'admin@example.com',
  actorName: '관리자 예시',
  method: 'PATCH',
  path: '/items/1',
  params:
    '{"changedFields":["status","categoryId"],"status":"active","categoryId":2}',
  statusCode: 200,
  ip: '127.0.0.1',
  createdAt: '2026-11-16T03:00:00.000Z',
};
const failed: AuditLog = {
  ...row,
  id: 2,
  actorId: null,
  actorName: null,
  actorEmail: 'attempt@example.com',
  method: 'POST',
  path: '/auth/login',
  params: '{"email":"attempt@example.com"}',
  statusCode: 401,
  errorCode: 'INVALID_CREDENTIALS',
};
function list(
  data = [row, failed],
  pagination: Partial<ListResponse<AuditLog>['pagination']> = {}
): ListResponse<AuditLog> {
  return {
    data,
    pagination: {
      page: 1,
      limit: 20,
      total: data.length,
      pages: 1,
      ...pagination,
    },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function fixture({
  path = '/audit-logs',
  role = 'super',
  read,
}: {
  path?: string;
  role?: SessionUser['role'];
  read?: (path: string) => Promise<unknown>;
} = {}) {
  const router = createTestRouter([path]);
  const get = vi.fn((path: string) =>
    read
      ? read(path)
      : Promise.resolve(
          /^\/audit-logs\/\d+$/.test(path)
            ? { data: path.endsWith('/2') ? failed : row }
            : list()
        )
  );
  const post = vi.fn(),
    patch = vi.fn(),
    remove = vi.fn();
  const api = {
    get,
    post,
    patch,
    delete: remove,
  } as unknown as PublicApiClient;
  const view = (
    nextUser = { ...user, role },
    paused = false,
    nextApi = api
  ) => (
    <TestRouter router={router} toasts>
      <ReadPauseContext.Provider value={paused}>
        <AuditLogPage api={nextApi} user={nextUser} />
      </ReadPauseContext.Provider>
    </TestRouter>
  );
  const page = render(view());
  return {
    ...page,
    router,
    get,
    post,
    patch,
    remove,
    api,
    update: (nextUser = { ...user, role }, paused = false, nextApi = api) =>
      page.rerender(view(nextUser, paused, nextApi)),
  };
}
const button = (name: string) =>
  screen.getByRole('button', { name }) as HTMLButtonElement;
function detailButton(path = row.path) {
  return screen.getByRole('button', {
    name: (name) => name.includes(path) && name.endsWith(' 상세'),
  }) as HTMLButtonElement;
}

beforeEach(() => {
  now = NOW;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

test('an empty audit period explains the search and offers reset only for nondefault filters', async () => {
  const page = fixture({
    path: '/audit-logs?actor=missing',
    read: async () => list([]),
  });
  const message = await screen.findByText('조건에 맞는 기록이 없습니다.');
  expect(message.closest('td')?.colSpan).toBe(6);
  fireEvent.click(
    within(message.closest('tr')!).getByRole('button', { name: '검색 초기화' })
  );
  const today = localDay(NOW);
  await waitFor(() => {
    expect(page.router.state.location.search).toBe(
      `?from=${today}&to=${today}`
    );
    const empty = within(
      screen.getByText('조건에 맞는 기록이 없습니다.').closest('tr')!
    );
    expect(empty.getByText('조회 기간을 넓혀 보세요.')).toBeTruthy();
    expect(empty.queryByRole('button', { name: '검색 초기화' })).toBeNull();
  });
});

test('default today is frozen in the URL before exactly one GET without adding history', async () => {
  const page = fixture();
  await screen.findByText(row.actorName!);
  const today = localDay(NOW);
  expect(page.router.state.location.search).toBe(`?from=${today}&to=${today}`);
  expect(page.router.state.historyAction).toBe('REPLACE');
  expect(page.get).toHaveBeenCalledTimes(1);
  expect(page.get).toHaveBeenCalledWith(
    `/audit-logs?from=${today}&to=${today}`
  );
  expect((screen.getByLabelText('조회 시작일') as HTMLInputElement).value).toBe(
    today
  );
  expect((screen.getByLabelText('조회 종료일') as HTMLInputElement).value).toBe(
    today
  );
  const dateHint = screen
    .getByText('종료일을 포함해 최대 31일까지 조회할 수 있습니다.')
    .closest<HTMLElement>('.ja-filter-hint');
  expect(dateHint?.closest('.ja-filter-actions')).toBeTruthy();
  for (const name of ['조회 시작일', '조회 종료일']) {
    expect(screen.getByLabelText(name).getAttribute('aria-describedby')).toBe(
      dateHint?.id
    );
  }
  expect(screen.getByRole('combobox', { name: '페이지당 개수' })).toBeTruthy();
  expect(screen.queryByRole('navigation', { name: '페이지 이동' })).toBeNull();
  expect(screen.queryByText(/2건 중/)).toBeNull();
  expect(screen.queryByText(/적용된 조건/)).toBeNull();
  expect(
    within(screen.getByRole('combobox', { name: '메서드' })).queryByRole(
      'option',
      { name: /^GET/ }
    )
  ).toBeNull();
});

test('opens existing GET filters and removes the legacy option when cleared', async () => {
  const page = fixture({ path: '/audit-logs?method=GET' });
  await screen.findByText(row.actorName!);
  const method = screen.getByRole('combobox', {
    name: '메서드',
  }) as HTMLSelectElement;
  expect(method.value).toBe('GET');
  expect(
    within(method).getByRole('option', { name: 'GET (이전 기록)' })
  ).toBeTruthy();
  expect(page.get).toHaveBeenCalledWith(
    `/audit-logs?from=${localDay(NOW)}&to=${localDay(NOW)}&method=GET`
  );
  fireEvent.change(method, { target: { value: '' } });
  fireEvent.click(button('검색'));
  await waitFor(() => expect(page.get).toHaveBeenCalledTimes(2));
  expect(
    new URLSearchParams(page.router.state.location.search).has('method')
  ).toBe(false);
  expect(within(method).queryByRole('option', { name: /^GET/ })).toBeNull();
});

test('a valid URL missing dates adds resolved dates while preserving actor method and page', async () => {
  const page = fixture({ path: '/audit-logs?actor=admin&method=POST&page=2' });
  await screen.findByText(row.actorName!);
  expect(
    Object.fromEntries(new URLSearchParams(page.router.state.location.search))
  ).toEqual({
    from: localDay(NOW),
    to: localDay(NOW),
    actor: 'admin',
    method: 'POST',
    page: '2',
  });
  expect(page.get).toHaveBeenCalledTimes(1);
});

test.each([
  '?from=',
  '?from=broken',
  '?to=2026-02-30',
  '?from=2026-01-01&to=2026-02-01',
  '?from=2026-11-16&to=2026-11-15',
  '?method=HEAD',
  '?method=',
  '?actor= ',
  '?method=POST&method=POST',
  '?page=0',
  '?page=9007199254740992',
  '?limit=30',
  '?unknown=x',
  '?__proto__=x',
])('invalid URL stays unchanged and sends no GET (%s)', async (query) => {
  const page = fixture({ path: '/audit-logs' + query });
  await toastAnnouncer('error').findByText('검색 조건을 확인해 주세요.');
  expect(page.get).not.toHaveBeenCalled();
  expect(page.router.state.location.search).toBe(query);
  expect(screen.queryByRole('table')).toBeNull();
});

test('invalid dates and unknown methods are visible and repairable while preserving actor', async () => {
  const page = fixture({
    path: '/audit-logs?actor=example&method=HEAD&from=broken',
  });
  const from = screen.getByLabelText('조회 시작일') as HTMLInputElement;
  expect(from.type).toBe('text');
  expect(from.value).toBe('broken');
  const descriptions = from
    .getAttribute('aria-describedby')!
    .split(/\s+/)
    .map((id) => document.getElementById(id));
  expect(descriptions[0]?.classList.contains('ja-filter-hint')).toBe(true);
  expect(descriptions[1]?.classList.contains('ja-field-error')).toBe(true);
  expect(
    (
      screen.getByRole('option', {
        name: '알 수 없는 값 (HEAD)',
      }) as HTMLOptionElement
    ).selected
  ).toBe(true);
  expect(toastAnnouncer('error').getByText(/^조회 시작일:/)).toBeTruthy();
  fireEvent.change(from, { target: { value: localDay(NOW) } });
  fireEvent.change(screen.getByLabelText('메서드'), {
    target: { value: 'POST' },
  });
  fireEvent.click(button('검색'));
  await screen.findByText(row.actorName!);
  expect(
    Object.fromEntries(new URLSearchParams(page.router.state.location.search))
  ).toEqual({
    from: localDay(NOW),
    to: localDay(NOW),
    actor: 'example',
    method: 'POST',
  });
  expect((screen.getByLabelText('조회 시작일') as HTMLInputElement).type).toBe(
    'date'
  );
});

test('filters commit with page one and browser back restores submitted values', async () => {
  const page = fixture({
    path: '/audit-logs?from=2026-11-01&to=2026-11-15&page=2&limit=50',
  });
  await screen.findByText(row.actorName!);
  fireEvent.change(screen.getByLabelText('조회 시작일'), {
    target: { value: '2026-11-02' },
  });
  fireEvent.change(screen.getByLabelText('조회 종료일'), {
    target: { value: '2026-11-16' },
  });
  fireEvent.change(screen.getByLabelText('관리자 · 이메일 / 이름'), {
    target: { value: ' ADMIN@ ' },
  });
  fireEvent.change(screen.getByLabelText('메서드'), {
    target: { value: 'PATCH' },
  });
  fireEvent.submit(button('검색').closest('form')!);
  await waitFor(() =>
    expect(
      Object.fromEntries(new URLSearchParams(page.router.state.location.search))
    ).toEqual({
      from: '2026-11-02',
      to: '2026-11-16',
      actor: 'ADMIN@',
      method: 'PATCH',
      limit: '50',
    })
  );
  await act(() => page.router.navigate(-1));
  await waitFor(() =>
    expect(
      (screen.getByLabelText('조회 시작일') as HTMLInputElement).value
    ).toBe('2026-11-01')
  );
  expect(
    (screen.getByLabelText('관리자 · 이메일 / 이름') as HTMLInputElement).value
  ).toBe('');
  expect(page.router.state.location.search).toContain('page=2');
});

test('invalid date draft preserves applied results and makes no GET', async () => {
  const page = fixture();
  await screen.findByText(row.actorName!);
  fireEvent.change(screen.getByLabelText('조회 시작일'), {
    target: { value: '' },
  });
  fireEvent.click(button('검색'));
  expect(toastAnnouncer('error').getByText(/^조회 시작일:/)).toBeTruthy();
  expect(page.get).toHaveBeenCalledTimes(1);
  expect(screen.getByText(row.actorName!)).toBeTruthy();
});

test('invalid page size remains visible and is repairable without discarding other filters', async () => {
  const page = fixture({ path: '/audit-logs?actor=example&limit=30' });
  expect(
    (
      screen.getByRole('option', {
        name: '알 수 없는 값 (30)',
      }) as HTMLOptionElement
    ).selected
  ).toBe(true);
  fireEvent.change(screen.getByLabelText('페이지당 개수'), {
    target: { value: '50' },
  });
  fireEvent.click(button('검색'));
  await screen.findByText(row.actorName!);
  expect(
    Object.fromEntries(new URLSearchParams(page.router.state.location.search))
  ).toEqual({
    from: localDay(NOW),
    to: localDay(NOW),
    actor: 'example',
    limit: '50',
  });
});

test('invalid actor draft focuses its control after the field error is rendered', async () => {
  const page = fixture();
  await screen.findByText(row.actorName!);
  const actor = screen.getByLabelText('관리자 · 이메일 / 이름');
  fireEvent.change(actor, { target: { value: 'bad\u0001actor' } });
  fireEvent.click(button('검색'));
  expect(document.activeElement).toBe(actor);
  expect(actor.getAttribute('aria-invalid')).toBe('true');
  expect(page.get).toHaveBeenCalledTimes(1);
});

test('same URL search refreshes once and reset computes fresh today after midnight', async () => {
  const page = fixture();
  await screen.findByText(row.actorName!);
  const key = page.router.state.location.key;
  fireEvent.click(button('검색'));
  await waitFor(() => expect(page.get).toHaveBeenCalledTimes(2));
  expect(page.router.state.location.key).toBe(key);
  now += 86400000;
  fireEvent.click(button('새로고침'));
  await waitFor(() => expect(page.get).toHaveBeenCalledTimes(3));
  expect(page.get.mock.calls[2][0]).toContain(
    `from=${localDay(NOW)}&to=${localDay(NOW)}`
  );
  fireEvent.click(button('검색 초기화'));
  await waitFor(() =>
    expect(page.router.state.location.search).toBe(
      `?from=${localDay(now)}&to=${localDay(now)}`
    )
  );
});

test('page-size and out-of-range first-page actions preserve applied filters', async () => {
  const page = fixture({
    path: '/audit-logs?from=2026-11-01&to=2026-11-16&actor=admin&page=99',
    read: async () => list([], { page: 99, pages: 2, total: 45 }),
  });
  await screen.findByRole('table');
  expect(
    screen.getByText('페이지 범위를 벗어났습니다. 1~2페이지를 선택해 주세요.')
  ).toBeTruthy();
  expect(button('이전').disabled).toBe(true);
  expect(button('다음').disabled).toBe(true);
  fireEvent.click(button('첫 페이지로'));
  await waitFor(() =>
    expect(page.router.state.location.search).toBe(
      '?from=2026-11-01&to=2026-11-16&actor=admin'
    )
  );
  fireEvent.change(screen.getByLabelText('페이지당 개수'), {
    target: { value: '100' },
  });
  await waitFor(() =>
    expect(page.router.state.location.search).toBe(
      '?from=2026-11-01&to=2026-11-16&actor=admin&limit=100'
    )
  );
});

test.each(['super', 'admin'] as const)(
  '%s sees actor details anonymous email HTTP results and IP',
  async (role) => {
    fixture({ role });
    await screen.findByText(row.actorName!);
    expect(screen.getByText(row.actorEmail!)).toBeTruthy();
    expect(screen.getByText(failed.actorEmail!)).toBeTruthy();
    expect(screen.getByText('성공 · HTTP 200')).toBeTruthy();
    const failure = screen.getByText('실패 · HTTP 401');
    expect(failure.nextElementSibling).toBe(
      screen.getByText('INVALID_CREDENTIALS', { selector: 'code' })
    );
    expect(screen.getAllByText('127.0.0.1')).toHaveLength(2);
    expect(detailButton().tagName).toBe('BUTTON');
    expect(detailButton().type).toBe('button');
  }
);

test('manager is denied locally without querying or changing the URL', () => {
  const page = fixture({ role: 'manager' });
  expect(screen.getByText('접근 권한이 없습니다.').getAttribute('role')).toBe(
    'alert'
  );
  expect(page.get).not.toHaveBeenCalled();
  expect(page.router.state.location.search).toBe('');
});

test('detail opens one GET renders pretty JSON and Escape restores focus without writes', async () => {
  const page = fixture();
  await screen.findByText(row.actorName!);
  const origin = detailButton();
  origin.focus();
  fireEvent.click(origin);
  const modal = screen.getByRole('dialog', { name: '사용 기록 상세' });
  const pretty = await within(modal).findByLabelText('파라미터 JSON');
  expect(
    within(modal)
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent)
  ).toEqual(['요청 정보', '파라미터']);
  const [details] = modal.querySelectorAll('dl');
  expect(
    Array.from(details.querySelectorAll('dt'), (term) => term.textContent)
  ).toEqual(['일시', '관리자', 'IP', '요청', '결과']);
  expect(details.querySelector('time')?.dateTime).toBe(row.createdAt);
  expect(within(details).getByText(row.actorName!)).toBeTruthy();
  expect(within(details).getByText(row.actorEmail!)).toBeTruthy();
  expect(within(details).getByText(row.ip)).toBeTruthy();
  expect(within(details).getByText(row.method)).toBeTruthy();
  expect(within(details).getByText(row.path)).toBeTruthy();
  expect(within(details).getByText('성공 · HTTP 200')).toBeTruthy();
  expect(
    within(modal).getByRole('heading', { name: '요약', level: 4 })
  ).toBeTruthy();
  expect(
    within(modal).getByRole('heading', { name: '원본 JSON', level: 4 })
  ).toBeTruthy();
  expect(pretty.tabIndex).toBe(0);
  expect(within(modal).getByText('변경한 항목')).toBeTruthy();
  expect(within(modal).getByText('상태, 분류')).toBeTruthy();
  expect(within(modal).getByText('사용', { exact: true })).toBeTruthy();
  expect(pretty.textContent).toBe(
    JSON.stringify(JSON.parse(row.params!), null, 2)
  );
  expect(page.get).toHaveBeenCalledWith('/audit-logs/1');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(origin);
  expect(page.post).not.toHaveBeenCalled();
  expect(page.patch).not.toHaveBeenCalled();
  expect(page.remove).not.toHaveBeenCalled();
});

test('a record without parameters uses a plain message without an empty code panel', async () => {
  fixture({
    read: async (path) =>
      path === '/audit-logs/1' ? { data: { ...row, params: null } } : list(),
  });
  await screen.findByText(row.actorName!);
  fireEvent.click(detailButton());
  const modal = within(screen.getByRole('dialog', { name: '사용 기록 상세' }));
  expect((await modal.findByText('기록된 파라미터가 없습니다.')).tagName).toBe(
    'P'
  );
  expect(modal.queryByLabelText('파라미터 JSON')).toBeNull();
  expect(modal.queryByRole('heading', { name: '원본 JSON' })).toBeNull();
});

test('row click opens the same modal once and returns focus to its detail button', async () => {
  const page = fixture();
  await screen.findByText(row.actorName!);
  const origin = detailButton();
  fireEvent.click(screen.getByText(row.path));
  await within(screen.getByRole('dialog')).findByLabelText('파라미터 JSON');
  expect(
    page.get.mock.calls.filter(([path]) => path === '/audit-logs/1')
  ).toHaveLength(1);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(document.activeElement).toBe(origin);
});

test('pending detail GET is dismissible and its late response cannot reopen the modal', async () => {
  const pending = deferred<unknown>();
  const page = fixture({
    read: async (path) => (path === '/audit-logs/1' ? pending.promise : list()),
  });
  await screen.findByText(row.actorName!);
  const origin = detailButton();
  fireEvent.click(origin);
  expect(
    within(screen.getByRole('dialog')).getByText('불러오는 중…')
  ).toBeTruthy();
  within(screen.getByRole('dialog'))
    .getAllByRole('button', { name: '닫기' })
    .forEach((element) =>
      expect((element as HTMLButtonElement).disabled).toBe(false)
    );
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(document.activeElement).toBe(origin);
  await act(async () => pending.resolve({ data: row }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(page.get).toHaveBeenCalledTimes(2);
});

test('second detail ignores the first detail response after close and reopen', async () => {
  const pending = deferred<unknown>();
  fixture({
    read: async (path) =>
      path === '/audit-logs/1'
        ? pending.promise
        : path === '/audit-logs/2'
        ? { data: failed }
        : list(),
  });
  await screen.findByText(row.actorName!);
  fireEvent.click(detailButton());
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.click(detailButton(failed.path));
  const modal = within(screen.getByRole('dialog'));
  const result = await modal.findByText('실패 · HTTP 401');
  const code = modal.getByText('INVALID_CREDENTIALS');
  expect(code.tagName).toBe('CODE');
  expect(result.nextElementSibling).toBe(code);
  await act(async () =>
    pending.resolve({ data: { ...row, params: '{"old":"never-old-detail"}' } })
  );
  expect(
    within(screen.getByRole('dialog')).queryByText('성공 · HTTP 200')
  ).toBeNull();
  expect(screen.queryByText(/never-old-detail/)).toBeNull();
});

test.each(['query', 'api', 'account', 'reset', 'permission'] as const)(
  '%s change closes detail and ignores delayed data',
  async (change) => {
    const pending = deferred<unknown>();
    const page = fixture({
      read: async (path) =>
        path === '/audit-logs/1' ? pending.promise : list(),
    });
    await screen.findByText(row.actorName!);
    fireEvent.click(detailButton());
    if (change === 'query')
      await act(() =>
        page.router.navigate(
          `/audit-logs?from=${localDay(NOW)}&to=${localDay(NOW)}&method=POST`
        )
      );
    else if (change === 'api')
      page.update(user, false, {
        get: vi.fn().mockResolvedValue(list()),
      } as unknown as PublicApiClient);
    else
      page.update(
        change === 'account'
          ? { ...user, id: 2 }
          : change === 'permission'
          ? { ...user, role: 'manager' }
          : user,
        change === 'reset'
      );
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () =>
      pending.resolve({
        data: { ...row, params: '{"old":"never-late-detail"}' },
      })
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/never-late-detail/)).toBeNull();
  }
);

test('detail network failure retries its GET and does not expose malformed raw params', async () => {
  let attempt = 0;
  const page = fixture({
    read: async (path) => {
      if (path !== '/audit-logs/1') return list();
      if (!attempt++) throw new ApiError(0, 'NETWORK_ERROR', 'network');
      return { data: { ...row, params: '{"password":"never-raw-password"' } };
    },
  });
  await screen.findByText(row.actorName!);
  fireEvent.click(detailButton());
  const modal = screen.getByRole('dialog');
  await within(modal).findByRole('alert');
  fireEvent.click(within(modal).getByRole('button', { name: '다시 시도' }));
  await within(modal).findByText(
    '파라미터 형식을 확인할 수 없습니다. 원문은 표시하지 않습니다.'
  );
  expect(modal.textContent).not.toContain('never-raw-password');
  expect(
    page.get.mock.calls.filter(([path]) => path === '/audit-logs/1')
  ).toHaveLength(2);
});

test('late previous-search list response cannot replace current results', async () => {
  const pending = deferred<unknown>();
  const page = fixture({
    path: '/audit-logs?actor=old',
    read: async (path) =>
      path.includes('actor=old')
        ? pending.promise
        : list([{ ...row, actorName: '새 결과' }]),
  });
  await act(() => page.router.navigate('/audit-logs?actor=new'));
  await screen.findByText('새 결과');
  await act(async () =>
    pending.resolve(list([{ ...row, actorName: '오래된 결과' }]))
  );
  expect(screen.queryByText('오래된 결과')).toBeNull();
});
