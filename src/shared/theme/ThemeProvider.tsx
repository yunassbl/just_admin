import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { getThemeStore } from './themeStore';
import type { ThemeSnapshot, ThemeStore } from './themeStore';

interface ThemeContextValue extends ThemeSnapshot {
  setPreference: ThemeStore['setPreference'];
}
const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export function ThemeProvider({
  store,
  children,
}: {
  store?: ThemeStore;
  children: ReactNode;
}) {
  const activeStore = store ?? getThemeStore();
  const [snapshot, setSnapshot] = useState(activeStore.getSnapshot);
  useLayoutEffect(() => {
    const update = () => setSnapshot(activeStore.getSnapshot());
    const unsubscribe = activeStore.subscribe(update);
    update();
    return unsubscribe;
  }, [activeStore]);
  const value = useMemo(
    () => ({ ...snapshot, setPreference: activeStore.setPreference }),
    [snapshot, activeStore]
  );
  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('ThemeProvider가 필요합니다.');
  return value;
}
