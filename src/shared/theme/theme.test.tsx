import { vi } from 'vitest';
import { useEffect, useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { runInNewContext } from 'vm';
import { labels as l } from '../../config/labels';
import { SettingsPage } from '../../features/settings/SettingsPage';
import { toastAnnouncer } from '../../test/toastAnnouncer';
import { Modal } from '../ui/Modal';
import { ToastProvider } from '../ui/Toast';
import { ThemeProvider, useTheme } from './ThemeProvider';
import {
  createThemeStore,
  DARK_THEME_QUERY,
  getThemeStore,
  THEME_STORAGE_KEY,
} from './themeStore';
import type { ThemeStore } from './themeStore';

interface EnvironmentOptions {
  stored?: string | null;
  dark?: boolean;
  legacy?: boolean;
  blocked?: 'access' | 'read' | 'write';
  media?: 'missing' | 'throws';
  modernThrows?: boolean;
}
function environment(options: EnvironmentOptions = {}) {
  let dark = options.dark ?? false;
  const values = new Map<string, string>();
  if (options.stored != null) values.set(THEME_STORAGE_KEY, options.stored);
  const storage = {
    getItem: vi.fn((key: string) => {
      if (options.blocked === 'read') throw new Error('blocked read');
      return values.get(key) ?? null;
    }),
    setItem: vi.fn((key: string, value: string) => {
      if (options.blocked === 'write') throw new Error('quota');
      values.set(key, value);
    }),
  };
  const mediaListeners = new Set<() => void>();
  const storageListeners = new Set<(event: StorageEvent) => void>();
  const addListener = vi.fn((listener: () => void) => {
    mediaListeners.add(listener);
  });
  const removeListener = vi.fn((listener: () => void) => {
    mediaListeners.delete(listener);
  });
  const media = {
    get matches() {
      return dark;
    },
    media: DARK_THEME_QUERY,
    addEventListener: options.legacy
      ? undefined
      : vi.fn((_type: string, listener: () => void) => {
          if (options.modernThrows) throw new Error('partial EventTarget');
          mediaListeners.add(listener);
        }),
    removeEventListener: options.legacy
      ? undefined
      : vi.fn((_type: string, listener: () => void) => {
          mediaListeners.delete(listener);
        }),
    addListener,
    removeListener,
  };
  const browser = {
    document,
    get localStorage() {
      if (options.blocked === 'access') throw new Error('SecurityError');
      return storage;
    },
    matchMedia:
      options.media === 'missing'
        ? undefined
        : vi.fn((_query: string) => {
            if (options.media === 'throws')
              throw new Error('unavailable media');
            return media;
          }),
    addEventListener: vi.fn(
      (type: string, listener: (event: StorageEvent) => void) => {
        if (type === 'storage') storageListeners.add(listener);
      }
    ),
    removeEventListener: vi.fn(
      (type: string, listener: (event: StorageEvent) => void) => {
        if (type === 'storage') storageListeners.delete(listener);
      }
    ),
  } as unknown as Window;
  return {
    browser,
    media,
    storage,
    values,
    mediaListeners,
    storageListeners,
    system(next: boolean) {
      dark = next;
      mediaListeners.forEach((listener) => listener());
    },
    storageEvent(
      key: string | null,
      newValue: string | null,
      storageArea: Storage | null = null
    ) {
      const event = { key, newValue, storageArea } as StorageEvent;
      storageListeners.forEach((listener) => listener(event));
    },
  };
}
let stores: ThemeStore[] = [];
function fixture(options: EnvironmentOptions = {}) {
  const env = environment(options);
  const store = createThemeStore(env.browser);
  stores.push(store);
  return { ...env, store };
}
function Probe() {
  const theme = useTheme();
  return (
    <output aria-label="현재 테마">
      {theme.preference}/{theme.resolved}
    </output>
  );
}
function Draft({ onMount }: { onMount: () => void }) {
  const [value, setValue] = useState('');
  useEffect(onMount, [onMount]);
  return (
    <input
      aria-label="초안"
      value={value}
      onChange={(event) => setValue(event.target.value)}
    />
  );
}
const bootScript = readFileSync(
  resolve(process.cwd(), 'public/theme-init.js'),
  'utf8'
);

beforeEach(() => {
  stores = [];
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.colorScheme = '';
});
afterEach(() => {
  stores.forEach((store) => store.dispose());
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.colorScheme = '';
  vi.restoreAllMocks();
});

test.each([false, true])(
  'missing preference defaults to system with OS dark=%s before subscribers mount',
  (dark) => {
    const page = fixture({ dark });
    expect(page.store.getSnapshot()).toEqual({
      preference: 'system',
      resolved: dark ? 'dark' : 'light',
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe(
      dark ? 'dark' : 'light'
    );
    expect(document.documentElement.style.colorScheme).toBe(
      dark ? 'dark' : 'light'
    );
    expect(page.storage.setItem).not.toHaveBeenCalled();
  }
);

test.each(['light', 'dark', 'system'] as const)(
  'an explicit %s choice persists and is restored by a new store',
  (preference) => {
    const page = fixture({ dark: true });
    page.store.setPreference(preference);
    expect(page.storage.setItem).toHaveBeenCalledWith(
      THEME_STORAGE_KEY,
      preference
    );
    expect(page.values.get(THEME_STORAGE_KEY)).toBe(preference);
    page.store.dispose();
    const restored = createThemeStore(page.browser);
    stores.push(restored);
    expect(restored.getSnapshot()).toEqual({
      preference,
      resolved: preference === 'system' ? 'dark' : preference,
    });
  }
);

test('only system follows live OS changes and switching back to system uses the current OS', () => {
  const page = fixture();
  const changed = vi.fn();
  page.store.subscribe(changed);
  page.system(true);
  expect(page.store.getSnapshot()).toEqual({
    preference: 'system',
    resolved: 'dark',
  });
  page.store.setPreference('light');
  const explicit = page.store.getSnapshot();
  const notifications = changed.mock.calls.length;
  page.system(false);
  page.system(true);
  expect(page.store.getSnapshot()).toBe(explicit);
  expect(changed).toHaveBeenCalledTimes(notifications);
  expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  page.store.setPreference('system');
  expect(page.store.getSnapshot()).toEqual({
    preference: 'system',
    resolved: 'dark',
  });
});

test.each(['sepia', 'DARK', '"dark"', '', '{"theme":"dark"}'])(
  'invalid stored value %s safely resolves as system without rewriting storage',
  (stored) => {
    const page = fixture({ stored, dark: true });
    expect(page.store.getSnapshot()).toEqual({
      preference: 'system',
      resolved: 'dark',
    });
    expect(page.storage.setItem).not.toHaveBeenCalled();
  }
);

test.each(['access', 'read', 'write'] as const)(
  'blocked %s storage does not prevent an in-memory theme choice',
  (blocked) => {
    const page = fixture({ blocked, dark: true });
    expect(() => page.store.setPreference('light')).not.toThrow();
    expect(page.store.getSnapshot()).toEqual({
      preference: 'light',
      resolved: 'light',
    });
    expect(document.documentElement.style.colorScheme).toBe('light');
    page.system(false);
    page.system(true);
    expect(page.store.getSnapshot().preference).toBe('light');
  }
);

test.each(['missing', 'throws'] as const)(
  'a %s matchMedia implementation falls back to light and still permits explicit dark',
  (media) => {
    const page = fixture({ media, dark: true });
    expect(page.store.getSnapshot()).toEqual({
      preference: 'system',
      resolved: 'light',
    });
    page.store.setPreference('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  }
);

test('cross-tab preference changes update the document without writing them back', () => {
  const page = fixture({ dark: true });
  page.storageEvent(THEME_STORAGE_KEY, 'light');
  expect(page.store.getSnapshot()).toEqual({
    preference: 'light',
    resolved: 'light',
  });
  page.storageEvent(THEME_STORAGE_KEY, 'dark');
  expect(page.store.getSnapshot()).toEqual({
    preference: 'dark',
    resolved: 'dark',
  });
  page.storageEvent(THEME_STORAGE_KEY, null);
  expect(page.store.getSnapshot()).toEqual({
    preference: 'system',
    resolved: 'dark',
  });
  page.storageEvent(THEME_STORAGE_KEY, 'invalid');
  expect(page.store.getSnapshot().preference).toBe('system');
  page.storageEvent(null, null);
  expect(page.store.getSnapshot().preference).toBe('system');
  expect(page.storage.setItem).not.toHaveBeenCalled();
});

test('unrelated demo resets and session-storage events cannot change the preference', () => {
  const page = fixture({ stored: 'dark' });
  const snapshot = page.store.getSnapshot();
  page.storageEvent('just-admin:demo:v1', null);
  page.storageEvent('just-admin:session:v1', null);
  page.storageEvent(THEME_STORAGE_KEY, 'light', window.sessionStorage);
  expect(page.store.getSnapshot()).toBe(snapshot);
  expect(page.values.get(THEME_STORAGE_KEY)).toBe('dark');
});

test.each([{ legacy: false }, { legacy: true }, { modernThrows: true }])(
  'media and storage listeners clean up with %o',
  (options) => {
    const page = fixture(options);
    expect(page.mediaListeners.size).toBe(1);
    expect(page.storageListeners.size).toBe(1);
    const snapshot = page.store.getSnapshot();
    page.store.dispose();
    page.store.dispose();
    expect(page.mediaListeners.size).toBe(0);
    expect(page.storageListeners.size).toBe(0);
    page.system(true);
    page.storageEvent(THEME_STORAGE_KEY, 'dark');
    expect(page.store.getSnapshot()).toBe(snapshot);
  }
);

test('early bootstrap and React share one document store and one pair of listeners', () => {
  const page = environment();
  const first = getThemeStore(page.browser);
  stores.push(first);
  expect(getThemeStore(page.browser)).toBe(first);
  expect(page.browser.matchMedia).toHaveBeenCalledTimes(1);
  expect(page.mediaListeners.size).toBe(1);
  expect(page.storageListeners.size).toBe(1);
  first.dispose();
  const second = getThemeStore(page.browser);
  stores.push(second);
  expect(second).not.toBe(first);
  expect(page.mediaListeners.size).toBe(1);
});

test('unsubscribing a consumer leaves early-document OS tracking active', () => {
  const page = fixture();
  const notify = vi.fn();
  const unsubscribe = page.store.subscribe(notify);
  unsubscribe();
  page.system(true);
  expect(notify).not.toHaveBeenCalled();
  expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
});

test.each([
  { dark: false },
  { dark: true },
  { stored: 'light', dark: true },
  { stored: 'dark', dark: false },
  { stored: 'system', dark: true },
  { stored: 'invalid', dark: true },
  { stored: '"dark"', dark: true },
  { blocked: 'access' as const, dark: true },
  { blocked: 'read' as const, dark: true },
  { media: 'missing' as const },
  { media: 'throws' as const },
])('head bootstrap and runtime store resolve identically for %o', (options) => {
  const page = environment(options);
  runInNewContext(bootScript, { window: page.browser, document });
  const initial = {
    theme: document.documentElement.getAttribute('data-theme'),
    scheme: document.documentElement.style.colorScheme,
  };
  const store = createThemeStore(page.browser);
  stores.push(store);
  expect(initial).toEqual({
    theme: store.getSnapshot().resolved,
    scheme: store.getSnapshot().resolved,
  });
  expect(page.storage.setItem).not.toHaveBeenCalled();
});

test('a theme radio changes preference without losing focus or remounting a draft', () => {
  const page = fixture();
  const mounted = vi.fn();
  render(
    <ThemeProvider store={page.store}>
      <SettingsPage />
      <Probe />
      <Draft onMount={mounted} />
    </ThemeProvider>,
    { wrapper: ToastProvider }
  );
  const dark = screen.getByRole('radio', { name: '다크' }) as HTMLInputElement;
  const draft = screen.getByLabelText('초안');
  fireEvent.change(draft, { target: { value: '작성 중인 입력' } });
  dark.focus();
  expect(dark.type).toBe('radio');
  expect(dark.checked).toBe(false);
  fireEvent.click(dark);
  expect(document.activeElement).toBe(dark);
  expect(screen.getByRole('radio', { name: '다크', checked: true })).toBe(dark);
  expect(screen.getByLabelText('현재 테마').textContent).toBe('dark/dark');
  expect(screen.getByLabelText('초안')).toBe(draft);
  expect((draft as HTMLInputElement).value).toBe('작성 중인 입력');
  expect(mounted).toHaveBeenCalledTimes(1);
  expect(page.values.get(THEME_STORAGE_KEY)).toBe('dark');
  expect(
    toastAnnouncer('success').getByText(l.settingsPage.saved)
  ).toBeTruthy();
});

test('provider reflects OS and cross-tab changes while system remains the selected preference', () => {
  const page = fixture();
  render(
    <ThemeProvider store={page.store}>
      <SettingsPage />
      <Probe />
    </ThemeProvider>,
    { wrapper: ToastProvider }
  );
  act(() => page.system(true));
  expect(
    screen.getByRole('radio', { name: '시스템', checked: true })
  ).toBeTruthy();
  expect(screen.getByLabelText('현재 테마').textContent).toBe('system/dark');
  act(() => page.storageEvent(THEME_STORAGE_KEY, 'light'));
  expect(
    screen.getByRole('radio', { name: '라이트', checked: true })
  ).toBeTruthy();
  expect(screen.getByLabelText('현재 테마').textContent).toBe('light/light');
  act(() => page.system(true));
  expect(screen.getByLabelText('현재 테마').textContent).toBe('light/light');
  expect(screen.queryByRole('button', { name: l.dismissNotice })).toBeNull();
});

test.each(['access', 'write'] as const)(
  'a theme choice still applies and reports a %s storage failure',
  (blocked) => {
    const page = fixture({ blocked });
    render(
      <ThemeProvider store={page.store}>
        <SettingsPage />
      </ThemeProvider>,
      { wrapper: ToastProvider }
    );
    fireEvent.click(screen.getByRole('radio', { name: '다크' }));
    expect(
      screen.getByRole('radio', { name: '다크', checked: true })
    ).toBeTruthy();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(
      toastAnnouncer('error').getByText(l.settingsPage.storageFailed)
    ).toBeTruthy();
    expect(
      toastAnnouncer('success').queryByText(l.settingsPage.saved)
    ).toBeNull();
  }
);

test('theme changes reach a body portal while preserving the modal and its field state', () => {
  const page = fixture();
  const mounted = vi.fn();
  render(
    <ThemeProvider store={page.store}>
      <Modal title="테마 모달" onClose={() => undefined}>
        <Probe />
        <Draft onMount={mounted} />
      </Modal>
    </ThemeProvider>
  );
  const dialog = screen.getByRole('dialog');
  const input = screen.getByLabelText('초안');
  fireEvent.change(input, { target: { value: '유지할 초안' } });
  expect(dialog.parentElement?.parentElement).toBe(document.body);
  act(() => page.system(true));
  expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(screen.getByLabelText('현재 테마').textContent).toBe('system/dark');
  expect((input as HTMLInputElement).value).toBe('유지할 초안');
  expect(mounted).toHaveBeenCalledTimes(1);
});

test('provider unmount releases React subscriptions without disabling document-level updates', () => {
  const page = fixture();
  const subscribe = vi.spyOn(page.store, 'subscribe');
  const rendered = render(
    <ThemeProvider store={page.store}>
      <Probe />
    </ThemeProvider>
  );
  expect(subscribe).toHaveBeenCalledTimes(1);
  rendered.unmount();
  expect(() => page.system(true)).not.toThrow();
  expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  expect(page.mediaListeners.size).toBe(1);
});

test('settings groups three native radio choices with one current preference', () => {
  const page = fixture();
  render(
    <ThemeProvider store={page.store}>
      <SettingsPage />
    </ThemeProvider>
  );
  const group = screen.getByRole('group', { name: '테마' });
  const radios = Array.from(group.querySelectorAll('input[type="radio"]'));
  expect(radios.map((radio) => radio.getAttribute('value'))).toEqual([
    'system',
    'light',
    'dark',
  ]);
  expect(new Set(radios.map((radio) => radio.getAttribute('name'))).size).toBe(
    1
  );
  expect(within(group).getAllByRole('radio', { checked: true })).toEqual([
    within(group).getByRole('radio', { name: '시스템' }),
  ]);
  expect(screen.queryByRole('button', { name: '저장' })).toBeNull();
});
