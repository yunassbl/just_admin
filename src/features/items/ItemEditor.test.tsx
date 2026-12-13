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
import { Link, Route, Routes, useLocation } from 'react-router';
import { TestRouter } from '../../test/TestRouter';
import { toastAnnouncer } from '../../test/toastAnnouncer';
import { PublicApiClient } from '../../api/client';
import type {
  Category,
  Item,
  ItemInput,
  Role,
  SessionUser,
} from '../../api/contracts';
import { createSessionStore } from '../../auth/session';
import { labels as l } from '../../config/labels';
import { messages } from '../../config/messages';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ItemCreatePage } from './ItemCreatePage';
import { ItemDetail } from './ItemDetailPage';
import { itemListReturn } from './itemForm';
import { itemLabels as t } from './itemLabels';

const user: SessionUser = {
  id: 1,
  name: '관리자',
  email: 'super@example.com',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
const initial: Item = {
  id: 1,
  code: 'ITEM-0001',
  name: '기준 항목',
  categoryId: 1,
  status: 'active',
  ownerName: '담당자',
  ownerEmail: 'owner@example.com',
  ownerPhone: '010-1234-5678',
  amount: 1000,
  usage: 5,
  limit: 10,
  startDate: '2026-11-01',
  memo: '예제 메모',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
};
const categories: Category[] = [
  {
    id: 1,
    code: 'CAT_1',
    name: '현재 분류',
    isActive: false,
    description: '',
    sortOrder: 1,
    createdAt: '2026-11-01T00:00:00Z',
  },
  {
    id: 2,
    code: 'CAT_2',
    name: '사용 분류',
    isActive: true,
    description: '',
    sortOrder: 2,
    createdAt: '2026-11-01T00:00:00Z',
  },
];
function response(body: unknown, status = 200): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as Response;
}
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
interface Request {
  method: string;
  path: string;
  body: Partial<ItemInput> & { name?: string };
}
function Location() {
  const value = useLocation();
  return (
    <output data-testid="location">
      {value.pathname}
      {value.search}
    </output>
  );
}
function fixture(
  override?: (
    request: Request,
    next: () => Response
  ) => Promise<Response> | undefined
) {
  let item = { ...initial };
  const session = createSessionStore({
    storage: {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    },
  });
  session.set({
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresIn: 900,
    user,
  });
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request: Request = {
        method: init?.method ?? 'GET',
        path: String(input).replace('/demo-api', ''),
        body: JSON.parse(String(init?.body ?? '{}')),
      };
      const next = () => {
        if (
          request.method === 'GET' &&
          /^\/items\/[12]\/(?:notes|attachments)$/.test(request.path)
        )
          return response({
            data: [],
            pagination: { page: 1, limit: 0, total: 0, pages: 1 },
          });
        if (request.method === 'GET' && request.path === '/categories')
          return response({
            data: categories,
            pagination: { page: 1, limit: 2, total: 2, pages: 1 },
          });
        if (request.method === 'GET' && /^\/items\/[12]$/.test(request.path))
          return response({
            data: { ...item, id: Number(request.path.split('/')[2]) },
          });
        if (request.method === 'GET')
          return response(
            { error: { code: 'NOT_FOUND', message: 'missing' } },
            404
          );
        if (request.method === 'POST') {
          item = { ...item, ...request.body, id: 2, code: 'ITEM-0002' };
          return response({ data: item }, 201);
        }
        if (request.method === 'PATCH') {
          item = {
            ...item,
            ...request.body,
            updatedAt: '2026-11-02T00:00:00Z',
          };
          return response({ data: item });
        }
        if (request.method === 'DELETE') return response(undefined, 204);
        throw new Error('Unexpected request');
      };
      return override?.(request, next) ?? next();
    }
  );
  const api = new PublicApiClient({
    baseUrl: '/demo-api',
    session,
    fetch: fetcher as typeof fetch,
  });
  const view = ({
    path = '/items/1',
    paused = false,
    role = 'super' as Role,
  } = {}) => (
    <TestRouter initialEntries={[path]} toasts>
      <ReadPauseContext.Provider value={paused}>
        <Location />
        <Link to="/away">다른 화면으로</Link>
        <Link to="/items/2">두 번째 항목으로</Link>
        <Routes>
          <Route
            path="/items/new"
            element={<ItemCreatePage api={api} user={{ ...user, role }} />}
          />
          <Route
            path="/items/:id"
            element={<ItemDetail api={api} user={{ ...user, role }} />}
          />
          <Route path="/items" element={<h1>항목 목록</h1>} />
          <Route path="/away/*" element={<h1>다른 화면</h1>} />
        </Routes>
      </ReadPauseContext.Provider>
    </TestRouter>
  );
  return {
    view,
    fetcher,
    replaceItem: (value: Item) => {
      item = value;
    },
    mutations: (method: string) =>
      fetcher.mock.calls.filter(([, init]) => init?.method === method),
  };
}
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), {
    target: { value },
  });
}
function submitSave() {
  fireEvent.submit(
    screen.getByRole('button', { name: l.save }).closest('form')!
  );
}
function unload() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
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

test('creates the card form, validates fields, and preserves the URL list return without a successful-save warning', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = fixture();
  render(
    page.view({ path: '/items/new?from=%2Fitems%3Fpage%3D2%26status%3Dactive' })
  );
  await screen.findByRole('option', { name: '사용 분류' });
  expect(screen.queryByRole('option', { name: /현재 분류/ })).toBeNull();
  expect(unload()).toBe(false);
  submitSave();
  expect(page.mutations('POST')).toHaveLength(0);
  expect(
    screen
      .getByRole('textbox', { name: l.itemName })
      .getAttribute('aria-invalid')
  ).toBe('true');
  change(l.itemName, '  새 항목  ');
  change(t.category, '2');
  change(t.amount, '0');
  change(t.limit, '1');
  change(t.ownerEmail, 'bad');
  submitSave();
  expect(page.mutations('POST')).toHaveLength(0);
  change(t.ownerEmail, 'new@example.com');
  expect(unload()).toBe(true);
  submitSave();
  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toBe(
      '/items/2?from=%2Fitems%3Fpage%3D2%26status%3Dactive'
    )
  );
  expect(toastAnnouncer('success').getByText(t.saved)).toBeTruthy();
  expect(confirm).not.toHaveBeenCalled();
  expect(page.mutations('POST')).toHaveLength(1);
  const payload = JSON.parse(String(page.mutations('POST')[0][1]?.body));
  expect(payload.name).toBe('새 항목');
  expect(payload.amount).toBe(0);
  expect(payload.startDate).toBeNull();
  expect(payload).not.toHaveProperty('code');
  expect(payload).not.toHaveProperty('usage');
  expect(screen.getByRole('link', { name: l.list }).getAttribute('href')).toBe(
    '/items?page=2&status=active'
  );
  expect(unload()).toBe(false);
});

test('warns on app departure while creating and clears the guard after reset', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = fixture();
  const view = render(page.view({ path: '/items/new' }));
  await screen.findByRole('option', { name: '사용 분류' });
  change(l.itemName, '수정중');
  fireEvent.click(screen.getByRole('link', { name: '다른 화면으로' }));
  expect(confirm).toHaveBeenCalledWith(l.catalog.unsaved);
  expect(screen.queryByRole('heading', { name: '다른 화면' })).toBeNull();
  view.rerender(page.view({ path: '/items/new', paused: true }));
  expect(unload()).toBe(false);
  view.rerender(page.view({ path: '/items/new' }));
  await waitFor(() =>
    expect(
      (screen.getByRole('textbox', { name: l.itemName }) as HTMLInputElement)
        .value
    ).toBe('')
  );
});

test.each([422, 507])(
  'retains a creation draft after a server error (%i)',
  async (status) => {
    const page = fixture((request) =>
      request.method === 'POST'
        ? Promise.resolve(
            response(
              {
                error: {
                  code:
                    status === 422 ? 'VALIDATION_FAILED' : 'DEMO_STORAGE_FULL',
                  message: 'failed',
                  fields: status === 422 ? { name: '이름 확인' } : undefined,
                },
              },
              status
            )
          )
        : undefined
    );
    render(page.view({ path: '/items/new' }));
    await screen.findByRole('option', { name: '사용 분류' });
    change(l.itemName, '남길 이름');
    change(t.category, '2');
    submitSave();
    if (status === 422) {
      const error = await screen.findByText('이름 확인');
      expect(error.getAttribute('role')).toBe('alert');
      expect(toastAnnouncer('error').queryByText('이름 확인')).toBeNull();
    } else {
      await toastAnnouncer('error').findByText(messages.DEMO_STORAGE_FULL);
    }
    expect(
      (screen.getByRole('textbox', { name: l.itemName }) as HTMLInputElement)
        .value
    ).toBe('남길 이름');
    expect(screen.getByTestId('location').textContent).toBe('/items/new');
  }
);

test('ignores late create success across reset rather than navigating to its stale item', async () => {
  const gate = deferred<Response>();
  const page = fixture((request) =>
    request.method === 'POST' ? gate.promise : undefined
  );
  const view = render(page.view({ path: '/items/new' }));
  await screen.findByRole('option', { name: '사용 분류' });
  change(l.itemName, '이전 이름');
  change(t.category, '2');
  submitSave();
  submitSave();
  expect(page.mutations('POST')).toHaveLength(1);
  view.rerender(page.view({ path: '/items/new', paused: true }));
  view.rerender(page.view({ path: '/items/new' }));
  await act(async () => {
    gate.resolve(response({ data: { ...initial, id: 2 } }, 201));
    await gate.promise;
  });
  expect(screen.getByTestId('location').textContent).toBe('/items/new');
  expect(unload()).toBe(false);
});

test('edits all three sections without changing immutable fields, then rereads the saved item', async () => {
  const page = fixture();
  render(page.view());
  await screen.findByText(initial.name);
  fireEvent.click(screen.getByRole('button', { name: l.catalog.edit }));
  expect(document.activeElement).toBe(
    screen.getByRole('textbox', { name: l.itemName })
  );
  expect(
    screen.getByRole('option', { name: '현재 분류 (사용 안 함)' })
  ).toBeTruthy();
  change(l.itemName, '바꾼 이름');
  change(t.amount, '2500');
  change(t.ownerPhone, '010-1111-2222');
  change(l.memo, '새 메모');
  submitSave();
  await screen.findByText('바꾼 이름');
  expect(toastAnnouncer('success').getByText(t.saved)).toBeTruthy();
  const payload = JSON.parse(String(page.mutations('PATCH')[0][1]?.body));
  expect(payload).toMatchObject({
    name: '바꾼 이름',
    categoryId: 1,
    amount: 2500,
    memo: '새 메모',
  });
  expect(payload).not.toHaveProperty('code');
  expect(payload).not.toHaveProperty('id');
  expect(payload).not.toHaveProperty('usage');
  expect(unload()).toBe(false);
  expect(
    page.fetcher.mock.calls.filter(
      ([url, init]) =>
        String(url).endsWith('/items/1') && init?.method === 'GET'
    )
  ).toHaveLength(2);
});

test('keeps inline draft on cancelled discard and app departure, then restores edit-button focus', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = fixture();
  render(page.view());
  await screen.findByText(initial.name);
  fireEvent.click(screen.getByRole('button', { name: l.catalog.edit }));
  change(l.itemName, '남길 수정');
  const cancel = screen.getByRole('button', { name: l.cancel });
  fireEvent.click(cancel);
  const dialog = screen.getByRole('dialog', { name: l.catalog.discard });
  expect(within(dialog).getByText(l.catalog.unsaved)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: l.cancel }));
  expect(document.activeElement).toBe(cancel);
  expect(
    (screen.getByRole('textbox', { name: l.itemName }) as HTMLInputElement)
      .value
  ).toBe('남길 수정');
  fireEvent.click(screen.getByRole('link', { name: '다른 화면으로' }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(unload()).toBe(true);
  fireEvent.click(cancel);
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: l.catalog.discard,
    })
  );
  expect(screen.queryByRole('textbox', { name: l.itemName })).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: l.catalog.edit })
  );
  expect(unload()).toBe(false);
});

test.each([422, 507])(
  'retains inline draft after a rejected save (%i)',
  async (status) => {
    const page = fixture((request) =>
      request.method === 'PATCH'
        ? Promise.resolve(
            response(
              {
                error: {
                  code:
                    status === 422 ? 'VALIDATION_FAILED' : 'DEMO_STORAGE_FULL',
                  message: 'failed',
                  fields:
                    status === 422 ? { name: '서버 이름 확인' } : undefined,
                },
              },
              status
            )
          )
        : undefined
    );
    render(page.view());
    await screen.findByText(initial.name);
    fireEvent.click(screen.getByRole('button', { name: l.catalog.edit }));
    change(l.itemName, '유지할 수정');
    submitSave();
    if (status === 422) {
      const error = await screen.findByText('서버 이름 확인');
      expect(error.getAttribute('role')).toBe('alert');
      expect(toastAnnouncer('error').queryByText('서버 이름 확인')).toBeNull();
    } else {
      await toastAnnouncer('error').findByText(messages.DEMO_STORAGE_FULL);
    }
    expect(
      (screen.getByRole('textbox', { name: l.itemName }) as HTMLInputElement)
        .value
    ).toBe('유지할 수정');
    expect(unload()).toBe(true);
  }
);

test('only super can delete and the name must match exactly before submitting', async () => {
  const page = fixture();
  render(page.view({ path: '/items/1?from=%2Fitems%3Fpage%3D2' }));
  await screen.findByText(initial.name);
  fireEvent.click(screen.getByRole('button', { name: l.catalog.remove }));
  const dialog = screen.getByRole('dialog');
  expect(
    (
      within(dialog).getByRole('button', {
        name: l.catalog.remove,
      }) as HTMLButtonElement
    ).disabled
  ).toBe(true);
  change(t.deleteName, `${initial.name} `);
  fireEvent.submit(
    within(dialog)
      .getByRole('button', { name: l.catalog.remove })
      .closest('form')!
  );
  expect(page.mutations('DELETE')).toHaveLength(0);
  change(t.deleteName, initial.name);
  fireEvent.submit(
    within(dialog)
      .getByRole('button', { name: l.catalog.remove })
      .closest('form')!
  );
  await screen.findByRole('heading', { name: '항목 목록' });
  expect(JSON.parse(String(page.mutations('DELETE')[0][1]?.body))).toEqual({
    name: initial.name,
  });
  expect(screen.getByTestId('location').textContent).toBe('/items?page=2');
});

test.each(['admin', 'manager'] as const)(
  'applies item action permissions for %s',
  async (role) => {
    const page = fixture();
    render(page.view({ role }));
    await screen.findByText(initial.name);
    expect(screen.queryByRole('button', { name: l.catalog.remove })).toBeNull();
    expect(!!screen.queryByRole('button', { name: l.catalog.edit })).toBe(
      role === 'admin'
    );
  }
);

test.each([200, 507])(
  'drops the obsolete editor and ignores a late patch across reset (%i)',
  async (status) => {
    const gate = deferred<Response>();
    const page = fixture((request) =>
      request.method === 'PATCH' ? gate.promise : undefined
    );
    const view = render(page.view());
    await screen.findByText(initial.name);
    fireEvent.click(screen.getByRole('button', { name: l.catalog.edit }));
    change(l.itemName, '이전 수정');
    submitSave();
    submitSave();
    expect(page.mutations('PATCH')).toHaveLength(1);
    view.rerender(page.view({ paused: true }));
    page.replaceItem({ ...initial, name: '초기화 항목' });
    view.rerender(page.view());
    await screen.findByText('초기화 항목');
    await act(async () => {
      gate.resolve(
        status === 200
          ? response({ data: { ...initial, name: '이전 수정' } })
          : response(
              { error: { code: 'DEMO_STORAGE_FULL', message: 'full' } },
              507
            )
      );
      await gate.promise;
    });
    expect(screen.queryByRole('textbox', { name: l.itemName })).toBeNull();
    expect(toastAnnouncer('success').queryByText(t.saved)).toBeNull();
    expect(
      toastAnnouncer('error').queryByText(messages.DEMO_STORAGE_FULL)
    ).toBeNull();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(unload()).toBe(false);
  }
);

test('does not apply a late save after moving to another item id', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  const gate = deferred<Response>();
  const page = fixture((request) =>
    request.method === 'PATCH' ? gate.promise : undefined
  );
  render(page.view());
  await screen.findByText(initial.name);
  fireEvent.click(screen.getByRole('button', { name: l.catalog.edit }));
  change(l.itemName, '다른 화면에 쓰면 안 됨');
  submitSave();
  fireEvent.click(screen.getByRole('link', { name: '두 번째 항목으로' }));
  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toBe('/items/2')
  );
  await act(async () => {
    gate.resolve(
      response({ data: { ...initial, name: '다른 화면에 쓰면 안 됨' } })
    );
    await gate.promise;
  });
  expect(confirm).toHaveBeenCalled();
  expect(toastAnnouncer('success').queryByText(t.saved)).toBeNull();
  expect(screen.queryByRole('textbox', { name: l.itemName })).toBeNull();
  expect(unload()).toBe(false);
});

test.each(['abc', '999999'])(
  'shows not-found for invalid or absent item %s',
  async (id) => {
    const page = fixture();
    render(page.view({ path: `/items/${id}` }));
    const error = await screen.findByText(messages.NOT_FOUND);
    expect(error.getAttribute('role')).toBe('alert');
    expect(toastAnnouncer('error').queryByText(messages.NOT_FOUND)).toBeNull();
    expect(screen.queryByRole('button', { name: l.retry })).toBeNull();
    expect(screen.queryByRole('button', { name: l.catalog.edit })).toBeNull();
  }
);

test.each([
  '//example.com',
  '/items/1',
  '/items-evil',
  '/items?x=1#bad',
  '/items?x=1\\evil',
  'https://example.com',
  '/items\n',
])('rejects unsafe or non-list return location %s', (value) => {
  expect(itemListReturn(value)).toBe('/items');
});
test('keeps the exact list path and its filters', () => {
  expect(itemListReturn('/items?page=2&q=ITEM')).toBe('/items?page=2&q=ITEM');
});

test('returns focus once to edit after both saved-item and delayed-category reads finish', async () => {
  const gate = deferred<Response>();
  let categoryReads = 0;
  const page = fixture((request) =>
    request.path === '/categories' && ++categoryReads === 2
      ? gate.promise
      : undefined
  );
  render(page.view());
  await screen.findByText(initial.name);
  expect(document.activeElement).toBe(
    screen.getByRole('heading', { name: initial.name })
  );
  const edit = await screen.findByRole('button', { name: l.catalog.edit });
  await waitFor(() => expect((edit as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(edit);
  change(l.itemName, '저장한 이름');
  submitSave();
  await screen.findByText('저장한 이름');
  expect(
    (screen.getByRole('button', { name: l.catalog.edit }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  await act(async () => {
    gate.resolve(
      response({
        data: categories,
        pagination: { page: 1, limit: 2, total: 2, pages: 1 },
      })
    );
    await gate.promise;
  });
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: l.catalog.edit })
    )
  );
  screen.getByRole('link', { name: l.list }).focus();
  expect(document.activeElement).toBe(
    screen.getByRole('link', { name: l.list })
  );
});

test('focuses a newly entered detail heading without taking focus back on a later category update', async () => {
  const categoriesReady = deferred<Response>();
  const page = fixture((request) =>
    request.path === '/categories' ? categoriesReady.promise : undefined
  );
  render(page.view());
  await screen.findByRole('heading', { name: initial.name });
  expect(document.activeElement).toBe(
    screen.getByRole('heading', { name: initial.name })
  );
  const list = screen.getByRole('link', { name: l.list });
  list.focus();
  await act(async () => {
    categoriesReady.resolve(
      response({
        data: categories,
        pagination: { page: 1, limit: 2, total: 2, pages: 1 },
      })
    );
    await categoriesReady.promise;
  });
  await waitFor(() =>
    expect(
      (
        screen.getByRole('button', {
          name: l.catalog.edit,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false)
  );
  expect(document.activeElement).toBe(list);
});
