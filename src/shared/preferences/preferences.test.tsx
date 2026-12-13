import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { PublicApiClient } from '../../api/client';
import type { SessionUser } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { ItemListPage } from '../../features/items/ItemListPage';
import { SettingsPage } from '../../features/settings/SettingsPage';
import { createTestRouter, TestRouter } from '../../test/TestRouter';
import { toastAnnouncer } from '../../test/toastAnnouncer';
import { ThemeProvider } from '../theme/ThemeProvider';
import { ToastProvider } from '../ui/Toast';
import { useDate } from '../ui/format';
import {
  PREFERENCES_STORAGE_KEY,
  PreferencesProvider,
} from './PreferencesProvider';

const snapshot = {
  pageSize: '50',
  tableDensity: 'compact',
  timeFormat: '24',
};
const sampleTime = '2026-11-11T10:04:05Z';
const settings = l.settingsPage;

function ClockSample() {
  const date = useDate();
  return <time dateTime={sampleTime}>{date(sampleTime)}</time>;
}

function openSettings() {
  return render(
    <PreferencesProvider>
      <ThemeProvider>
        <SettingsPage />
        <ClockSample />
      </ThemeProvider>
    </PreferencesProvider>,
    { wrapper: ToastProvider }
  );
}

function radio(name: string) {
  return screen.getByRole<HTMLInputElement>('radio', { name });
}

function notifyStorage(newValue: string | null) {
  act(() =>
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: PREFERENCES_STORAGE_KEY,
        newValue,
        storageArea: localStorage,
      })
    )
  );
}

afterEach(() => localStorage.removeItem(PREFERENCES_STORAGE_KEY));

test('settings radios update time formatting and survive a fresh mount', () => {
  const page = openSettings();
  expect(radio(settings.pageSizeOption('20')).checked).toBe(true);
  expect(radio(settings.standard).checked).toBe(true);
  expect(radio(settings.hour12).checked).toBe(true);
  expect(
    screen.getByText(/오전|오후/, { selector: 'time' }).getAttribute('datetime')
  ).toBe(sampleTime);

  fireEvent.click(radio(settings.pageSizeOption('50')));
  const notice = toastAnnouncer('success').getByText(settings.saved);
  fireEvent.click(radio(settings.pageSizeOption('50')));
  expect(toastAnnouncer('success').getByText(settings.saved)).toBe(notice);
  fireEvent.click(radio(settings.compact));
  fireEvent.click(radio(settings.hour24));
  expect(screen.getAllByRole('button', { name: l.dismissNotice })).toHaveLength(
    1
  );

  expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).toBe(
    JSON.stringify(snapshot)
  );
  page.unmount();
  openSettings();
  expect(radio(settings.pageSizeOption('50')).checked).toBe(true);
  expect(radio(settings.compact).checked).toBe(true);
  expect(radio(settings.hour24).checked).toBe(true);
  expect(screen.queryByRole('button', { name: l.dismissNotice })).toBeNull();
  const localTime = new Date(sampleTime);
  const clock = [
    localTime.getHours(),
    localTime.getMinutes(),
    localTime.getSeconds(),
  ]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
  const time = screen.getByText(new RegExp(clock), { selector: 'time' });
  expect(time.getAttribute('datetime')).toBe(sampleTime);
  expect(time.textContent).not.toMatch(/오전|오후/);
});

test('cross-tab notifications use the latest value and a local edit retains the other settings', () => {
  openSettings();
  const stored = JSON.stringify(snapshot);
  localStorage.setItem(PREFERENCES_STORAGE_KEY, stored);
  fireEvent.click(radio(settings.pageSizeOption('100')));
  const after = JSON.stringify({ ...snapshot, pageSize: '100' });
  expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).toBe(after);
  notifyStorage(stored);
  expect(radio(settings.pageSizeOption('100')).checked).toBe(true);
  expect(radio(settings.compact).checked).toBe(true);
  expect(radio(settings.hour24).checked).toBe(true);
  const saved = toastAnnouncer('success').getByText(settings.saved);
  localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  notifyStorage(null);
  expect(radio(settings.pageSizeOption('20')).checked).toBe(true);
  expect(radio(settings.standard).checked).toBe(true);
  expect(radio(settings.hour12).checked).toBe(true);
  expect(toastAnnouncer('success').getByText(settings.saved)).toBe(saved);
});

test('a failed settings write keeps the selection and replaces the earlier toast', () => {
  openSettings();
  fireEvent.click(radio(settings.pageSizeOption('50')));
  const write = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementationOnce(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
  try {
    fireEvent.click(radio(settings.compact));
    expect(radio(settings.compact).checked).toBe(true);
    expect(
      toastAnnouncer('error').getByText(settings.storageFailed)
    ).toBeTruthy();
    expect(toastAnnouncer('success').queryByText(settings.saved)).toBeNull();
    expect(
      screen.getAllByRole('button', { name: l.dismissNotice })
    ).toHaveLength(1);
  } finally {
    write.mockRestore();
  }
  fireEvent.click(radio(settings.hour24));
  expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).toBe(
    JSON.stringify(snapshot)
  );
  expect(
    toastAnnouncer('error').queryByText(settings.storageFailed)
  ).toBeNull();
  expect(toastAnnouncer('success').getByText(settings.saved)).toBeTruthy();
});

test('choosing a size writes the list URL and reset restores the browser default', async () => {
  localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(snapshot));
  const user: SessionUser = {
    id: 1,
    email: 'admin@example.com',
    name: '관리자',
    role: 'super',
    status: 'active',
    mustChangePassword: false,
    lastLoginAt: null,
  };
  const get = vi.fn(async (path: string) => {
    const url = new URL(path, 'http://localhost');
    const limit = Number(url.searchParams.get('limit') ?? 20);
    return {
      data: [],
      pagination: { page: 1, total: 0, pages: 1, limit },
      summary: {
        total: 0,
        byStatus: { active: 0, pending: 0, paused: 0, closed: 0 },
      },
    };
  });
  const api = { get } as unknown as PublicApiClient;
  const router = createTestRouter(['/items']);
  render(
    <PreferencesProvider>
      <TestRouter router={router}>
        <ItemListPage api={api} user={user} />
      </TestRouter>
    </PreferencesProvider>
  );
  const pageSize = () =>
    screen.findByRole<HTMLSelectElement>('combobox', {
      name: l.itemList.perPage,
    });
  expect((await pageSize()).value).toBe('50');
  expect(router.state.location.search).toBe('');
  expect(get).toHaveBeenCalledWith('/items?limit=50');

  fireEvent.change(await pageSize(), { target: { value: '20' } });
  await waitFor(() => expect(router.state.location.search).toBe('?limit=20'));
  expect((await pageSize()).value).toBe('20');
  expect(get).toHaveBeenCalledWith('/items?limit=20');
  expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).toBe(
    JSON.stringify(snapshot)
  );

  const otherTab = JSON.stringify({ ...snapshot, pageSize: '100' });
  localStorage.setItem(PREFERENCES_STORAGE_KEY, otherTab);
  notifyStorage(otherTab);
  expect((await pageSize()).value).toBe('20');
  expect(get).not.toHaveBeenCalledWith('/items?limit=100');

  fireEvent.click(screen.getByRole('button', { name: l.itemList.reset }));
  expect((await pageSize()).value).toBe('100');
  expect(router.state.location.search).toBe('');
  expect(get).toHaveBeenCalledWith('/items?limit=100');
});
