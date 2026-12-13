import { vi } from 'vitest';
import type { Mock, MockInstance } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { createTestRouter, TestRouter } from '../../test/TestRouter';
import { ApiError, PublicApiClient } from '../../api/client';
import type { ExportJob, SessionUser } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { messages } from '../../config/messages';
import { EXPORT_DELAY_MS } from '../../shared/exports';
import { DEFAULT_ITEM_FILTERS } from '../../shared/items';
import type { ItemFilters } from '../../shared/items';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ExportDialog } from './ExportDialog';
import { exportLabels as t } from './exportLabels';
import { ItemListPage } from './ItemListPage';
import { EXPORT_URL_REVOKE_DELAY_MS } from './useExportJob';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '예시',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
const pendingJob: ExportJob = {
  id: 7,
  resource: 'items',
  status: 'PENDING',
  fileName: null,
  createdAt: '2026-11-16T01:00:00.000Z',
};
const successJob: ExportJob = {
  ...pendingJob,
  status: 'SUCCESS',
  fileName: 'just-admin_items_20261116-1000.csv',
};
interface Request {
  method: 'GET' | 'POST' | 'DOWNLOAD';
  path: string;
  body?: unknown;
}
function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<unknown>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function fixture(
  override?: (request: Request, next: () => unknown) => unknown
) {
  let generation = 1;
  let nextId = pendingJob.id;
  const router = createTestRouter(['/items']);
  const requests: Request[] = [];
  const blob = new Blob(['\uFEFF코드,이름\r\nITEM-1,예시\r\n'], {
    type: 'text/csv;charset=utf-8',
  });
  const execute = async (
    method: Request['method'],
    path: string,
    body?: unknown
  ) => {
    const request = { method, path, body };
    requests.push(request);
    const next = () => {
      if (path === '/exports') return { data: { ...pendingJob, id: nextId++ } };
      if (method === 'DOWNLOAD') return blob;
      if (path.startsWith('/exports/'))
        return { data: { ...successJob, id: Number(path.split('/')[2]) } };
      if (path === '/categories')
        return {
          data: [],
          pagination: { page: 1, limit: 20, total: 0, pages: 0 },
        };
      return {
        data: [],
        pagination: { page: 1, limit: 20, total: 0, pages: 0 },
      };
    };
    return override?.(request, next) ?? next();
  };
  const api = {
    get: vi.fn((path: string) => execute('GET', path)),
    post: vi.fn((path: string, body?: unknown) => execute('POST', path, body)),
    download: vi.fn((path: string) => execute('DOWNLOAD', path)),
    captureSession: vi.fn(() => {
      const captured = generation;
      return () => captured === generation;
    }),
  } as unknown as PublicApiClient;
  const view = ({
    account = user,
    paused = false,
    filters = DEFAULT_ITEM_FILTERS,
    disabled = false,
    list = false,
    client = api,
  }: {
    account?: SessionUser;
    paused?: boolean;
    filters?: ItemFilters;
    disabled?: boolean;
    list?: boolean;
    client?: PublicApiClient;
  } = {}) => (
    <TestRouter router={router}>
      <ReadPauseContext.Provider value={paused}>
        <Routes>
          <Route
            path="/items/*"
            element={
              list ? (
                <ItemListPage api={client} user={account} />
              ) : (
                <ExportDialog
                  api={client}
                  user={account}
                  filters={filters}
                  disabled={disabled}
                />
              )
            }
          />
          <Route path="*" element={<h1>다른 화면</h1>} />
        </Routes>
      </ReadPauseContext.Provider>
    </TestRouter>
  );
  return {
    api,
    view,
    router,
    requests,
    blob,
    invalidateSession: () => {
      generation += 1;
    },
  };
}
function reason() {
  return screen.getByLabelText(new RegExp(`^${t.reason}`)) as HTMLInputElement;
}
function open() {
  const button = screen.getByRole('button', { name: t.action });
  fireEvent.click(button);
}
function typeReason(value = '업무 확인') {
  fireEvent.change(reason(), { target: { value } });
}
async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}
async function start() {
  open();
  typeReason();
  fireEvent.click(screen.getByRole('button', { name: t.create }));
  await flush();
}
async function tick(milliseconds = EXPORT_DELAY_MS) {
  await act(async () => {
    vi.advanceTimersByTime(milliseconds);
  });
}
let createUrl: Mock, revokeUrl: Mock, click: MockInstance, errors: MockInstance;
let clicked: { connected: boolean; href: string; name: string }[];
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
beforeEach(() => {
  vi.useFakeTimers();
  createUrl = vi.fn(() => `blob:export-${createUrl.mock.calls.length}`);
  revokeUrl = vi.fn();
  URL.createObjectURL = createUrl;
  URL.revokeObjectURL = revokeUrl;
  clicked = [];
  click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({
        connected: this.isConnected,
        href: this.href,
        name: this.download,
      });
    });
  errors = vi.spyOn(console, 'error');
});
afterEach(() => {
  try {
    expect(errors).not.toHaveBeenCalled();
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

test.each([
  { ...user, role: 'manager' as const },
  { ...user, status: 'inactive' as const },
  { ...user, mustChangePassword: true },
])(
  'accounts without export permission have no control or requests',
  (account) => {
    const page = fixture();
    render(page.view({ account }));
    expect(screen.queryByRole('button', { name: t.action })).toBeNull();
    expect(page.requests).toEqual([]);
  }
);

test('reason is required, bounded and focused, and Escape returns focus to the launcher', () => {
  const page = fixture();
  render(page.view());
  open();
  expect(document.activeElement).toBe(reason());
  expect(reason().getAttribute('placeholder')).toBe(t.reasonPlaceholder);
  expect(screen.getByText('0/30').getAttribute('aria-hidden')).toBe('true');
  expect(
    screen.getByText('현재 검색 결과 전체를 CSV 파일로 내보냅니다.')
  ).toBeTruthy();
  expect(screen.getByText(t.scopeHint)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t.create }));
  expect(screen.getByRole('alert').textContent).toBe(t.reasonHint);
  expect(document.activeElement).toBe(reason());
  typeReason('x'.repeat(31));
  expect(screen.getByText('31/30').getAttribute('aria-live')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: t.create }));
  expect(page.requests).toEqual([]);
  expect(reason().getAttribute('aria-invalid')).toBe('true');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: t.action })
  );
});

test('the export preview uses the total filtered results instead of the page size', async () => {
  const page = fixture(({ path }, next) =>
    path.startsWith('/items')
      ? {
          data: [],
          pagination: { page: 1, limit: 20, total: 1234, pages: 62 },
        }
      : next()
  );
  render(page.view({ list: true }));
  await flush();
  open();
  expect(screen.getByRole('dialog').textContent).toContain(
    '현재 검색 결과 1,234건을 CSV 파일로 내보냅니다.'
  );
  expect(page.requests.every(({ method }) => method === 'GET')).toBe(true);
});

test.each(['super', 'admin'] as const)(
  '%s creates a filtered snapshot and downloads through an attached, removed and revoked anchor',
  async (role) => {
    const page = fixture();
    render(
      page.view({
        account: { ...user, role },
        filters: {
          ...DEFAULT_ITEM_FILTERS,
          q: '예시',
          status: 'active',
          page: '3',
          limit: '100',
          sort: 'name:asc',
        },
      })
    );
    open();
    typeReason('  업무 확인  ');
    fireEvent.click(screen.getByRole('button', { name: t.create }));
    await flush();
    expect(page.requests).toEqual([
      {
        method: 'POST',
        path: '/exports',
        body: {
          resource: 'items',
          filters: { q: '예시', status: 'active', sort: 'name:asc' },
          reason: '업무 확인',
        },
      },
    ]);
    expect(screen.getByText(t.preparing)).toBeTruthy();
    expect(reason().disabled).toBe(true);
    screen
      .getAllByRole('button', { name: l.close })
      .forEach((button) =>
        expect((button as HTMLButtonElement).disabled).toBe(false)
      );
    await tick(EXPORT_DELAY_MS - 1);
    expect(page.api.get).not.toHaveBeenCalled();
    await tick(1);
    expect(page.api.get).toHaveBeenCalledWith('/exports/7');
    expect(page.api.download).toHaveBeenCalledWith('/exports/7/file');
    expect(createUrl).toHaveBeenCalledWith(page.blob);
    expect(clicked).toEqual([
      { connected: true, href: 'blob:export-1', name: successJob.fileName },
    ]);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revokeUrl).not.toHaveBeenCalled();
    await tick(EXPORT_URL_REVOKE_DELAY_MS - 1);
    expect(revokeUrl).not.toHaveBeenCalled();
    await tick(1);
    expect(revokeUrl).toHaveBeenCalledTimes(1);
    expect(revokeUrl).toHaveBeenCalledWith('blob:export-1');
    expect(screen.getByText(t.complete)).toBeTruthy();
  }
);

test('polling waits for each response before scheduling another request', async () => {
  const waiting = deferred();
  let polls = 0;
  const page = fixture(({ method, path }) =>
    method === 'GET' && path.startsWith('/exports/') && ++polls === 1
      ? waiting.promise
      : undefined
  );
  render(page.view());
  await start();
  await tick();
  await tick(EXPORT_DELAY_MS * 4);
  expect(page.api.get).toHaveBeenCalledTimes(1);
  await act(async () => waiting.resolve({ data: pendingJob }));
  await tick(EXPORT_DELAY_MS - 1);
  expect(page.api.get).toHaveBeenCalledTimes(1);
  await tick(1);
  expect(page.api.get).toHaveBeenCalledTimes(2);
  expect(click).toHaveBeenCalledTimes(1);
});

test('a create 507 preserves the reason and allows a new job without false success', async () => {
  let full = true;
  const page = fixture(({ method }) =>
    method === 'POST' && full
      ? Promise.reject(new ApiError(507, 'DEMO_STORAGE_FULL', 'full'))
      : undefined
  );
  render(page.view());
  await start();
  expect(screen.getByRole('alert').textContent).toBe(
    messages.DEMO_STORAGE_FULL
  );
  expect(reason().value).toBe('업무 확인');
  expect(reason().disabled).toBe(false);
  expect(document.activeElement).toBe(screen.getByRole('alert'));
  expect(screen.queryByText(t.complete)).toBeNull();
  full = false;
  fireEvent.click(screen.getByRole('button', { name: t.retry }));
  await flush();
  await tick();
  expect(page.api.post).toHaveBeenCalledTimes(2);
  expect(page.requests[1].body).toEqual(page.requests[0].body);
  expect(click).toHaveBeenCalledTimes(1);
});

test('a status 507 retries the same job and preserves its reason', async () => {
  let full = true;
  const page = fixture(({ method, path }) =>
    method === 'GET' && path.startsWith('/exports/') && full
      ? Promise.reject(new ApiError(507, 'DEMO_STORAGE_FULL', 'full'))
      : undefined
  );
  render(page.view());
  await start();
  await tick();
  expect(screen.getByRole('alert').textContent).toBe(
    messages.DEMO_STORAGE_FULL
  );
  expect(reason().value).toBe('업무 확인');
  await tick(EXPORT_DELAY_MS * 3);
  expect(page.api.get).toHaveBeenCalledTimes(1);
  full = false;
  fireEvent.click(screen.getByRole('button', { name: t.retryStatus }));
  await flush();
  expect(page.api.post).toHaveBeenCalledTimes(1);
  expect(page.api.get).toHaveBeenNthCalledWith(2, '/exports/7');
  expect(click).toHaveBeenCalledTimes(1);
});

test('a file 507 retries only the successful job download', async () => {
  let full = true;
  const page = fixture(({ method }) =>
    method === 'DOWNLOAD' && full
      ? Promise.reject(new ApiError(507, 'DEMO_STORAGE_FULL', 'full'))
      : undefined
  );
  render(page.view());
  await start();
  await tick();
  expect(screen.getByRole('alert').textContent).toBe(
    messages.DEMO_STORAGE_FULL
  );
  expect(createUrl).not.toHaveBeenCalled();
  full = false;
  fireEvent.click(screen.getByRole('button', { name: t.retryDownload }));
  await flush();
  expect(page.api.post).toHaveBeenCalledTimes(1);
  expect(page.api.get).toHaveBeenCalledTimes(1);
  expect(page.api.download).toHaveBeenNthCalledWith(2, '/exports/7/file');
  expect(click).toHaveBeenCalledTimes(1);
});

test('a failed job retains the reason and retry creates a fresh job', async () => {
  let failed = true;
  const page = fixture(({ method, path }) =>
    method === 'GET' && path.startsWith('/exports/') && failed
      ? { data: { ...pendingJob, status: 'FAILURE' } }
      : undefined
  );
  render(page.view());
  await start();
  await tick();
  expect(screen.getByRole('alert').textContent).toBe(t.failed);
  expect(reason().value).toBe('업무 확인');
  expect(reason().disabled).toBe(false);
  failed = false;
  fireEvent.click(screen.getByRole('button', { name: t.retry }));
  await flush();
  await tick();
  expect(page.api.post).toHaveBeenCalledTimes(2);
  expect(page.api.download).toHaveBeenCalledWith('/exports/8/file');
});

test('server reason errors focus the field after enabling it and clear while editing', async () => {
  const page = fixture(({ method }) =>
    method === 'POST'
      ? Promise.reject(
          new ApiError(422, 'VALIDATION_FAILED', 'invalid', {
            reason: '사유 확인',
          })
        )
      : undefined
  );
  render(page.view());
  await start();
  expect(screen.getByRole('alert').textContent).toBe('사유 확인');
  expect(document.activeElement).toBe(reason());
  expect(reason().disabled).toBe(false);
  typeReason('다른 사유');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('closing during creation releases the operation and suppresses late polling', async () => {
  const waiting = deferred();
  const page = fixture(({ method }) =>
    method === 'POST' ? waiting.promise : undefined
  );
  render(page.view());
  await start();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(async () => waiting.resolve({ data: pendingJob }));
  await tick(EXPORT_DELAY_MS * 3);
  expect(page.api.get).not.toHaveBeenCalled();
  expect(createUrl).not.toHaveBeenCalled();
});

test('repeated submissions during creation produce one job', async () => {
  const waiting = deferred();
  const page = fixture(({ method }) =>
    method === 'POST' ? waiting.promise : undefined
  );
  render(page.view());
  await start();
  fireEvent.submit(reason().closest('form')!);
  fireEvent.submit(reason().closest('form')!);
  expect(page.api.post).toHaveBeenCalledTimes(1);
  await act(async () => waiting.resolve({ data: pendingJob }));
  await tick();
  expect(click).toHaveBeenCalledTimes(1);
});

test('an updated user snapshot in the same session keeps its export running', async () => {
  const page = fixture();
  const rendered = render(page.view());
  await start();
  rendered.rerender(
    page.view({ account: { ...user, lastLoginAt: '2026-11-16T02:00:00.000Z' } })
  );
  await tick();
  expect(screen.getByText(t.complete)).toBeTruthy();
  expect(page.api.captureSession).toHaveBeenCalledTimes(1);
  expect(click).toHaveBeenCalledTimes(1);
});

test.each(['close', 'session'] as const)(
  'a late successful poll cannot start a download after %s',
  async (change) => {
    const waiting = deferred();
    const page = fixture(({ method, path }) =>
      method === 'GET' && path.startsWith('/exports/')
        ? waiting.promise
        : undefined
    );
    render(page.view());
    await start();
    await tick();
    if (change === 'close') fireEvent.keyDown(document, { key: 'Escape' });
    else page.invalidateSession();
    await act(async () => waiting.resolve({ data: successJob }));
    expect(page.api.download).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  }
);

test.each([
  'close',
  'search',
  'account',
  'api',
  'reset',
  'screen',
  'unmount',
  'filters',
] as const)('a pending job stops after %s changes', async (change) => {
  const page = fixture();
  const other = fixture();
  const rendered = render(page.view());
  await start();
  if (change === 'close') fireEvent.keyDown(document, { key: 'Escape' });
  else if (change === 'search')
    await act(() => page.router.navigate('/items?q=변경'));
  else if (change === 'screen') await act(() => page.router.navigate('/away'));
  else if (change === 'unmount') rendered.unmount();
  else
    rendered.rerender(
      page.view(
        change === 'account'
          ? { account: { ...user, id: 2 } }
          : change === 'api'
          ? { client: other.api }
          : change === 'reset'
          ? { paused: true }
          : { filters: { ...DEFAULT_ITEM_FILTERS, status: 'active' } }
      )
    );
  await tick(EXPORT_DELAY_MS * 3);
  expect(page.api.get).not.toHaveBeenCalled();
  expect(page.api.download).not.toHaveBeenCalled();
  expect(other.requests).toEqual([]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('a session change between polls closes the dialog before the next request', async () => {
  const page = fixture();
  render(page.view());
  await start();
  page.invalidateSession();
  await tick();
  expect(page.api.get).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test.each(['close', 'session', 'search', 'reset', 'unmount'] as const)(
  'a late Blob cannot download after %s',
  async (change) => {
    const waiting = deferred();
    const page = fixture(({ method }) =>
      method === 'DOWNLOAD' ? waiting.promise : undefined
    );
    const rendered = render(page.view());
    await start();
    await tick();
    expect(page.api.download).toHaveBeenCalledTimes(1);
    if (change === 'close') fireEvent.keyDown(document, { key: 'Escape' });
    else if (change === 'session') page.invalidateSession();
    else if (change === 'search')
      await act(() => page.router.navigate('/items?q=변경'));
    else if (change === 'reset') rendered.rerender(page.view({ paused: true }));
    else rendered.unmount();
    await act(async () => waiting.resolve(page.blob));
    expect(createUrl).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  }
);

test('an anchor failure still removes and revokes its temporary URL', async () => {
  click.mockImplementation(() => {
    throw new Error('download unavailable');
  });
  const page = fixture();
  render(page.view());
  await start();
  await tick();
  expect(screen.getByRole('alert').textContent).toBe(messages.fallback);
  expect(document.querySelector('a[download]')).toBeNull();
  expect(revokeUrl).toHaveBeenCalledWith('blob:export-1');
});

test('a completed download keeps its URL through close and unmount, then releases it once', async () => {
  const page = fixture();
  const rendered = render(page.view());
  await start();
  await tick();
  expect(click).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document, { key: 'Escape' });
  rendered.unmount();
  expect(revokeUrl).not.toHaveBeenCalled();
  await tick(EXPORT_URL_REVOKE_DELAY_MS);
  expect(revokeUrl).toHaveBeenCalledTimes(1);
  expect(revokeUrl).toHaveBeenCalledWith('blob:export-1');
});

test('list loading and invalid URL disable export, while a list refresh keeps an existing job alive', async () => {
  const waiting = deferred();
  let initial = true;
  const page = fixture(({ method, path }) =>
    method === 'GET' && path.startsWith('/items') && initial
      ? waiting.promise
      : undefined
  );
  render(page.view({ list: true }));
  expect(
    (screen.getByRole('button', { name: t.action }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  initial = false;
  await act(async () =>
    waiting.resolve({
      data: [],
      pagination: { page: 1, limit: 20, total: 0, pages: 0 },
    })
  );
  expect(
    (screen.getByRole('button', { name: t.action }) as HTMLButtonElement)
      .disabled
  ).toBe(false);
  await start();
  fireEvent.click(screen.getByRole('button', { name: l.refresh }));
  await flush();
  expect(screen.getByRole('dialog')).toBeTruthy();
  await tick();
  expect(click).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document, { key: 'Escape' });
  await act(() => page.router.navigate('/items?amountMin=bad'));
  await flush();
  expect(
    (screen.getByRole('button', { name: t.action }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
});

test.each(['GET', 'DOWNLOAD'] as const)(
  'a missing %s job keeps the reason and offers a fresh job instead of retrying the removed ID',
  async (stage) => {
    let missing = true;
    const page = fixture(({ method }) =>
      method === stage && missing
        ? Promise.reject(new ApiError(404, 'NOT_FOUND', 'removed'))
        : undefined
    );
    render(page.view());
    await start();
    await tick();
    expect(screen.getByRole('alert').textContent).toBe(t.expired);
    expect(reason().value).toBe('업무 확인');
    expect(reason().disabled).toBe(false);
    expect(screen.queryByRole('button', { name: t.retryStatus })).toBeNull();
    expect(screen.queryByRole('button', { name: t.retryDownload })).toBeNull();
    missing = false;
    fireEvent.click(screen.getByRole('button', { name: t.retry }));
    await flush();
    await tick();
    expect(page.api.post).toHaveBeenCalledTimes(2);
    expect(page.api.download).toHaveBeenLastCalledWith('/exports/8/file');
    expect(click).toHaveBeenCalledTimes(1);
  }
);
