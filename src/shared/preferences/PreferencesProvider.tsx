import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';

export const PREFERENCES_STORAGE_KEY = 'just-admin:preferences:v1';
export const PAGE_SIZES = ['20', '50', '100'] as const;

type PageSize = (typeof PAGE_SIZES)[number];
interface Preferences {
  pageSize: PageSize;
  tableDensity: 'standard' | 'compact';
  timeFormat: '12' | '24';
}

const defaults: Preferences = {
  pageSize: '20',
  tableDensity: 'standard',
  timeFormat: '12',
};

function parsePreferences(stored: string | null): Preferences {
  if (!stored) return defaults;
  try {
    const value: Partial<Preferences> | null = JSON.parse(stored);
    if (!value) return defaults;
    return {
      pageSize:
        PAGE_SIZES.find((size) => size === value.pageSize) ?? defaults.pageSize,
      tableDensity:
        value.tableDensity === 'compact' ? 'compact' : defaults.tableDensity,
      timeFormat: value.timeFormat === '24' ? '24' : defaults.timeFormat,
    };
  } catch {
    return defaults;
  }
}

function readPreferences() {
  try {
    return parsePreferences(
      window.localStorage.getItem(PREFERENCES_STORAGE_KEY)
    );
  } catch {
    return defaults;
  }
}

type SetPreference = <K extends keyof Preferences>(
  key: K,
  value: Preferences[K]
) => boolean;
const PreferencesContext = createContext<{
  preferences: Preferences;
  setPreference: SetPreference;
}>({
  preferences: defaults,
  setPreference: () => false,
});

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState(readPreferences);
  const current = useRef(preferences);
  const persistenceFailed = useRef(false);
  const apply = useCallback((next: Preferences) => {
    current.current = next;
    setPreferences(next);
  }, []);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== PREFERENCES_STORAGE_KEY && event.key !== null) return;
      try {
        const storage = window.localStorage;
        if (event.storageArea && event.storageArea !== storage) return;
        // A newer write may have replaced the value in this notification.
        apply(parsePreferences(storage.getItem(PREFERENCES_STORAGE_KEY)));
        persistenceFailed.current = false;
      } catch {
        // Keep the current choice when storage is unavailable.
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [apply]);

  const setPreference: SetPreference = useCallback(
    (key, value) => {
      let next = { ...current.current, [key]: value };
      try {
        const storage = window.localStorage;
        if (!persistenceFailed.current) {
          const latest = parsePreferences(
            storage.getItem(PREFERENCES_STORAGE_KEY)
          );
          next = { ...latest, [key]: value };
        }
        storage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(next));
        persistenceFailed.current = false;
      } catch {
        // Keep the preference in this tab if the browser blocks storage.
        persistenceFailed.current = true;
      }
      apply(next);
      return !persistenceFailed.current;
    },
    [apply]
  );
  const context = useMemo(
    () => ({ preferences, setPreference }),
    [preferences, setPreference]
  );
  return (
    <PreferencesContext.Provider value={context}>
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences() {
  return useContext(PreferencesContext);
}
