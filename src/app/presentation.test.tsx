import { vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { TestRouter } from '../test/TestRouter';
import { PublicApiClient } from '../api/client';
import type {
  Admin,
  AuditLog,
  DashboardData,
  Item,
  ListResponse,
  Post,
  SessionUser,
} from '../api/contracts';
import { createSessionStore } from '../auth/session';
import { branding } from '../config/app';
import { labels as l } from '../config/labels';
import { Dashboard } from '../features/dashboard/DashboardPage';
import { Login } from '../features/login/LoginPage';
import { MePage } from '../features/me/MePage';
import { PasswordPage } from '../features/password/PasswordPage';
import { AdminLayout } from './AdminLayout';
import { AppRoutes } from './AppRoutes';
import { ThemeProvider } from '../shared/theme/ThemeProvider';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '관리자 예시',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};

function fixture(responses: Record<string, unknown> = {}) {
  const session = createSessionStore({
    storage: {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    },
  });
  session.set({
    accessToken: 'presentation-access',
    refreshToken: 'presentation-refresh',
    expiresIn: 900,
    user,
  });
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace('/demo-api', '');
      const status = init?.method === 'PUT' ? 204 : 200;
      return {
        ok: true,
        status,
        json: async () => responses[path] ?? { data: user },
      } as Response;
    }
  );
  const api = new PublicApiClient({
    baseUrl: '/demo-api',
    session,
    fetch: fetcher as typeof fetch,
  });
  return { api, fetcher };
}

test('dashboard shows all seven metrics in four KPI cards with currency and status units', async () => {
  const dashboard: DashboardData = {
    itemCounts: {
      total: 120,
      byStatus: { active: 71, pending: 23, paused: 17, closed: 9 },
    },
    amountTotal: 12345678,
    livePosts: 7,
    topUsage: [],
  };
  const { api } = fixture({ '/dashboard': { data: dashboard } });
  const { container } = render(
    <TestRouter>
      <Dashboard api={api} user={user} />
    </TestRouter>
  );
  await screen.findByText('12,345,678');
  const kpis = container.querySelector('.ja-kpis');
  if (!kpis) throw new Error('Dashboard KPI cards are missing.');

  expect(kpis.children).toHaveLength(4);
  [l.total, l.amount, l.livePosts, l.itemStates].forEach((label) => {
    expect(within(kpis as HTMLElement).getByText(label)).toBeTruthy();
  });
  expect(
    Array.from(
      kpis.querySelectorAll('strong, dd'),
      (value) => value.textContent
    )
  ).toEqual(['120건', '12,345,678원', '7건', '71건', '23건', '17건', '9건']);
  expect(
    Array.from(kpis.querySelectorAll('dt'), (label) => label.textContent)
  ).toEqual(['사용', '대기', '중지', '종료']);
});

function list<T>(data: T[], limit = 20): ListResponse<T> {
  return { data, pagination: { page: 1, limit, total: data.length, pages: 1 } };
}

const createdAt = '2026-01-01T00:00:00.000Z';
const postStart = '2000-01-01T00:00:00.000Z';
const futureStart = '2099-01-01T00:00:00.000Z';
const futureEnd = '2099-01-02T00:00:00.000Z';

const enumLists = [
  {
    path: '/items',
    title: l.items,
    response: list(
      (['active', 'pending', 'paused', 'closed'] as const).map<Item>(
        (status, index) => ({
          id: index + 1,
          code: `ITEM-${index + 1}`,
          name: `항목 ${index + 1}`,
          status,
          categoryId: 1,
          ownerName: '',
          ownerEmail: '',
          ownerPhone: '',
          startDate: null,
          amount: 100,
          usage: 0,
          limit: 1,
          memo: '',
          createdAt,
          updatedAt: createdAt,
        })
      )
    ),
    cells: [
      ['ITEM-1', '항목 1', '사용', '100원'],
      ['ITEM-2', '항목 2', '대기', '100원'],
      ['ITEM-3', '항목 3', '중지', '100원'],
      ['ITEM-4', '항목 4', '종료', '100원'],
    ],
  },
  {
    path: '/admins',
    title: l.admins,
    response: list(
      (
        [
          { role: 'super', status: 'active' },
          { role: 'admin', status: 'inactive' },
          { role: 'manager', status: 'deleted' },
        ] as const
      ).map<Admin>((row, index) => ({
        id: index + 1,
        name: `관리자 ${index + 1}`,
        email: `admin${index + 1}@example.com`,
        createdAt,
        lastLoginAt: null,
        passwordChangedAt: null,
        ...row,
      }))
    ),
    cells: [
      ['관리자 1', 'admin1@example.com', '최고관리자', '사용'],
      ['관리자 2', 'admin2@example.com', '관리자', '사용 안 함'],
      ['관리자 3', 'admin3@example.com', '취급자', '삭제'],
    ],
  },
  {
    path: '/posts',
    title: l.posts,
    response: list(
      (
        [
          { type: 'text', state: 'scheduled', startAt: futureStart },
          { type: 'image', state: 'live', startAt: postStart },
          { type: 'text', state: 'ended', startAt: postStart },
          { type: 'image', state: 'paused', startAt: postStart },
        ] as const
      ).map<Post>((row, index) => ({
        id: index + 1,
        title: `게시물 ${index + 1}`,
        body: '',
        imageUploadId: row.type === 'image' ? index + 1 : null,
        imageUrl: row.type === 'image' ? '/example-image.png' : null,
        linkUrl: null,
        endAt: row.state === 'ended' ? createdAt : futureEnd,
        isActive: row.state !== 'paused',
        createdBy: { id: user.id, name: user.name },
        createdAt,
        ...row,
      })),
      30
    ),
    cells: [
      ['게시물 1', '텍스트', '예정'],
      ['게시물 2', '이미지', '게시 중'],
      ['게시물 3', '텍스트', '종료'],
      ['게시물 4', '이미지', '중지'],
    ],
  },
];

test.each(enumLists)(
  '$path displays every supported enum value in Korean',
  async ({ path, title, response, cells }) => {
    const { api } = fixture({ [path]: response, '/categories': list([]) });
    render(
      <TestRouter initialEntries={[path]}>
        <AppRoutes api={api} user={user} />
      </TestRouter>
    );
    const table = await screen.findByRole('table', {
      name: `${title} ${l.itemList.list}`,
    });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(cells.length);
    cells.forEach((expected, index) => {
      const row = within(rows[index]);
      const text = [
        ...row.queryAllByRole('rowheader'),
        ...row.getAllByRole('cell'),
      ].map((cell) => cell.textContent);
      expect(text).toEqual(expect.arrayContaining(expected));
    });
  }
);

test('audit records preserve HTTP methods, request paths, and numeric status codes', async () => {
  const path = '/audit-logs?from=2026-01-01&to=2026-01-01';
  const { api } = fixture({
    [path]: list<AuditLog>([
      {
        id: 1,
        createdAt,
        actorId: user.id,
        actorEmail: user.email,
        actorName: user.name,
        method: 'PATCH',
        path: '/items/12',
        statusCode: 403,
        errorCode: 'FORBIDDEN',
        params: null,
        ip: '127.0.0.1',
      },
    ]),
  });
  render(
    <TestRouter initialEntries={[path]}>
      <AppRoutes api={api} user={user} />
    </TestRouter>
  );
  const table = await screen.findByRole('table', {
    name: `${l.auditLogs} ${l.itemList.list}`,
  });
  const row = within(within(table).getAllByRole('row')[1]);
  expect(row.getByRole('cell', { name: 'PATCH' })).toBeTruthy();
  expect(row.getByRole('cell', { name: '/items/12' })).toBeTruthy();
  const result = row.getByRole('cell', { name: '실패 · HTTP 403 FORBIDDEN' });
  expect(within(result).getByText('FORBIDDEN').tagName).toBe('CODE');
});

test.each([
  ['active', '사용'],
  ['inactive', '사용 안 함'],
  ['deleted', '삭제'],
] as const)('my profile translates admin status %s', (status, expected) => {
  const { api } = fixture();
  const { container } = render(
    <TestRouter>
      <MePage api={api} user={{ ...user, status }} />
    </TestRouter>
  );
  const details = container.querySelector('dl');
  if (!details) throw new Error('Profile details are missing.');
  const stateLabel = within(details).getByText(l.state);
  expect(stateLabel.nextElementSibling?.textContent).toBe(expected);
  expect(within(details).queryByText(status, { exact: true })).toBeNull();
});

test.each([
  '/items/12/extra',
  '/admins/12/extra',
  '/posts/settings/nested',
  '/dashboard/extra',
  '/me/settings',
])('unknown nested route %s has a matching 404 tab title and body', (path) => {
  const { api, fetcher } = fixture();
  render(
    <TestRouter initialEntries={[path]}>
      <ThemeProvider>
        <AdminLayout
          api={api}
          user={user}
          reset={async () => false}
          resetBusy={false}
        />
      </ThemeProvider>
    </TestRouter>
  );
  expect(document.title).toBe(`${l.notFoundTitle} · ${branding.name}`);
  expect(within(screen.getByRole('banner')).queryByText(l.notFound)).toBeNull();
  expect(screen.getByRole('heading', { name: '404' })).toBeTruthy();
  expect(within(screen.getByRole('main')).getByText(l.notFound)).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

test('my profile keeps its own tab and content titles out of the header', () => {
  const { api } = fixture();
  render(
    <TestRouter initialEntries={['/me']}>
      <ThemeProvider>
        <AdminLayout
          api={api}
          user={user}
          reset={async () => false}
          resetBusy={false}
        />
      </ThemeProvider>
    </TestRouter>
  );
  const header = screen.getByRole('banner');
  const content = within(screen.getByRole('main'));
  expect(document.title).toBe(`${l.me} · ${branding.name}`);
  expect(header.querySelector('strong')).toBeNull();
  expect(within(header).queryByRole('link', { name: l.me })).toBeNull();
  expect(within(header).queryByRole('button', { name: l.reset })).toBeNull();
  const menu = within(screen.getByRole('navigation'));
  expect(menu.getByText(l.account)).toBeTruthy();
  expect(
    menu.getByRole('link', { name: l.me }).getAttribute('aria-current')
  ).toBe('page');
  expect(content.getAllByRole('heading', { level: 1 })).toEqual([
    content.getByRole('heading', { name: l.me }),
  ]);
  expect(
    content.getByRole('heading', { name: l.accountInfo, level: 2 })
  ).toBeTruthy();
  expect(
    content.getByRole('heading', { name: l.passwordTitle, level: 2 })
  ).toBeTruthy();
  expect(content.queryByRole('button', { name: l.logout })).toBeNull();
  expect(within(header).getByRole('button', { name: l.logout })).toBeTruthy();
});

test('login shows Korean field errors and focuses the first invalid credential', () => {
  const { api, fetcher } = fixture();
  render(
    <TestRouter>
      <Login api={api} resetBusy={false} />
    </TestRouter>
  );
  const email = screen.getByLabelText(l.email);
  const password = screen.getByLabelText(l.password);
  const submit = screen.getByRole('button', { name: l.login });
  const form = submit.closest('form');
  expect(form?.noValidate).toBe(true);
  fireEvent.click(submit);
  expect(
    screen.getAllByRole('alert').map((alert) => alert.textContent)
  ).toEqual([
    l.credentialErrors.emailRequired,
    l.credentialErrors.passwordRequired,
  ]);
  expect(email.getAttribute('aria-invalid')).toBe('true');
  expect(password.getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(email);

  fireEvent.change(email, { target: { value: 'invalid-email' } });
  fireEvent.click(submit);
  expect(screen.getByText(l.credentialErrors.emailFormat)).toBeTruthy();
  expect(document.activeElement).toBe(email);

  fireEvent.change(email, { target: { value: 'user@example.com' } });
  fireEvent.click(submit);
  expect(screen.getByRole('alert').textContent).toBe(
    l.credentialErrors.passwordRequired
  );
  expect(document.activeElement).toBe(password);
  expect(fetcher).not.toHaveBeenCalled();
});

test.each([false, true])(
  'an empty password form puts errors on its required fields (forced: %s)',
  (forced) => {
    const { api, fetcher } = fixture();
    render(
      <TestRouter>
        <PasswordPage
          api={api}
          user={{ ...user, mustChangePassword: forced }}
        />
      </TestRouter>
    );
    const save = screen.getByRole('button', { name: l.save });
    const form = save.closest('form');
    expect(form?.noValidate).toBe(true);
    expect(
      within(form!)
        .getAllByRole('button')
        .filter((button) => button.getAttribute('aria-controls') === null)
        .map((button) => button.textContent)
    ).toEqual([l.logout, l.save]);

    fireEvent.click(save);
    const errors = l.credentialErrors;
    expect(
      screen.getAllByRole('alert').map((alert) => alert.textContent)
    ).toEqual([
      ...(forced ? [] : [errors.currentPasswordRequired]),
      errors.newPasswordRequired,
      errors.confirmationRequired,
    ]);
    const first = screen.getByLabelText(
      forced ? l.newPassword : l.currentPassword
    );
    const firstError = screen.getByText(
      forced ? errors.newPasswordRequired : errors.currentPasswordRequired
    );
    expect(first.getAttribute('aria-invalid')).toBe('true');
    expect(first.getAttribute('aria-describedby')).toBe(firstError.id);
    expect(document.activeElement).toBe(first);
    expect(fetcher).not.toHaveBeenCalled();
  }
);

test.each([false, true])(
  'password visibility toggles one field without submitting (forced: %s)',
  (forced) => {
    const { api, fetcher } = fixture();
    render(
      <TestRouter>
        <PasswordPage
          api={api}
          user={{ ...user, mustChangePassword: forced }}
        />
      </TestRouter>
    );
    const next = screen.getByLabelText(l.newPassword) as HTMLInputElement;
    const confirmation = screen.getByLabelText(
      l.confirmPassword
    ) as HTMLInputElement;
    const show = screen.getAllByRole('button', {
      name: l.passwordVisibility.show,
    });
    const toggle = show.find(
      (button) => button.getAttribute('aria-controls') === next.id
    );
    if (!(toggle instanceof HTMLButtonElement))
      throw new Error('Missing visibility button.');
    expect(toggle.type).toBe('button');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(next.placeholder).toBe(l.passwordPlaceholder.newPassword);
    expect(confirmation.placeholder).toBe(l.passwordPlaceholder.confirmation);
    expect(next.autocomplete).toBe('new-password');
    expect(next.type).toBe('password');
    fireEvent.change(next, { target: { value: 'MyExample123!' } });
    fireEvent.click(toggle);
    expect(
      screen.getByRole('button', { name: l.passwordVisibility.hide })
    ).toBe(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(next.type).toBe('text');
    expect(next.value).toBe('MyExample123!');
    expect(confirmation.type).toBe('password');
    fireEvent.click(toggle);
    expect(next.type).toBe('password');
    expect(next.value).toBe('MyExample123!');
    expect(fetcher).not.toHaveBeenCalled();
  }
);

function fillAndSubmitPassword(
  newPassword: string,
  confirmation = newPassword
) {
  fireEvent.change(screen.getByLabelText(l.currentPassword), {
    target: { value: 'Current123!' },
  });
  fireEvent.change(screen.getByLabelText(l.newPassword), {
    target: { value: newPassword },
  });
  fireEvent.change(screen.getByLabelText(l.confirmPassword), {
    target: { value: confirmation },
  });
  const form = screen.getByRole('button', { name: l.save }).closest('form');
  if (!form) throw new Error('Password form is missing.');
  // Submit directly to verify application validation independently of the browser.
  fireEvent.submit(form);
}

test.each([
  'Ab123!',
  `Abc123!${'x'.repeat(14)}`,
  'Abcdefgh!',
  'Abc123!/',
  'Abc123!가',
  'Abc123! ',
])('password policy rejects %j before issuing a PUT request', (password) => {
  const { api, fetcher } = fixture();
  render(
    <TestRouter>
      <PasswordPage api={api} user={user} />
    </TestRouter>
  );
  fillAndSubmitPassword(password);
  expect(screen.getByRole('alert').textContent).toBe(l.passwordRule);
  expect(document.activeElement).toBe(screen.getByLabelText(l.newPassword));
  expect(fetcher).not.toHaveBeenCalled();
});

test('a mismatched confirmation prevents a valid password from being sent', () => {
  const { api, fetcher } = fixture();
  render(
    <TestRouter>
      <PasswordPage api={api} user={user} />
    </TestRouter>
  );
  fillAndSubmitPassword('Abc123!x', 'Abc123!y');
  expect(screen.getByRole('alert').textContent).toBe(l.passwordMismatch);
  expect(document.activeElement).toBe(screen.getByLabelText(l.confirmPassword));
  expect(fetcher).not.toHaveBeenCalled();
});

test.each(['Abc123!x', `Abc123!${'x'.repeat(13)}`])(
  'password policy permits the valid boundary value %j and reloads my profile',
  async (password) => {
    const { api, fetcher } = fixture();
    render(
      <TestRouter toasts>
        <PasswordPage api={api} user={user} />
      </TestRouter>
    );
    const current = screen.getByLabelText(
      l.currentPassword
    ) as HTMLInputElement;
    const toggle = screen
      .getAllByRole('button', { name: l.passwordVisibility.show })
      .find((button) => button.getAttribute('aria-controls') === current.id);
    if (!toggle) throw new Error('Missing current password visibility button.');
    expect(current.placeholder).toBe(l.passwordPlaceholder.currentPassword);
    expect(current.autocomplete).toBe('current-password');
    fireEvent.click(toggle);
    expect(current.type).toBe('text');
    fillAndSubmitPassword(password);
    await within(screen.getByRole('status')).findByText(l.passwordChanged);
    expect(current.type).toBe('password');
    expect(current.value).toBe('');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(
      fetcher.mock.calls.map(([url, init]) => [String(url), init?.method])
    ).toEqual([
      ['/demo-api/me/password', 'PUT'],
      ['/demo-api/me', 'GET'],
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      currentPassword: 'Current123!',
      newPassword: password,
    });
  }
);
