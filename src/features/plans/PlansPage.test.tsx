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
import { Link, Route, Routes } from 'react-router';
import { TestRouter } from '../../test/TestRouter';
import { PublicApiClient } from '../../api/client';
import type { Plan, PlanInput, Role, SessionUser } from '../../api/contracts';
import { createSessionStore } from '../../auth/session';
import { labels as l } from '../../config/labels';
import { messages } from '../../config/messages';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { MOBILE_QUERY } from '../../shared/useMediaQuery';
import { toastAnnouncer } from '../../test/toastAnnouncer';
import { PlansPage } from './PlansPage';

const owner: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '관리자',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};

const initialPlans: Plan[] = [
  {
    id: 1,
    code: 'BASIC',
    name: '기본 요금',
    unitPrice: 1000,
    unitCost: 500,
    updatedAt: '2026-11-09T00:00:00.000Z',
  },
  {
    id: 2,
    code: 'PLUS',
    name: '추가 요금',
    unitPrice: 2000,
    unitCost: 800,
    updatedAt: '2026-11-09T00:00:00.000Z',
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
  body: PlanInput;
}

function fixture(
  override?: (
    request: Request,
    next: () => Response
  ) => Promise<Response> | undefined
) {
  let plans = initialPlans.map((plan) => ({ ...plan }));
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
    user: owner,
  });
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = {
        method: init?.method ?? 'GET',
        path: String(input).replace('/demo-api', ''),
        body: JSON.parse(String(init?.body ?? '{}')) as PlanInput,
      };
      const next = () => {
        if (request.method === 'GET' && request.path === '/plans') {
          return response({
            data: plans.map((plan) => ({ ...plan })),
            pagination: {
              page: 1,
              limit: plans.length,
              total: plans.length,
              pages: 1,
            },
          });
        }
        const id = Number(request.path.split('/')[2]);
        const original = plans.find((plan) => plan.id === id);
        if (request.method !== 'PATCH' || !original)
          throw new Error('Unexpected request');
        const updated = {
          ...original,
          ...request.body,
          updatedAt: '2026-11-09T01:00:00.000Z',
        };
        plans = plans.map((plan) => (plan.id === id ? updated : plan));
        return response({ data: updated });
      };
      return override?.(request, next) ?? next();
    }
  );
  const api = new PublicApiClient({
    baseUrl: '/demo-api',
    session,
    fetch: fetcher as typeof fetch,
  });
  const view = (paused = false, role: Role = 'super') => (
    <TestRouter initialEntries={['/plans']} toasts>
      <ReadPauseContext.Provider value={paused}>
        <Link to="/away">다른 화면으로</Link>
        <Routes>
          <Route
            path="/plans/*"
            element={<PlansPage api={api} user={{ ...owner, role }} />}
          />
          <Route path="/away/*" element={<h1>다른 화면</h1>} />
        </Routes>
      </ReadPauseContext.Provider>
    </TestRouter>
  );
  return {
    view,
    fetcher,
    replacePlans: (next: Plan[]) => {
      plans = next;
    },
    patches: () =>
      fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH'),
  };
}

function edit(code = 'BASIC') {
  const row = screen.getByRole('row', { name: new RegExp(code) });
  fireEvent.click(
    within(row).getByRole('button', { name: new RegExp(l.catalog.edit) })
  );
}

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function submit() {
  const form = screen.getByRole('button', { name: l.save }).closest('form');
  if (!form) throw new Error('Expected editing form');
  fireEvent.submit(form);
}

function mobileViewport() {
  const media = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal('matchMedia', (query: string) =>
    query === MOBILE_QUERY ? media : { matches: query === '(pointer: coarse)' }
  );
  return (mobile: boolean) => {
    media.matches = mobile;
    act(() => {
      media.dispatchEvent(new Event('change'));
    });
  };
}

function editorDialog() {
  return screen.getByRole('dialog', { name: `${l.plans} ${l.catalog.edit}` });
}

let consoleError: MockInstance;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error');
});
afterEach(() => {
  try {
    expect(consoleError).not.toHaveBeenCalled();
  } finally {
    consoleError.mockRestore();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

test('mobile edits validate in a single dialog and restore the saved row after one PATCH', async () => {
  mobileViewport();
  const page = fixture();
  render(page.view());
  await screen.findByText('기본 요금');
  edit();
  const editor = within(editorDialog());
  expect(within(screen.getByRole('table')).queryByRole('textbox')).toBeNull();
  expect(editor.getByLabelText(l.catalog.code)).toMatchObject({
    disabled: true,
    value: 'BASIC',
  });
  expect(document.activeElement).toBe(editorDialog());
  change(l.catalog.name, '새 요금');
  change(l.catalog.unitCost, '-1');
  submit();
  expect(editor.getByRole('alert')).toBeTruthy();
  expect(document.activeElement).toBe(
    editor.getByLabelText(l.catalog.unitCost)
  );
  expect(page.patches()).toHaveLength(0);
  change(l.catalog.unitCost, '700');
  fireEvent.click(editor.getByRole('button', { name: l.save }));
  const editAgain = await screen.findByRole('button', { name: '새 요금 수정' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(editAgain);
  expect(page.patches()).toHaveLength(1);
  expect(JSON.parse(String(page.patches()[0][1]?.body))).toEqual({
    name: '새 요금',
    unitPrice: 1000,
    unitCost: 700,
  });
  expect(
    toastAnnouncer('success').getByText(l.catalog.saveSuccess)
  ).toBeTruthy();
});

test('mobile discard replaces the editor, restores the draft on cancel and returns focus on discard', async () => {
  mobileViewport();
  const page = fixture();
  render(page.view());
  await screen.findByText('추가 요금');
  edit('PLUS');
  change(l.catalog.name, '유지할 이름');
  fireEvent.keyDown(editorDialog(), { key: 'Escape' });
  const confirm = screen.getByRole('dialog');
  expect(within(confirm).getByText(l.catalog.unsaved)).toBeTruthy();
  fireEvent.click(within(confirm).getByRole('button', { name: l.cancel }));
  const editor = within(editorDialog());
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(editor.getByLabelText(l.catalog.name)).toMatchObject({
    value: '유지할 이름',
  });
  expect(document.activeElement).toBe(editorDialog());
  fireEvent.click(editor.getByRole('button', { name: l.cancel }));
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: l.catalog.discard,
    })
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: '추가 요금 수정' })
  );
  expect(page.patches()).toHaveLength(0);
});

test('changing viewport keeps the draft and shows a pending save failure inside the current mobile dialog', async () => {
  const resize = mobileViewport();
  const gate = deferred<Response>();
  const page = fixture((request) =>
    request.method === 'PATCH' ? gate.promise : undefined
  );
  render(page.view());
  await screen.findByText('기본 요금');
  edit();
  change(l.catalog.name, '그대로');
  resize(false);
  expect(screen.queryByRole('dialog')).toBeNull();
  const table = within(screen.getByRole('table'));
  expect(table.getByLabelText(l.catalog.name)).toMatchObject({
    value: '그대로',
  });
  change(l.catalog.unitPrice, '3400');
  submit();
  resize(true);
  expect(editorDialog().getAttribute('aria-busy')).toBe('true');
  fireEvent.keyDown(editorDialog(), { key: 'Escape' });
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  gate.resolve(
    response(
      { error: { code: 'DEMO_STORAGE_FULL', message: 'server failure' } },
      507
    )
  );
  const editor = within(editorDialog());
  expect((await editor.findByRole('alert')).textContent).toBe(
    messages.DEMO_STORAGE_FULL
  );
  expect(editor.getByLabelText(l.catalog.unitPrice)).toMatchObject({
    value: '3400',
    disabled: false,
  });
  expect(page.patches()).toHaveLength(1);
  change(l.catalog.name, '다시 시도');
  expect(editor.queryByRole('alert')).toBeNull();
});

test('saves one inline row, sends only mutable fields, and prevents duplicate submissions', async () => {
  const gate = deferred<void>();
  const page = fixture((request, next) =>
    request.method === 'PATCH' ? gate.promise.then(next) : undefined
  );
  render(page.view());
  await screen.findByText('기본 요금');
  edit();
  expect(document.activeElement).toBe(screen.getByLabelText(l.catalog.name));
  expect(page.patches()).toHaveLength(0);
  expect(
    (screen.getByLabelText(l.catalog.name) as HTMLInputElement).disabled
  ).toBe(false);
  expect(screen.queryByLabelText(l.catalog.code)).toBeNull();
  change(l.catalog.name, '변경한 요금');
  change(l.catalog.unitPrice, '0');
  change(l.catalog.unitCost, '25');
  submit();
  submit();
  expect(page.patches()).toHaveLength(1);
  expect(JSON.parse(String(page.patches()[0][1]?.body))).toEqual({
    name: '변경한 요금',
    unitPrice: 0,
    unitCost: 25,
  });
  expect(
    (screen.getByRole('button', { name: l.save }) as HTMLButtonElement).disabled
  ).toBe(true);
  await act(async () => {
    gate.resolve();
    await gate.promise;
  });
  await screen.findByText('변경한 요금');
  expect(
    toastAnnouncer('success').getByText(l.catalog.saveSuccess)
  ).toBeTruthy();
  expect(screen.queryByLabelText(l.catalog.name)).toBeNull();
  expect(screen.getByRole('row', { name: /BASIC/ }).textContent).toContain(
    '25'
  );
  expect(
    page.fetcher.mock.calls.filter(([, init]) => init?.method === 'GET')
  ).toHaveLength(2);
});

test('validates required names and nonnegative integer prices without losing the draft', async () => {
  const page = fixture();
  render(page.view());
  await screen.findByText('기본 요금');
  edit();
  change(l.catalog.name, '');
  change(l.catalog.unitPrice, '-1');
  change(l.catalog.unitCost, '1.5');
  submit();
  const row = within(screen.getByRole('row', { name: /BASIC/ }));
  expect(row.getAllByRole('alert')).toHaveLength(3);
  expect(document.activeElement).toBe(screen.getByLabelText(l.catalog.name));
  expect(page.patches()).toHaveLength(0);
  expect(
    (screen.getByLabelText(l.catalog.unitPrice) as HTMLInputElement).value
  ).toBe('-1');
  expect(
    (screen.getByLabelText(l.catalog.unitCost) as HTMLInputElement).value
  ).toBe('1.5');
  change(l.catalog.name, '유효한 이름');
  change(l.catalog.unitPrice, '');
  change(l.catalog.unitCost, '0');
  submit();
  expect(row.getAllByRole('alert')).toHaveLength(1);
  expect(page.patches()).toHaveLength(0);
});

test.each([
  {
    status: 422,
    code: 'VALIDATION_FAILED',
    fields: { name: '저장할 이름을 확인해 주세요.' },
    text: '저장할 이름을 확인해 주세요.',
  },
  {
    status: 507,
    code: 'DEMO_STORAGE_FULL',
    fields: undefined,
    text: messages.DEMO_STORAGE_FULL,
  },
  {
    status: 403,
    code: 'FORBIDDEN',
    fields: undefined,
    text: messages.FORBIDDEN,
  },
])(
  'keeps the editable draft after a server rejection ($status)',
  async ({ status, code, fields, text }) => {
    const page = fixture((request) =>
      request.method === 'PATCH'
        ? Promise.resolve(
            response(
              { error: { code, message: 'server failure', fields } },
              status
            )
          )
        : undefined
    );
    render(page.view());
    await screen.findByText('기본 요금');
    edit();
    change(l.catalog.name, '저장 전 이름');
    change(l.catalog.unitPrice, '1200');
    submit();
    if (fields) {
      const row = within(screen.getByRole('row', { name: /BASIC/ }));
      expect((await row.findByRole('alert')).textContent).toBe(text);
    } else await toastAnnouncer('error').findByText(text);
    expect(
      (screen.getByLabelText(l.catalog.name) as HTMLInputElement).value
    ).toBe('저장 전 이름');
    expect(
      (screen.getByLabelText(l.catalog.unitPrice) as HTMLInputElement).value
    ).toBe('1200');
    expect(
      (screen.getByRole('button', { name: l.save }) as HTMLButtonElement)
        .disabled
    ).toBe(false);
    expect(screen.queryByText(code)).toBeNull();
    if (fields)
      expect(
        screen.getByLabelText(l.catalog.name).getAttribute('aria-invalid')
      ).toBe('true');
    if (fields)
      expect(document.activeElement).toBe(
        screen.getByLabelText(l.catalog.name)
      );
  }
);

test('uses an app dialog for dirty cancellation, row changes and refresh', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = fixture();
  render(page.view());
  await screen.findByText('기본 요금');
  edit();
  fireEvent.click(screen.getByRole('button', { name: l.cancel }));
  expect(screen.queryByRole('dialog')).toBeNull();
  edit();
  change(l.catalog.name, '보존할 이름');
  const dialog = () => screen.getByRole('dialog', { name: l.catalog.discard });
  const discard = () =>
    fireEvent.click(
      within(dialog()).getByRole('button', { name: l.catalog.discard })
    );
  const cancel = screen.getByRole('button', { name: l.cancel });
  fireEvent.click(cancel);
  expect(within(dialog()).getByText(l.catalog.unsaved)).toBeTruthy();
  fireEvent.click(within(dialog()).getByRole('button', { name: l.cancel }));
  expect(document.activeElement).toBe(cancel);
  edit('PLUS');
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: `추가 요금 ${l.catalog.edit}` })
  );
  expect(
    (screen.getByLabelText(l.catalog.name) as HTMLInputElement).value
  ).toBe('보존할 이름');
  expect(screen.getAllByRole('textbox')).toHaveLength(1);
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  edit('PLUS');
  discard();
  expect(
    (screen.getByLabelText(l.catalog.name) as HTMLInputElement).value
  ).toBe('추가 요금');
  expect(document.activeElement).toBe(screen.getByLabelText(l.catalog.name));
  change(l.catalog.name, '취소할 이름');
  fireEvent.click(screen.getByRole('button', { name: l.cancel }));
  discard();
  expect(screen.queryByLabelText(l.catalog.name)).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: `추가 요금 ${l.catalog.edit}` })
  );
  const cleanUnload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(cleanUnload);
  expect(cleanUnload.defaultPrevented).toBe(false);
  expect(page.patches()).toHaveLength(0);

  edit();
  change(l.catalog.name, '갱신 전 입력');
  const refresh = screen.getByRole('button', { name: l.refresh });
  fireEvent.click(refresh);
  fireEvent.click(within(dialog()).getByRole('button', { name: l.cancel }));
  expect(document.activeElement).toBe(refresh);
  expect(page.fetcher).toHaveBeenCalledTimes(1);
  expect(
    (screen.getByLabelText(l.catalog.name) as HTMLInputElement).value
  ).toBe('갱신 전 입력');
  fireEvent.click(refresh);
  discard();
  await screen.findByText('기본 요금');
  expect(page.fetcher).toHaveBeenCalledTimes(2);
  expect(screen.queryByLabelText(l.catalog.name)).toBeNull();
  expect(confirm).not.toHaveBeenCalled();
});

test('blocks app navigation when the user rejects the dirty draft warning', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = fixture();
  render(page.view());
  await screen.findByText('기본 요금');
  edit();
  change(l.catalog.name, '보존할 이름');
  fireEvent.click(screen.getByRole('link', { name: '다른 화면으로' }));
  expect(confirm).toHaveBeenCalledWith(l.catalog.unsaved);
  expect(screen.queryByRole('heading', { name: '다른 화면' })).toBeNull();
  expect(
    (screen.getByLabelText(l.catalog.name) as HTMLInputElement).value
  ).toBe('보존할 이름');
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('link', { name: '다른 화면으로' }));
  expect(screen.getByRole('heading', { name: '다른 화면' })).toBeTruthy();
});

test.each(['admin', 'manager'] as const)(
  'does not render row editing for %s',
  async (role) => {
    const page = fixture();
    render(page.view(false, role));
    await screen.findByText('기본 요금');
    expect(
      screen.queryByRole('button', { name: new RegExp(l.catalog.edit) })
    ).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  }
);

test.each([200, 507])(
  'drops an obsolete editor and ignores a late save (%i) across demo reset',
  async (status) => {
    const saving = deferred<Response>();
    const page = fixture((request) =>
      request.method === 'PATCH' ? saving.promise : undefined
    );
    const rendered = render(page.view());
    await screen.findByText('기본 요금');
    edit();
    change(l.catalog.name, '초기화 전 이름');
    submit();
    rendered.rerender(page.view(true));
    expect(screen.queryByLabelText(l.catalog.name)).toBeNull();
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
    page.replacePlans(
      initialPlans.map((plan) => ({ ...plan, name: `초기화 ${plan.name}` }))
    );
    rendered.rerender(page.view());
    await screen.findByText('초기화 기본 요금');
    await act(async () => {
      saving.resolve(
        status === 200
          ? response({ data: { ...initialPlans[0], name: '초기화 전 이름' } })
          : response(
              { error: { code: 'DEMO_STORAGE_FULL', message: 'full' } },
              507
            )
      );
      await saving.promise;
    });
    expect(screen.getByText('초기화 기본 요금')).toBeTruthy();
    expect(screen.queryByText(l.catalog.saveSuccess)).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('');
    expect(screen.queryByLabelText(l.catalog.name)).toBeNull();
    expect(
      page.fetcher.mock.calls.filter(([, init]) => init?.method === 'GET')
    ).toHaveLength(2);
  }
);

test('closes the obsolete editor after session invalidation', async () => {
  const page = fixture((request) =>
    request.method === 'PATCH'
      ? Promise.resolve(
          response(
            { error: { code: 'SESSION_CHANGED', message: 'session changed' } },
            409
          )
        )
      : undefined
  );
  render(page.view());
  await screen.findByText('기본 요금');
  edit();
  change(l.catalog.name, '이전 세션 이름');
  submit();
  await waitFor(() =>
    expect(screen.queryByLabelText(l.catalog.name)).toBeNull()
  );
  expect(screen.getByRole('alert').textContent).toBe('');
  expect(screen.queryByText(l.catalog.saveSuccess)).toBeNull();
});

test('ignores a save response after the page unmounts', async () => {
  const saving = deferred<Response>();
  const page = fixture((request) =>
    request.method === 'PATCH' ? saving.promise : undefined
  );
  const rendered = render(page.view());
  await screen.findByText('기본 요금');
  edit();
  change(l.catalog.name, '이탈 전 이름');
  submit();
  rendered.unmount();
  await act(async () => {
    saving.resolve(
      response({ data: { ...initialPlans[0], name: '이탈 전 이름' } })
    );
    await saving.promise;
  });
  expect(
    page.fetcher.mock.calls.filter(([, init]) => init?.method === 'GET')
  ).toHaveLength(1);
});

test('returns focus after cancel and waits for the saved row to be reloaded before returning focus once', async () => {
  const reread = deferred<void>();
  let reads = 0;
  const page = fixture((request, next) =>
    request.method === 'GET' && ++reads === 2
      ? reread.promise.then(next)
      : undefined
  );
  render(page.view());
  await screen.findByText('기본 요금');
  edit();
  fireEvent.click(screen.getByRole('button', { name: l.cancel }));
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: '기본 요금 수정' })
  );
  edit();
  change(l.catalog.name, '다시 읽은 요금');
  submit();
  await waitFor(() => expect(reads).toBe(2));
  expect(
    screen.queryByRole('button', { name: '다시 읽은 요금 수정' })
  ).toBeNull();
  await act(async () => {
    reread.resolve();
    await reread.promise;
  });
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: '다시 읽은 요금 수정' })
    )
  );
  const elsewhere = screen.getByRole('link', { name: '다른 화면으로' });
  elsewhere.focus();
  fireEvent.click(screen.getByRole('button', { name: l.refresh }));
  await screen.findByRole('button', { name: '다시 읽은 요금 수정' });
  expect(document.activeElement).toBe(elsewhere);
});

test('drops a queued post-save focus when the account loses edit permission before the reread finishes', async () => {
  const reread = deferred<void>();
  let reads = 0;
  const page = fixture((request, next) =>
    request.method === 'GET' && ++reads === 2
      ? reread.promise.then(next)
      : undefined
  );
  const view = render(page.view());
  await screen.findByText('기본 요금');
  edit();
  change(l.catalog.name, '저장한 요금');
  submit();
  await waitFor(() => expect(reads).toBe(2));
  view.rerender(page.view(false, 'admin'));
  const elsewhere = screen.getByRole('link', { name: '다른 화면으로' });
  elsewhere.focus();
  await act(async () => {
    reread.resolve();
    await reread.promise;
  });
  await screen.findByText('저장한 요금');
  expect(screen.queryByRole('button', { name: /수정$/ })).toBeNull();
  expect(document.activeElement).toBe(elsewhere);
});
