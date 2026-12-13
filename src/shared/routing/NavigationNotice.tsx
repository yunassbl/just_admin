import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactNode, RefObject } from 'react';
import { useNotify } from '../ui/Toast';

interface Notice {
  path: string;
  message: string;
  kind: 'success' | 'deleted';
}

const Context = createContext<{
  notice: Notice | null;
  publish: (path: string, message: string, kind?: Notice['kind']) => void;
  dismiss: (notice: Notice) => void;
}>({ notice: null, publish: () => undefined, dismiss: () => undefined });

/** A one-time route notice; it never enters the URL or browser storage. */
export function NavigationNoticeProvider({
  scope,
  children,
}: {
  scope: string;
  children: ReactNode;
}) {
  const [notice, setNotice] = useState<Notice | null>(null);
  useLayoutEffect(() => setNotice(null), [scope]);
  const publish = useCallback(
    (path: string, message: string, kind: Notice['kind'] = 'success') => {
      setNotice({ path, message, kind });
    },
    []
  );
  const dismiss = useCallback((target: Notice) => {
    setNotice((current) => (current === target ? null : current));
  }, []);
  const value = useMemo(
    () => ({ notice, publish, dismiss }),
    [notice, publish, dismiss]
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useNavigationNotice() {
  return useContext(Context);
}

export function useArrivalToast(
  path: string,
  heading: RefObject<HTMLHeadingElement | null>,
  paused = false
) {
  const { notice, dismiss } = useNavigationNotice();
  const notify = useNotify();
  useLayoutEffect(() => {
    if (notice?.path !== path || paused) return;
    notify[notice.kind](notice.message);
    heading.current?.focus();
    dismiss(notice);
  }, [dismiss, heading, notice, notify, path, paused]);
}
