import { vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import { PublicApiClient } from '../../api/client';
import type { Role } from '../../api/contracts';
import { createSessionStore } from '../../auth/session';
import { labels as l } from '../../config/labels';
import { messages } from '../../config/messages';
import { createDemoApi } from '../../demo/api';
import { createDemoDatabase } from '../../demo/db';
import { DEMO_PASSWORD } from '../../demo/seed';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { toastAnnouncer } from '../../test/toastAnnouncer';
import { ToastProvider } from '../../shared/ui/Toast';
import { CategoryPage } from './CategoryPage';

const NOW = Date.parse('2026-11-09T03:00:00.000Z');
const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
const originalEncoder = Object.getOwnPropertyDescriptor(
  globalThis,
  'TextEncoder'
);

beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: webcrypto,
  });
  Object.defineProperty(globalThis, 'TextEncoder', {
    configurable: true,
    value: TextEncoder,
  });
});

afterAll(() => {
  if (originalCrypto)
    Object.defineProperty(globalThis, 'crypto', originalCrypto);
  else Reflect.deleteProperty(globalThis, 'crypto');
  if (originalEncoder)
    Object.defineProperty(globalThis, 'TextEncoder', originalEncoder);
  else Reflect.deleteProperty(globalThis, 'TextEncoder');
});

async function fixture(role: Role = 'admin') {
  const values = new Map<string, string>();
  let full = false;
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new DOMException('Test quota', 'QuotaExceededError');
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  const db = await createDemoDatabase({ storage, now: () => NOW });
  let token = 0;
  const server = createDemoApi(db, {
    now: () => NOW,
    token: () => `category-test-${++token}`,
  });
  const transport = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'https://example.com');
    const response = await server.handle({
      method: init?.method ?? 'GET',
      path: url.pathname.replace(/^\/api/, ''),
      query: Object.fromEntries(url.searchParams),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      auth: (init?.headers as Record<string, string> | undefined)
        ?.Authorization,
    });
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      json: async () => response.body,
    } as Response;
  };
  const fetcher = vi.fn(transport);
  const session = createSessionStore({ storage });
  const api = new PublicApiClient({
    baseUrl: '/api',
    session,
    fetch: fetcher as typeof fetch,
  });
  const user = await api.signIn(`${role}@example.com`, DEMO_PASSWORD);
  const requests = (method: string, path: string) =>
    fetcher.mock.calls.filter(
      ([url, init]) => String(url) === `/api${path}` && init?.method === method
    );
  return {
    db,
    api,
    user,
    fetcher,
    transport,
    requests,
    setFull: (value: boolean) => {
      full = value;
    },
  };
}

function fillNewCategory(code = 'NEW_CATEGORY', name = '새 분류') {
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText(l.catalog.code), {
    target: { value: code },
  });
  fireEvent.change(dialog.getByLabelText(l.catalog.name), {
    target: { value: name },
  });
  fireEvent.change(dialog.getByLabelText(l.catalog.sortOrder), {
    target: { value: '0' },
  });
  fireEvent.change(dialog.getByLabelText(l.catalog.description), {
    target: { value: '공개 데모 분류' },
  });
  return dialog;
}

test.each(['admin', 'manager'] as const)(
  'an unregistered category table renders a full-width row with the %s permissions',
  async (role) => {
    const setup = await fixture(role);
    setup.db.transaction((draft) => {
      draft.categories = [];
      draft.items = [];
      draft.notes = [];
      draft.attachments = [];
    });
    render(<CategoryPage api={setup.api} user={setup.user} />, {
      wrapper: ToastProvider,
    });
    const message = await screen.findByText(l.emptyTable.unregistered);
    const cell = message.closest('td')!;
    expect(cell.colSpan).toBe(role === 'admin' ? 6 : 5);
    const create = within(cell).queryByRole('button', {
      name: l.catalog.create,
    });
    if (role === 'admin') {
      expect(create).toBeTruthy();
      fireEvent.click(create!);
      expect(
        screen.getByRole('dialog', { name: l.catalog.categoryCreate })
      ).toBeTruthy();
    } else {
      expect(create).toBeNull();
    }
  }
);

test('operators can read every category in sort order and see state badges without mutation controls', async () => {
  const setup = await fixture('manager');
  render(<CategoryPage api={setup.api} user={setup.user} />, {
    wrapper: ToastProvider,
  });
  const table = await screen.findByRole('table');
  const rows = Array.from(table.querySelectorAll('tbody tr'));
  expect(rows).toHaveLength(8);
  expect(
    within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent)
  ).toEqual([
    l.catalog.sortOrder,
    l.catalog.code,
    l.catalog.name,
    l.catalog.isActive,
    l.catalog.description,
  ]);
  const order = rows.map((row) => Number(row.children[0].textContent));
  expect(order).toEqual([...order].sort((left, right) => left - right));
  expect(within(table).getAllByText(l.enabled).length).toBeGreaterThan(0);
  expect(
    within(table).getAllByText(l.item.categoryInactive).length
  ).toBeGreaterThan(0);
  for (const name of [l.catalog.create, l.catalog.edit, l.catalog.remove]) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
  expect(setup.requests('POST', '/categories')).toHaveLength(0);
  expect(setup.db.read().categories).toHaveLength(8);
});

test('admins create, edit a code-locked category, and delete it through the real demo API', async () => {
  const setup = await fixture();
  render(<CategoryPage api={setup.api} user={setup.user} />, {
    wrapper: ToastProvider,
  });
  await screen.findByRole('table');
  const create = screen.getByRole('button', { name: l.catalog.create });
  create.focus();
  fireEvent.click(create);
  const dialog = fillNewCategory();
  expect(
    within(dialog.getByRole('group', { name: l.catalog.isActive })).getByRole(
      'radio',
      { name: l.enabled, checked: true }
    )
  ).toBeTruthy();
  await waitFor(() =>
    expect(document.activeElement).toBe(dialog.getByLabelText(l.catalog.code))
  );
  fireEvent.click(dialog.getByRole('button', { name: l.save }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await screen.findByText('새 분류');
  const created = setup.db
    .read()
    .categories.find((category) => category.code === 'NEW_CATEGORY');
  expect(created).toMatchObject({
    name: '새 분류',
    sortOrder: 0,
    description: '공개 데모 분류',
    isActive: true,
  });
  const firstRow = screen.getByRole('table').querySelector('tbody tr');
  expect(firstRow?.children[0].textContent).toBe('0');
  expect(firstRow?.children[1].textContent).toBe('NEW_CATEGORY');

  const row = screen.getByRole('row', { name: /NEW_CATEGORY/ });
  const edit = within(row).getByRole('button', {
    name: new RegExp(`${l.catalog.edit}$`),
  });
  edit.focus();
  fireEvent.click(edit);
  const editor = within(screen.getByRole('dialog'));
  const code = editor.getByLabelText(l.catalog.code) as HTMLInputElement;
  expect(code.disabled).toBe(true);
  await waitFor(() =>
    expect(document.activeElement).toBe(editor.getByLabelText(l.catalog.name))
  );
  fireEvent.change(code, { target: { value: 'CHANGED_CODE' } });
  fireEvent.change(editor.getByLabelText(l.catalog.name), {
    target: { value: '수정한 분류' },
  });
  const usage = within(editor.getByRole('group', { name: l.catalog.isActive }));
  expect(
    usage.getByRole('radio', { name: l.enabled, checked: true })
  ).toBeTruthy();
  fireEvent.click(usage.getByRole('radio', { name: l.item.categoryInactive }));
  expect(
    usage.getByRole('radio', { name: l.item.categoryInactive, checked: true })
  ).toBeTruthy();
  fireEvent.click(editor.getByRole('button', { name: l.save }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await screen.findByText('수정한 분류');
  await waitFor(() => expect(document.activeElement).toBe(edit));
  const updated = setup.db
    .read()
    .categories.find((category) => category.id === created?.id);
  expect(updated).toMatchObject({
    code: 'NEW_CATEGORY',
    name: '수정한 분류',
    isActive: false,
  });
  const patch = setup.requests('PATCH', `/categories/${created?.id}`);
  expect(patch).toHaveLength(1);
  expect(JSON.parse(String(patch[0][1]?.body))).not.toHaveProperty('code');
  const updatedRow = screen.getByRole('row', { name: /NEW_CATEGORY/ });
  expect(within(updatedRow).getByText(l.item.categoryInactive)).toBeTruthy();
  fireEvent.click(
    within(updatedRow).getByRole('button', {
      name: new RegExp(`${l.catalog.remove}$`),
    })
  );
  const confirmation = within(
    screen.getByRole('dialog', { name: '메뉴명2 삭제' })
  );
  expect(confirmation.getByText(l.deleteTarget)).toBeTruthy();
  expect(confirmation.getByText('NEW_CATEGORY')).toBeTruthy();
  expect(confirmation.getByText(l.catalog.sortOrder)).toBeTruthy();
  expect(confirmation.getByText(l.item.categoryInactive)).toBeTruthy();
  expect(confirmation.getByText(/수정한 분류/)).toBeTruthy();
  expect(setup.requests('DELETE', `/categories/${created?.id}`)).toHaveLength(
    0
  );
  fireEvent.click(confirmation.getByRole('button', { name: l.catalog.remove }));
  await waitFor(() => expect(setup.db.read().categories).toHaveLength(8));
  await waitFor(() => expect(screen.queryByText('수정한 분류')).toBeNull());
  expect(toastAnnouncer('success').getByText('삭제했습니다.')).toBeTruthy();
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: l.categories })
    )
  );
  expect(setup.requests('POST', '/categories')).toHaveLength(1);
  expect(setup.requests('DELETE', `/categories/${created?.id}`)).toHaveLength(
    1
  );
});

test('validates fields before writing and preserves input with field/global errors on duplicate codes', async () => {
  const setup = await fixture();
  render(<CategoryPage api={setup.api} user={setup.user} />, {
    wrapper: ToastProvider,
  });
  await screen.findByRole('table');
  fireEvent.click(screen.getByRole('button', { name: l.catalog.create }));
  const dialog = fillNewCategory('bad', '');
  fireEvent.change(dialog.getByLabelText(l.catalog.sortOrder), {
    target: { value: '-1' },
  });
  fireEvent.change(dialog.getByLabelText(l.catalog.description), {
    target: { value: 'x'.repeat(201) },
  });
  fireEvent.click(dialog.getByRole('button', { name: l.save }));
  for (const label of [
    l.catalog.code,
    l.catalog.name,
    l.catalog.sortOrder,
    l.catalog.description,
  ]) {
    expect(dialog.getByLabelText(label).getAttribute('aria-invalid')).toBe(
      'true'
    );
  }
  expect(setup.requests('POST', '/categories')).toHaveLength(0);
  fillNewCategory(setup.db.read().categories[0].code, '중복 코드 입력');
  fireEvent.click(dialog.getByRole('button', { name: l.save }));
  const error = await dialog.findByRole('alert');
  expect(error.textContent).not.toBe('');
  expect(
    dialog.getByLabelText(l.catalog.code).getAttribute('aria-invalid')
  ).toBe('true');
  expect(
    (dialog.getByLabelText(l.catalog.name) as HTMLInputElement).value
  ).toBe('중복 코드 입력');
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(setup.db.read().categories).toHaveLength(8);
});

test('asks before deletion and explains reference conflicts even for an inactive category used by closed items', async () => {
  const setup = await fixture();
  const target = setup.db.read().categories[7];
  expect(target.isActive).toBe(false);
  expect(
    setup.db
      .read()
      .items.filter((item) => item.categoryId === target.id)
      .every((item) => item.status === 'closed')
  ).toBe(true);
  render(<CategoryPage api={setup.api} user={setup.user} />, {
    wrapper: ToastProvider,
  });
  await screen.findByRole('table');
  const remove = within(
    screen.getByRole('row', { name: new RegExp(target.code) })
  ).getByRole('button', { name: new RegExp(`${l.catalog.remove}$`) });
  fireEvent.click(remove);
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(remove);
  expect(setup.requests('DELETE', `/categories/${target.id}`)).toHaveLength(0);
  fireEvent.click(remove);
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: l.catalog.remove,
    })
  );
  // Simulate a browser dropping focus when the confirmation trigger is disabled.
  const heading = screen.getByRole('heading', { name: l.categories });
  heading.focus();
  heading.blur();
  expect(
    await toastAnnouncer('error').findByText(messages.CATEGORY_IN_USE)
  ).toBeTruthy();
  expect(document.activeElement).toBe(heading);
  expect(
    setup.db.read().categories.some((category) => category.id === target.id)
  ).toBe(true);
  expect(setup.requests('DELETE', `/categories/${target.id}`)).toHaveLength(1);
});

test('preserves the draft and database when storage is full', async () => {
  const setup = await fixture();
  render(<CategoryPage api={setup.api} user={setup.user} />, {
    wrapper: ToastProvider,
  });
  await screen.findByRole('table');
  fireEvent.click(screen.getByRole('button', { name: l.catalog.create }));
  const dialog = fillNewCategory('QUOTA_CATEGORY', '보존할 입력');
  const before = setup.db.read();
  setup.setFull(true);
  fireEvent.click(dialog.getByRole('button', { name: l.save }));
  expect((await dialog.findByRole('alert')).textContent).toBe(
    messages.DEMO_STORAGE_FULL
  );
  expect(
    (dialog.getByLabelText(l.catalog.name) as HTMLInputElement).value
  ).toBe('보존할 입력');
  expect(setup.db.read()).toEqual(before);
});

test('suppresses duplicate submissions and ignores a stale modal result after demo reset closes it', async () => {
  const setup = await fixture();
  let release: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  setup.fetcher.mockImplementation(async (input, init) => {
    const response = await setup.transport(input, init);
    if (String(input) === '/api/categories' && init?.method === 'POST')
      await pending;
    return response;
  });
  const page = (paused: boolean) => (
    <ReadPauseContext.Provider value={paused}>
      <CategoryPage api={setup.api} user={setup.user} />
    </ReadPauseContext.Provider>
  );
  const view = render(page(false), { wrapper: ToastProvider });
  await screen.findByRole('table');
  fireEvent.click(screen.getByRole('button', { name: l.catalog.create }));
  const dialog = fillNewCategory('STALE_CATEGORY');
  const form = dialog.getByRole('button', { name: l.save }).closest('form');
  if (!form) throw new Error('Category form missing');
  fireEvent.submit(form);
  fireEvent.submit(form);
  await waitFor(() => expect(setup.db.read().categories).toHaveLength(9));
  expect(setup.requests('POST', '/categories')).toHaveLength(1);
  view.rerender(page(true));
  expect(screen.queryByRole('dialog')).toBeNull();
  await setup.api.signIn(setup.user.email, DEMO_PASSWORD, {
    prepare: () => setup.db.reset(),
  });
  await act(async () => {
    release();
    await pending;
  });
  view.rerender(page(false));
  await waitFor(() =>
    expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(
      8
    )
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('alert').textContent).toBe('');
  expect(screen.queryByText(l.catalog.saveSuccess)).toBeNull();
  expect(
    setup.db
      .read()
      .categories.some((category) => category.code === 'STALE_CATEGORY')
  ).toBe(false);
});
