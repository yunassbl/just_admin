export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export interface ThemeSnapshot {
  readonly preference: ThemePreference;
  readonly resolved: ResolvedTheme;
}
export interface ThemeStore {
  getSnapshot: () => ThemeSnapshot;
  setPreference: (preference: ThemePreference) => boolean;
  subscribe: (listener: () => void) => () => void;
  dispose: () => void;
}

export const THEME_STORAGE_KEY = 'just-admin:theme:v1';
export const DARK_THEME_QUERY = '(prefers-color-scheme: dark)';

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

function storedPreference(value: unknown): ThemePreference {
  return isThemePreference(value) ? value : 'system';
}

/** One store belongs to one document, including the time before React mounts. */
export function createThemeStore(browser: Window = window): ThemeStore {
  let storage: Storage | undefined;
  let preference: ThemePreference = 'system';
  try {
    storage = browser.localStorage;
    preference = storedPreference(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    // Theme persistence is optional, like the sidebar preference.
  }
  let media: MediaQueryList | undefined;
  try {
    media = browser.matchMedia?.(DARK_THEME_QUERY);
  } catch {
    // A browser without this media query uses the light system fallback.
  }
  const resolve = (next: ThemePreference): ResolvedTheme =>
    next === 'system' ? (media?.matches ? 'dark' : 'light') : next;
  let snapshot: ThemeSnapshot = { preference, resolved: resolve(preference) };
  const listeners = new Set<() => void>();
  let disposed = false;
  const apply = (next: ThemePreference) => {
    if (disposed) return;
    const resolved = resolve(next);
    const changed =
      snapshot.preference !== next || snapshot.resolved !== resolved;
    snapshot = changed ? { preference: next, resolved } : snapshot;
    browser.document.documentElement.setAttribute('data-theme', resolved);
    browser.document.documentElement.style.colorScheme = resolved;
    if (changed) listeners.forEach((listener) => listener());
  };
  apply(preference);

  const onSystemChange = () => {
    if (snapshot.preference === 'system') apply('system');
  };
  let removeMediaListener: () => void = () => undefined;
  if (media) {
    const query = media;
    if (typeof query.addEventListener === 'function') {
      try {
        query.addEventListener('change', onSystemChange);
        removeMediaListener = () =>
          query.removeEventListener('change', onSystemChange);
      } catch {
        // Legacy engines can expose a partial EventTarget implementation.
        if (typeof query.addListener === 'function') {
          query.addListener(onSystemChange);
          removeMediaListener = () => query.removeListener(onSystemChange);
        }
      }
    } else if (typeof query.addListener === 'function') {
      query.addListener(onSystemChange);
      removeMediaListener = () => query.removeListener(onSystemChange);
    }
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
    if (event.storageArea && event.storageArea !== storage) return;
    apply(storedPreference(event.key === null ? null : event.newValue));
  };
  browser.addEventListener('storage', onStorage);

  return {
    getSnapshot: () => snapshot,
    setPreference: (next) => {
      if (disposed || !isThemePreference(next)) return false;
      apply(next);
      if (!storage) return false;
      try {
        storage.setItem(THEME_STORAGE_KEY, next);
        return true;
      } catch {
        // Keep the user's choice for this document even when storage is full.
        return false;
      }
    },
    subscribe: (listener) => {
      if (disposed) return () => undefined;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      removeMediaListener();
      browser.removeEventListener('storage', onStorage);
      listeners.clear();
    },
  };
}

const stores = new WeakMap<Window, ThemeStore>();

/** Shared by early bootstrap and the React provider; never keyed by a session. */
export function getThemeStore(browser: Window = window): ThemeStore {
  const existing = stores.get(browser);
  if (existing) return existing;
  const store = createThemeStore(browser);
  const dispose = store.dispose;
  store.dispose = () => {
    dispose();
    if (stores.get(browser) === store) stores.delete(browser);
  };
  stores.set(browser, store);
  return store;
}
