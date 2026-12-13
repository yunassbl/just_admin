import { vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { PublicApiClient } from '../api/client';
import { createSessionStore } from '../auth/session';
import { labels as l } from '../config/labels';
import { messages } from '../config/messages';
import { DemoApp } from '../test/DemoApp';
import { confirmDemoReset } from '../test/confirmDemoReset';
import { createDemoApi } from '../demo/api';
import { createDemoDatabase, DEMO_STORAGE_KEY } from '../demo/db';
import { DEMO_PASSWORD } from '../demo/seed';

const { webcrypto } = require('crypto');
const { TextEncoder } = require('util');
const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
const originalEncoder = Object.getOwnPropertyDescriptor(
  globalThis,
  'TextEncoder'
);
const NOW = Date.parse('2026-11-03T03:00:00.000Z');

class QuotaStorage {
  values = new Map<string, string>();
  capacity = Infinity;
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
  size() {
    return [...this.values].reduce(
      (sum, [key, value]) => sum + key.length + value.length,
      0
    );
  }
  setItem(key: string, value: string) {
    const previous = this.values.has(key)
      ? key.length + (this.values.get(key)?.length ?? 0)
      : 0;
    if (this.size() - previous + key.length + value.length > this.capacity)
      throw new DOMException('Full', 'QuotaExceededError');
    this.values.set(key, value);
  }
}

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

async function fixture(grown: boolean) {
  const storage = new QuotaStorage();
  storage.setItem('other-project:keep', 'external data');
  const db = await createDemoDatabase({ storage, now: () => NOW });
  if (grown)
    db.transaction((draft) => {
      const example = draft.auditLogs[0];
      for (let id = 201; id <= 700; id += 1) {
        draft.auditLogs.push({
          ...example,
          id,
          createdAt: new Date(NOW).toISOString(),
        });
      }
    });
  storage.capacity = storage.size() + 32;
  const demo = createDemoApi(db, { now: () => NOW });
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'https://example.com');
      const reply = await demo.handle({
        method: init?.method ?? 'GET',
        path: url.pathname.replace('/api', ''),
        query: Object.fromEntries(url.searchParams),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        auth: (init?.headers as Record<string, string> | undefined)
          ?.Authorization,
      });
      return {
        ok: reply.status < 400,
        status: reply.status,
        json: async () => reply.body,
      } as Response;
    }
  );
  const session = createSessionStore({ storage });
  const api = new PublicApiClient({
    baseUrl: '/api',
    session,
    fetch: fetcher as typeof fetch,
  });
  return { storage, db, session, api, fetcher };
}

function alertMessages() {
  return screen
    .queryAllByRole('alert')
    .map((alert) => alert.textContent)
    .filter(Boolean);
}

test('a changed sample password shows a recovery hint only on role login and clears it after reset', async () => {
  window.location.hash = '#/login';
  const { storage, db, session, api } = await fixture(false);
  storage.capacity = Infinity;
  await api.signIn('manager@example.com', DEMO_PASSWORD);
  await api.put('/me/password', {
    currentPassword: DEMO_PASSWORD,
    newPassword: 'Changed1234!',
  });
  await api.signOut();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    render(
      <DemoApp api={api} session={session} resetDatabase={() => db.reset()} />
    );
    const resetControl = () => screen.queryByRole('button', { name: l.reset });
    expect(resetControl()).toBeNull();
    expect(
      screen.getByText(`super@example.com · ${DEMO_PASSWORD}`)
    ).toBeTruthy();
    const email = screen.getByLabelText(l.email);
    const submit = screen.getByRole('button', { name: l.login });
    fireEvent.change(email, { target: { value: '' } });
    fireEvent.click(submit);
    expect(alertMessages()).toEqual([l.credentialErrors.emailRequired]);
    expect(resetControl()).toBeNull();
    fireEvent.change(email, {
      target: { value: 'invalid-email' },
    });
    fireEvent.click(submit);
    expect(alertMessages()).toEqual([l.credentialErrors.emailFormat]);
    expect(resetControl()).toBeNull();
    email.blur();
    const roleLogin = () =>
      fireEvent.click(screen.getByRole('button', { name: l.roles.manager }));
    roleLogin();
    await waitFor(() => {
      const alerts = alertMessages();
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toContain(messages.INVALID_CREDENTIALS);
      expect(alerts[0]).toContain(l.demoRolePasswordHint);
    });
    const rejection = within(screen.getByRole('main')).getByRole('alert');
    expect(rejection.nextElementSibling).toBe(resetControl());
    expect((screen.getByLabelText(l.email) as HTMLInputElement).value).toBe(
      'manager@example.com'
    );
    const password = screen.getByLabelText(l.password) as HTMLInputElement;
    expect(password.value).toBe('');
    expect(document.activeElement).toBe(password);

    fireEvent.change(password, {
      target: { value: DEMO_PASSWORD },
    });
    // Simulate the focus loss that occurs when the browser disables a control.
    password.blur();
    fireEvent.click(screen.getByRole('button', { name: l.login }));
    await waitFor(() =>
      expect(alertMessages()).toEqual([messages.INVALID_CREDENTIALS])
    );
    expect(resetControl()).toBeTruthy();
    expect(password.value).toBe(DEMO_PASSWORD);
    expect(document.activeElement).toBe(password);
    expect(password.selectionStart).toBe(0);
    expect(password.selectionEnd).toBe(DEMO_PASSWORD.length);

    roleLogin();
    const brand = screen.getByRole('link', { name: new RegExp(l.appName) });
    brand.focus();
    await waitFor(() =>
      expect(alertMessages()[0]).toContain(l.demoRolePasswordHint)
    );
    expect(document.activeElement).toBe(brand);
    confirmDemoReset();
    await waitFor(() => expect(resetControl()).toBeNull());
    expect(alertMessages()).toHaveLength(0);
    expect(document.activeElement).toBe(screen.getByLabelText(l.email));
    expect(session.getSnapshot()).toBeNull();
    roleLogin();
    await screen.findByRole('heading', { name: l.dashboard });
    expect(session.getSnapshot()?.user.role).toBe('manager');
  } finally {
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  }
});

test('a disabled demo account shows the reset action below the server rejection', async () => {
  window.location.hash = '#/login';
  const { storage, db, session, api } = await fixture(false);
  storage.capacity = Infinity;
  db.transaction((draft) => {
    const manager = draft.admins.find((admin) => admin.role === 'manager');
    if (!manager) throw new Error('Sample operator missing');
    manager.status = 'inactive';
  });
  render(
    <DemoApp api={api} session={session} resetDatabase={() => db.reset()} />
  );
  fireEvent.click(screen.getByRole('button', { name: l.roles.manager }));
  const rejection = await screen.findByText(messages.ACCOUNT_INACTIVE);
  const resetControl = screen.getByRole('button', { name: l.reset });
  expect(rejection.nextElementSibling).toBe(resetControl);
  expect(session.getSnapshot()).toBeNull();
});

test('quota failure on login can recover by resetting only the grown demo data without automatic login', async () => {
  window.location.hash = '#/login';
  const { storage, db, session, api, fetcher } = await fixture(true);
  const before = storage.getItem(DEMO_STORAGE_KEY);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    render(
      <DemoApp api={api} session={session} resetDatabase={() => db.reset()} />
    );
    fireEvent.click(screen.getByRole('button', { name: '취급자' }));
    await waitFor(() => expect(alertMessages()[0]).toMatch(/저장 공간/));
    expect(screen.queryByText(l.demoRolePasswordHint)).toBeNull();
    expect(storage.getItem(DEMO_STORAGE_KEY)).toBe(before);
    confirmDemoReset();
    await waitFor(() => expect(db.read().auditLogs).toHaveLength(200));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: l.reset })).toBeNull()
    );
    expect(alertMessages()).toHaveLength(0);
    expect(session.getSnapshot()).toBeNull();
    expect(
      fetcher.mock.calls.filter(([url]) => String(url).endsWith('/auth/login'))
    ).toHaveLength(1);
    expect(storage.getItem('other-project:keep')).toBe('external data');
    fireEvent.click(screen.getByRole('button', { name: '취급자' }));
    await screen.findByRole('heading', { name: '대시보드' });
    expect(session.getSnapshot()?.user.role).toBe('manager');
    expect(storage.getItem('other-project:keep')).toBe('external data');
  } finally {
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  }
});

test('an external storage bottleneck keeps the error and recovery control available without deleting other data', async () => {
  window.location.hash = '#/login';
  const { storage, db, session, api } = await fixture(false);
  const resetDatabase = vi.fn(() => db.reset());
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    render(
      <DemoApp api={api} session={session} resetDatabase={resetDatabase} />
    );
    fireEvent.click(screen.getByRole('button', { name: '취급자' }));
    await waitFor(() =>
      expect(alertMessages()).toEqual([
        '데모 저장 공간이 가득 찼습니다. 데모 초기화를 해 주세요.',
      ])
    );
    confirmDemoReset();
    await waitFor(() => expect(resetDatabase).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        (
          screen.getByRole('button', {
            name: '취급자',
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    );
    fireEvent.click(screen.getByRole('button', { name: '취급자' }));
    await waitFor(() =>
      expect(alertMessages()).toEqual([
        '초기화했지만 저장 공간이 부족합니다. 같은 사이트의 다른 데이터를 확인해 주세요.',
      ])
    );
    expect(screen.getByText(/같은 사이트에 저장된 다른 데이터/)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: '데모 초기화' }) as HTMLButtonElement)
        .disabled
    ).toBe(false);
    expect(storage.getItem('other-project:keep')).toBe('external data');
    expect(session.getSnapshot()).toBeNull();
  } finally {
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  }
});

test.each(['cancelled', 'failed'] as const)(
  'a %s reset keeps the ordinary quota message and does not log in automatically',
  async (outcome) => {
    window.location.hash = '#/login';
    const { storage, session, api, fetcher } = await fixture(false);
    const resetDatabase = vi.fn(async () => {
      throw new Error('Reset failed');
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      render(
        <DemoApp api={api} session={session} resetDatabase={resetDatabase} />
      );
      const roleButton = screen.getByRole('button', {
        name: '취급자',
      });
      fireEvent.click(roleButton);
      await waitFor(() => expect(alertMessages()).toHaveLength(1));
      if (outcome === 'cancelled') {
        const trigger = screen.getByRole('button', { name: l.reset });
        fireEvent.click(trigger);
        const dialog = screen.getByRole('dialog', { name: l.demoReset.title });
        fireEvent.click(within(dialog).getByRole('button', { name: l.cancel }));
        expect(document.activeElement).toBe(trigger);
      } else {
        confirmDemoReset();
      }
      await waitFor(() =>
        expect((roleButton as HTMLButtonElement).disabled).toBe(false)
      );
      expect(resetDatabase).toHaveBeenCalledTimes(
        outcome === 'cancelled' ? 0 : 1
      );
      expect(screen.getByRole('button', { name: l.reset })).toBeTruthy();
      fireEvent.click(roleButton);
      await waitFor(() => {
        const messages = alertMessages();
        expect(messages).toContain(
          '데모 저장 공간이 가득 찼습니다. 데모 초기화를 해 주세요.'
        );
        expect(messages).not.toContain(
          '초기화했지만 저장 공간이 부족합니다. 같은 사이트의 다른 데이터를 확인해 주세요.'
        );
      });
      expect(
        fetcher.mock.calls.filter(([url]) =>
          String(url).endsWith('/auth/login')
        )
      ).toHaveLength(2);
      expect(session.getSnapshot()).toBeNull();
      expect(storage.getItem('other-project:keep')).toBe('external data');
    } finally {
      expect(confirm).not.toHaveBeenCalled();
      confirm.mockRestore();
    }
  }
);

test('a storage-full reset explains the failed reset and clears its warning after a successful login', async () => {
  window.location.hash = '#/settings';
  const { storage, db, session, api } = await fixture(false);
  storage.capacity = Infinity;
  await api.signIn('super@example.com', 'Demo1234!');
  render(
    <DemoApp api={api} session={session} resetDatabase={() => db.reset()} />
  );
  await screen.findByRole('heading', { name: l.settings });
  const before = storage.getItem(DEMO_STORAGE_KEY);
  const accessToken = session.getSnapshot()?.accessToken;
  storage.capacity = 0;
  confirmDemoReset();
  await waitFor(() =>
    expect(alertMessages()).toEqual([
      '저장 공간이 부족해 데모 초기화를 마치지 못했습니다. 같은 사이트의 다른 데이터를 확인해 주세요.',
    ])
  );
  await waitFor(() =>
    expect(
      (
        screen.getByRole('button', {
          name: '데모 초기화',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false)
  );
  expect(storage.getItem(DEMO_STORAGE_KEY)).toBe(before);
  expect(session.getSnapshot()?.accessToken).toBe(accessToken);
  expect(window.location.hash).toBe('#/settings');
  storage.capacity = Infinity;
  fireEvent.click(screen.getByRole('button', { name: '로그아웃' }));
  await screen.findByRole('heading', { name: '로그인' });
  expect(alertMessages()).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '최고관리자' }));
  await screen.findByRole('heading', { name: '대시보드' });
  expect(alertMessages()).toHaveLength(0);
});

test('a completed reset followed by a quota login failure has one recovery notice and clears it on success', async () => {
  window.location.hash = '#/settings';
  const { storage, db, session, api, fetcher } = await fixture(false);
  storage.capacity = Infinity;
  await api.signIn('super@example.com', 'Demo1234!');
  const originalFetch = fetcher.getMockImplementation()!;
  render(
    <DemoApp api={api} session={session} resetDatabase={() => db.reset()} />
  );
  await screen.findByRole('heading', { name: l.settings });
  fetcher.mockImplementation(async (url, options) =>
    String(url).endsWith('/auth/login')
      ? ({
          status: 507,
          ok: false,
          json: async () => ({ error: { code: 'DEMO_STORAGE_FULL' } }),
        } as Response)
      : originalFetch(url, options)
  );
  confirmDemoReset();
  await screen.findByRole('heading', { name: '로그인' });
  await waitFor(() =>
    expect(alertMessages()).toEqual([
      '초기화했지만 저장 공간이 부족합니다. 같은 사이트의 다른 데이터를 확인해 주세요.',
    ])
  );
  expect(session.getSnapshot()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '최고관리자' }));
  await waitFor(() =>
    expect(
      (
        screen.getByRole('button', {
          name: '최고관리자',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false)
  );
  expect(alertMessages()).toHaveLength(1);
  expect(alertMessages()[0]).toContain('초기화했지만');
  fetcher.mockImplementation(originalFetch);
  fireEvent.click(screen.getByRole('button', { name: '최고관리자' }));
  await screen.findByRole('heading', { name: l.settings });
  expect(alertMessages()).toHaveLength(0);
});

test('login reset retry stays open while a previous reset error clears', async () => {
  window.location.hash = '#/settings';
  const { storage, db, session, api, fetcher } = await fixture(false);
  storage.capacity = Infinity;
  await api.signIn('super@example.com', DEMO_PASSWORD);

  const retry = Promise.withResolvers<void>();
  const resetDatabase = vi
    .fn(() => db.reset())
    .mockImplementationOnce(() => db.reset())
    .mockImplementationOnce(async () => {
      await retry.promise;
      await db.reset();
    });
  render(<DemoApp api={api} session={session} resetDatabase={resetDatabase} />);
  await screen.findByRole('heading', { name: l.settings });
  fetcher.mockResolvedValueOnce({
    status: 507,
    ok: false,
    json: async () => ({ error: { code: 'DEMO_STORAGE_FULL' } }),
  } as Response);
  confirmDemoReset();
  await screen.findByText(l.storageFullAfterReset);

  confirmDemoReset();
  expect(alertMessages()).toHaveLength(0);
  const dialog = screen.getByRole('dialog', { name: l.demoReset.title });
  expect(dialog.getAttribute('aria-busy')).toBe('true');
  expect(session.getSnapshot()).toBeNull();

  await act(async () => retry.resolve());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByRole('button', { name: l.reset })).toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText(l.email));
  expect(resetDatabase).toHaveBeenCalledTimes(2);
  expect(session.getSnapshot()).toBeNull();
});
