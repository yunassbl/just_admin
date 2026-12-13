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
import { PublicApiClient } from '../../api/client';
import type { Admin, Role, SessionUser } from '../../api/contracts';
import { createSessionStore } from '../../auth/session';
import { labels as l } from '../../config/labels';
import { messages } from '../../config/messages';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { AdminCreatePage } from './AdminCreatePage';
import { AdminDetailPage } from './AdminDetailPage';
import { TempPasswordModal } from './TempPasswordModal';
import { adminListReturn } from './adminForm';
import { adminLabels as t } from './adminLabels';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '최고관리자',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
const target: Admin = {
  id: 2,
  email: 'admin@example.com',
  name: '수정할 관리자',
  role: 'admin',
  status: 'active',
  createdAt: '2026-11-01T00:00:00Z',
  lastLoginAt: null,
  passwordChangedAt: '2026-11-02T00:00:00Z',
};
const secret = 'Temp1234!';
function response(body: unknown, status = 200): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as Response;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
interface Request {
  method: string;
  path: string;
  body: Record<string, unknown>;
}
function Location() {
  const location = useLocation();
  return (
    <output data-testid="location">
      {location.pathname}
      {location.search}
    </output>
  );
}
function fixture(
  override?: (
    request: Request,
    next: () => Response
  ) => Promise<Response> | undefined
) {
  const saved = new Map<string, string>();
  const session = createSessionStore({
    storage: {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => {
        saved.set(key, value);
      },
      removeItem: (key) => {
        saved.delete(key);
      },
    },
  });
  session.set({
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresIn: 900,
    user,
  });
  const admins = new Map<number, Admin>([
    [
      1,
      { ...target, id: 1, name: user.name, email: user.email, role: 'super' },
    ],
    [2, { ...target }],
    [3, { ...target, id: 3, name: '다른 관리자', email: 'other@example.com' }],
  ]);
  const requests: Request[] = [];
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request: Request = {
        method: init?.method ?? 'GET',
        path: String(input).replace('/demo-api', ''),
        body: JSON.parse(String(init?.body ?? '{}')),
      };
      requests.push(request);
      const next = () => {
        if (request.method === 'GET' && request.path === '/me')
          return response({
            data: { ...user, name: admins.get(1)?.name ?? user.name },
          });
        const id = Number(request.path.split('/')[2]);
        if (request.method === 'GET' && admins.has(id))
          return response({ data: { ...admins.get(id) } });
        if (request.method === 'GET')
          return response(
            { error: { code: 'NOT_FOUND', message: 'missing' } },
            404
          );
        if (request.method === 'POST' && request.path === '/admins') {
          const admin: Admin = {
            ...target,
            ...request.body,
            id: 4,
            email: String(request.body.email),
            name: String(request.body.name),
            role: request.body.role as Role,
          };
          admins.set(4, admin);
          return response({ data: { admin, tempPassword: secret } }, 201);
        }
        if (request.method === 'PATCH' && admins.has(id)) {
          const nextAdmin = { ...admins.get(id)!, ...request.body };
          admins.set(id, nextAdmin);
          return response({ data: nextAdmin });
        }
        if (
          request.method === 'POST' &&
          request.path.endsWith('/reset-password')
        )
          return response({ data: { tempPassword: secret } });
        if (request.path === '/auth/logout') return response(undefined, 204);
        throw new Error(`Unexpected ${request.method} ${request.path}`);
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
    path = '/admins/2',
    paused = false,
    account = user,
  } = {}) => (
    <TestRouter initialEntries={[path]} toasts>
      <ReadPauseContext.Provider value={paused}>
        <Location />
        <Link to="/away">다른 화면으로</Link>
        <Link to="/admins/3">다른 관리자로</Link>
        <Routes>
          <Route
            path="/admins/new"
            element={<AdminCreatePage api={api} user={account} />}
          />
          <Route
            path="/admins/:id/edit"
            element={<AdminDetailPage api={api} user={account} edit />}
          />
          <Route
            path="/admins/:id"
            element={<AdminDetailPage api={api} user={account} />}
          />
          <Route path="/admins" element={<h1>관리자 목록</h1>} />
          <Route path="/login" element={<h1>로그인 화면</h1>} />
          <Route path="/away/*" element={<h1>다른 화면</h1>} />
        </Routes>
      </ReadPauseContext.Provider>
    </TestRouter>
  );
  return {
    view,
    session,
    saved,
    fetcher,
    requests,
    admins,
    mutations: (method: string) => requests.filter((r) => r.method === method),
  };
}
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), {
    target: { value },
  });
}
function submit() {
  fireEvent.submit(
    screen.getByRole('button', { name: l.save }).closest('form')!
  );
}
function fill() {
  change(l.email, '  NEW@example.com ');
  change(l.name, ' 새 관리자 ');
  change(l.role, 'admin');
}
async function confirmCreate() {
  submit();
  const modal = screen.getByRole('dialog', { name: t.createConfirm });
  fireEvent.click(within(modal).getByRole('button', { name: t.create }));
  return screen.findByRole('dialog', { name: t.secretTitle });
}
function unload() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
let consoleError: MockInstance;
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error');
});
afterEach(() => {
  try {
    expect(consoleError).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

test('creation validates before confirmation and sends normalized values only after approval', async () => {
  const page = fixture();
  render(page.view({ path: '/admins/new?from=%2Fadmins%3Frole%3Dadmin' }));
  expect(unload()).toBe(false);
  submit();
  expect(page.mutations('POST')).toHaveLength(0);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText(/^이메일/));
  fill();
  expect(unload()).toBe(true);
  submit();
  const dialog = screen.getByRole('dialog', { name: t.createConfirm });
  expect(within(dialog).getByText('new@example.com')).toBeTruthy();
  expect(page.mutations('POST')).toHaveLength(0);
  fireEvent.click(within(dialog).getByRole('button', { name: l.cancel }));
  expect(screen.queryByRole('dialog')).toBeNull();
  const secretDialog = await confirmCreate();
  expect(page.mutations('POST')).toHaveLength(1);
  expect(page.mutations('POST')[0].body).toEqual({
    email: 'new@example.com',
    name: '새 관리자',
    role: 'admin',
  });
  expect(
    (within(secretDialog).getByLabelText(t.secret) as HTMLInputElement).value
  ).toBe(secret);
  expect(unload()).toBe(false);
  expect(screen.getByTestId('location').textContent).toContain('/admins/new');
  fireEvent.click(
    within(secretDialog).getByRole('button', { name: t.acknowledge })
  );
  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toBe(
      '/admins/4?from=%2Fadmins%3Frole%3Dadmin'
    )
  );
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: '새 관리자' })
    )
  );
  expect(screen.queryByLabelText(t.secret, { selector: 'input' })).toBeNull();
  expect([...page.saved.values()].join('')).not.toContain(secret);
  expect(screen.getByRole('link', { name: l.list }).getAttribute('href')).toBe(
    '/admins?role=admin'
  );
});

test('temporary credential is copied only on request and forgotten when its modal closes', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  const close = vi.fn();
  const view = render(<TempPasswordModal password={secret} onClose={close} />);
  expect(writeText).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: t.copy }));
  await screen.findByText(t.copied);
  expect(writeText).toHaveBeenCalledWith(secret);
  fireEvent.click(screen.getByRole('button', { name: t.acknowledge }));
  expect(close).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(screen.queryByLabelText(t.secret, { selector: 'input' })).toBeNull();
});

test('clipboard rejection provides an actionable message rather than success', async () => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
  });
  render(<TempPasswordModal password={secret} onClose={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: t.copy }));
  await screen.findByText(t.copyFailed);
  expect(screen.queryByText(t.copied)).toBeNull();
});

test('a pending clipboard operation may finish after the credential modal unmounts', async () => {
  const gate = deferred<void>();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: () => gate.promise },
  });
  const view = render(
    <TempPasswordModal password={secret} onClose={() => undefined} />
  );
  fireEvent.click(screen.getByRole('button', { name: t.copy }));
  view.unmount();
  await act(async () => {
    gate.resolve();
    await gate.promise;
  });
  expect(screen.queryByText(t.copied)).toBeNull();
});

test.each([422, 507, 409])(
  'creation error %i retains the draft and never reveals a credential',
  async (status) => {
    const page = fixture((r) =>
      r.method === 'POST'
        ? Promise.resolve(
            response(
              {
                error: {
                  code:
                    status === 507
                      ? 'DEMO_STORAGE_FULL'
                      : status === 409
                      ? 'EMAIL_TAKEN'
                      : 'VALIDATION_FAILED',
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
    render(page.view({ path: '/admins/new' }));
    fill();
    submit();
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: t.create })
    );
    if (status === 507) {
      await within(
        document.querySelector('[data-toast-announcer="error"]')!
      ).findByText(messages.DEMO_STORAGE_FULL);
    } else {
      expect(
        (
          await screen.findByText(
            status === 409 ? t.emailTaken : '서버 이름 확인'
          )
        ).className
      ).toContain('ja-field-error');
    }
    expect((screen.getByLabelText(/^이름/) as HTMLInputElement).value).toBe(
      ' 새 관리자 '
    );
    expect(screen.queryByLabelText(t.secret, { selector: 'input' })).toBeNull();
    expect(unload()).toBe(true);
  }
);

test('create departure can be rejected and reset invalidates a pending successful credential', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const gate = deferred<Response>();
  const page = fixture((r) => (r.method === 'POST' ? gate.promise : undefined));
  const view = render(page.view({ path: '/admins/new' }));
  fill();
  fireEvent.click(screen.getByRole('link', { name: '다른 화면으로' }));
  expect(confirm).toHaveBeenCalledWith(l.catalog.unsaved);
  expect(screen.getByTestId('location').textContent).toBe('/admins/new');
  submit();
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: t.create })
  );
  expect(page.mutations('POST')).toHaveLength(1);
  view.rerender(page.view({ path: '/admins/new', paused: true }));
  expect(unload()).toBe(false);
  view.rerender(page.view({ path: '/admins/new' }));
  await act(async () => {
    gate.resolve(
      response(
        { data: { admin: { ...target, id: 4 }, tempPassword: secret } },
        201
      )
    );
    await gate.promise;
  });
  expect(screen.queryByLabelText(t.secret, { selector: 'input' })).toBeNull();
  expect(screen.getByTestId('location').textContent).toBe('/admins/new');
});

test('changing the account discards a credential that was already shown', async () => {
  const page = fixture();
  const view = render(page.view({ path: '/admins/new' }));
  fill();
  await confirmCreate();
  expect(screen.getByLabelText(t.secret, { selector: 'input' })).toBeTruthy();
  view.rerender(
    page.view({ path: '/admins/new', account: { ...user, id: 8 } })
  );
  expect(screen.queryByLabelText(t.secret, { selector: 'input' })).toBeNull();
  expect((screen.getByLabelText(/^이름/) as HTMLInputElement).value).toBe('');
});

test.each([
  { id: 2, path: '/admins/2', allowed: true },
  { id: 2, path: '/admins/3', allowed: false },
  { id: 2, path: '/admins/2/edit', allowed: false },
])('admin detail authorization for $path', async ({ id, path, allowed }) => {
  const page = fixture();
  render(page.view({ path, account: { ...user, id, role: 'admin' } }));
  if (allowed) {
    await screen.findByText(target.email);
    expect(screen.queryByRole('link', { name: t.edit })).toBeNull();
    expect(screen.queryByRole('button', { name: t.reset })).toBeNull();
  } else {
    expect(screen.getByRole('heading', { name: '403' })).toBeTruthy();
    expect(page.requests).toHaveLength(0);
  }
});

test('manager detail is forbidden before requesting even its own record', () => {
  const page = fixture();
  render(page.view({ account: { ...user, id: 2, role: 'manager' } }));
  expect(screen.getByRole('heading', { name: '403' })).toBeTruthy();
  expect(page.requests).toHaveLength(0);
});

test.each(['/admins/99', '/admins/99/edit'])(
  'a missing administrator gives a way back to the list without offering a retry: %s',
  async (path) => {
    const page = fixture();
    render(page.view({ path: `${path}?from=%2Fadmins%3Fstatus%3Dactive` }));
    expect(
      (await screen.findByText(messages.NOT_FOUND)).closest('[role="alert"]')
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: l.retry })).toBeNull();
    expect(
      screen.getByRole('link', { name: l.list }).getAttribute('href')
    ).toBe('/admins?status=active');
    expect(page.requests.map((request) => request.path)).toEqual([
      '/admins/99',
    ]);
  }
);

test('a temporary administrator read failure can be retried successfully', async () => {
  let firstRead = true;
  const page = fixture((request) => {
    if (request.method !== 'GET' || request.path !== '/admins/2' || !firstRead)
      return;
    firstRead = false;
    return Promise.resolve(response({}, 503));
  });
  render(page.view());
  fireEvent.click(await screen.findByRole('button', { name: l.retry }));
  await screen.findByRole('heading', { name: target.name });
  expect(
    screen
      .getAllByRole('alert')
      .map((node) => node.textContent)
      .filter(Boolean)
  ).toEqual([]);
  expect(page.requests.map((request) => request.path)).toEqual([
    '/admins/2',
    '/admins/2',
  ]);
});

test('super edits a target, preserves immutable email, and returns to detail without its dirty prompt', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = fixture();
  render(
    page.view({ path: '/admins/2/edit?from=%2Fadmins%3Fstatus%3Dactive' })
  );
  await screen.findByLabelText(/^이름/);
  expect(screen.queryByLabelText(/^이메일/)).toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText(/^이름/));
  expect(
    (screen.getByRole('button', { name: l.save }) as HTMLButtonElement).disabled
  ).toBe(true);
  change(l.name, ' 변경 이름 ');
  change(l.role, 'manager');
  change(l.state, 'inactive');
  expect(unload()).toBe(true);
  submit();
  await screen.findByRole('heading', { name: '변경 이름' });
  await within(
    document.querySelector('[data-toast-announcer="success"]')!
  ).findByText(t.saved);
  expect(page.mutations('PATCH')[0].body).toEqual({
    name: '변경 이름',
    role: 'manager',
    status: 'inactive',
  });
  expect(confirm).not.toHaveBeenCalled();
  expect(unload()).toBe(false);
  expect(screen.getByTestId('location').textContent).toBe(
    '/admins/2?from=%2Fadmins%3Fstatus%3Dactive'
  );
});

test('self editing locks role/status and submits name only', async () => {
  const page = fixture();
  render(page.view({ path: '/admins/1/edit' }));
  await screen.findByLabelText(/^이름/);
  expect((screen.getByLabelText(/^역할/) as HTMLSelectElement).disabled).toBe(
    true
  );
  expect((screen.getByLabelText(/^상태/) as HTMLSelectElement).disabled).toBe(
    true
  );
  change(l.name, '본인 이름');
  submit();
  await screen.findByRole('heading', { name: '본인 이름' });
  expect(page.mutations('PATCH')[0].body).toEqual({ name: '본인 이름' });
  expect(page.requests.some((r) => r.path === '/me')).toBe(true);
});

test('rejecting edit cancellation preserves draft and warning, accepting releases it', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = fixture();
  render(page.view({ path: '/admins/2/edit' }));
  await screen.findByLabelText(/^이름/);
  change(l.name, '유지할 이름');
  fireEvent.click(screen.getByRole('link', { name: l.cancel }));
  expect(confirm).toHaveBeenCalledWith(l.catalog.unsaved);
  expect((screen.getByLabelText(/^이름/) as HTMLInputElement).value).toBe(
    '유지할 이름'
  );
  expect(unload()).toBe(true);
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('link', { name: l.cancel }));
  await screen.findByRole('heading', { name: target.name });
  expect(unload()).toBe(false);
});

test.each([422, 507, 409])(
  'failed edit %i preserves all entered values',
  async (status) => {
    const page = fixture((r) =>
      r.method === 'PATCH'
        ? Promise.resolve(
            response(
              {
                error: {
                  code:
                    status === 507
                      ? 'DEMO_STORAGE_FULL'
                      : status === 409
                      ? 'LAST_SUPER_ADMIN'
                      : 'VALIDATION_FAILED',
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
    render(page.view({ path: '/admins/2/edit' }));
    await screen.findByLabelText(/^이름/);
    change(l.name, '남길 수정');
    submit();
    if (status === 422) {
      expect((await screen.findByText('서버 이름 확인')).className).toContain(
        'ja-field-error'
      );
    } else {
      await within(
        document.querySelector('[data-toast-announcer="error"]')!
      ).findByText(
        status === 507 ? messages.DEMO_STORAGE_FULL : messages.LAST_SUPER_ADMIN
      );
    }
    expect((screen.getByLabelText(/^이름/) as HTMLInputElement).value).toBe(
      '남길 수정'
    );
    expect(unload()).toBe(true);
  }
);

test('password reset confirms before request, shows secret once, and rereads another account only after close', async () => {
  const page = fixture();
  render(page.view());
  await screen.findByText(target.email);
  fireEvent.click(screen.getByRole('button', { name: t.reset }));
  const confirm = screen.getByRole('dialog', { name: t.resetConfirm });
  expect(page.mutations('POST')).toHaveLength(0);
  fireEvent.click(within(confirm).getByRole('button', { name: l.cancel }));
  expect(page.mutations('POST')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: t.reset }));
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: t.resetAction,
    })
  );
  await screen.findByRole('dialog', { name: t.secretTitle });
  expect(
    page.requests.filter((r) => r.method === 'GET' && r.path === '/admins/2')
  ).toHaveLength(1);
  expect(page.session.getSnapshot()).not.toBeNull();
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: t.acknowledge,
    })
  );
  await waitFor(() =>
    expect(
      page.requests.filter((r) => r.method === 'GET' && r.path === '/admins/2')
    ).toHaveLength(2)
  );
  expect(screen.queryByLabelText(t.secret, { selector: 'input' })).toBeNull();
});

test('self reset displays its password before logout and never retries a protected read first', async () => {
  const page = fixture();
  render(page.view({ path: '/admins/1' }));
  await screen.findByRole('heading', { name: user.name });
  fireEvent.click(screen.getByRole('button', { name: t.reset }));
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: t.resetAction,
    })
  );
  await screen.findByLabelText(t.secret, { selector: 'input' });
  expect(page.session.getSnapshot()).not.toBeNull();
  expect(
    page.requests.filter((r) => r.path === '/admins/1' && r.method === 'GET')
  ).toHaveLength(1);
  expect(page.requests.some((r) => r.path === '/auth/logout')).toBe(false);
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: t.acknowledge,
    })
  );
  await screen.findByRole('heading', { name: '로그인 화면' });
  expect(page.session.getSnapshot()).toBeNull();
  expect(page.requests.some((r) => r.path === '/auth/logout')).toBe(true);
  expect(screen.queryByLabelText(t.secret, { selector: 'input' })).toBeNull();
});

test('reset during a pending credential request ignores its late success', async () => {
  const gate = deferred<Response>();
  const page = fixture((r) =>
    r.path.endsWith('/reset-password') ? gate.promise : undefined
  );
  const view = render(page.view());
  await screen.findByText(target.email);
  fireEvent.click(screen.getByRole('button', { name: t.reset }));
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: t.resetAction,
    })
  );
  view.rerender(page.view({ paused: true }));
  view.rerender(page.view());
  await screen.findByText(target.email);
  await act(async () => {
    gate.resolve(response({ data: { tempPassword: secret } }));
    await gate.promise;
  });
  expect(screen.queryByLabelText(t.secret, { selector: 'input' })).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('moving to another admin id discards a pending edit result', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const gate = deferred<Response>();
  const page = fixture((r) =>
    r.method === 'PATCH' ? gate.promise : undefined
  );
  render(page.view({ path: '/admins/2/edit' }));
  await screen.findByLabelText(/^이름/);
  change(l.name, '遅延結果');
  submit();
  fireEvent.click(screen.getByRole('link', { name: '다른 관리자로' }));
  await screen.findByRole('heading', { name: '다른 관리자' });
  await act(async () => {
    gate.resolve(response({ data: { ...target, name: '遅延結果' } }));
    await gate.promise;
  });
  expect(screen.queryByText(t.saved)).toBeNull();
  expect(screen.getByTestId('location').textContent).toBe('/admins/3');
  expect(unload()).toBe(false);
});

test.each([
  '//example.com',
  '/admins/1',
  '/admins-evil',
  '/admins?x=1#bad',
  '/admins?x=1\\bad',
  'https://example.com',
  '/admins\n',
])('rejects unsafe list return %s', (value) => {
  expect(adminListReturn(value)).toBe('/admins');
});
test('preserves exact admin list and query', () => {
  expect(adminListReturn('/admins?role=admin&page=2')).toBe(
    '/admins?role=admin&page=2'
  );
});

test('native Escape dismisses the creation secret before replacing the route', async () => {
  const page = fixture();
  render(page.view({ path: '/admins/new' }));
  fill();
  await confirmCreate();
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toBe(
      '/admins/4?from=%2Fadmins'
    )
  );
  expect(screen.queryByLabelText(t.secret, { selector: 'input' })).toBeNull();
  expect(unload()).toBe(false);
});

test('invalid creation focuses email before name and distinguishes a missing name', async () => {
  const page = fixture();
  render(page.view({ path: '/admins/new' }));
  submit();
  expect(document.activeElement).toBe(screen.getByLabelText(/^이메일/));
  expect(screen.getByText('이름을 입력해 주세요.')).toBeTruthy();
  change(l.email, 'valid@example.com');
  submit();
  expect(document.activeElement).toBe(screen.getByLabelText(/^이름/));
});

test('duplicate email focuses the field after confirmation closes and busy inputs unlock', async () => {
  const page = fixture((request) =>
    request.method === 'POST'
      ? Promise.resolve(
          response(
            { error: { code: 'EMAIL_TAKEN', message: 'duplicate' } },
            409
          )
        )
      : undefined
  );
  render(page.view({ path: '/admins/new' }));
  change(l.email, 'admin@example.com');
  change(l.name, '새 관리자');
  submit();
  fireEvent.click(
    within(screen.getByRole('dialog', { name: t.createConfirm })).getByRole(
      'button',
      { name: t.create }
    )
  );
  await screen.findByText(t.emailTaken);
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByLabelText(/^이메일/))
  );
  expect((document.activeElement as HTMLInputElement).disabled).toBe(false);
});

test('a saved edit focuses its detail action after the fresh read rather than the removed form', async () => {
  const gate = deferred<Response>();
  let reads = 0;
  const page = fixture((request) =>
    request.method === 'GET' && request.path === '/admins/2' && ++reads === 2
      ? gate.promise
      : undefined
  );
  render(page.view({ path: '/admins/2/edit' }));
  await screen.findByLabelText(/^이름/);
  change(l.name, '저장한 관리자');
  submit();
  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toContain('/admins/2?')
  );
  await act(async () => {
    gate.resolve(response({ data: { ...target, name: '저장한 관리자' } }));
    await gate.promise;
  });
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: t.edit })
    )
  );
  screen.getByRole('link', { name: l.list }).focus();
  expect(document.activeElement).toBe(
    screen.getByRole('link', { name: l.list })
  );
});

test('reset secret close restores the reset button only after the replacement detail is read', async () => {
  const gate = deferred<Response>();
  let reads = 0;
  const page = fixture((request) =>
    request.method === 'GET' && request.path === '/admins/2' && ++reads === 2
      ? gate.promise
      : undefined
  );
  render(page.view());
  await screen.findByRole('heading', { name: target.name });
  fireEvent.click(screen.getByRole('button', { name: t.reset }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: t.resetConfirm })).getByRole(
      'button',
      { name: t.resetAction }
    )
  );
  await screen.findByRole('textbox', { name: t.secret });
  fireEvent.click(
    within(screen.getByRole('dialog', { name: t.secretTitle })).getByRole(
      'button',
      { name: t.acknowledge }
    )
  );
  await act(async () => {
    gate.resolve(response({ data: target }));
    await gate.promise;
  });
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: t.reset })
    )
  );
});
