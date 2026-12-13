import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { labels as l } from '../../config/labels';
import './toast.css';

type Kind = 'success' | 'deleted' | 'error';

interface Toast {
  kind: Kind;
  message: string;
  operation?: string;
  route: string;
  scope: string;
  serial: number;
  announced: boolean;
}

const duration = 5000;
const Context = createContext({
  success: (_message: string, _operation?: string) => {},
  deleted: (_message: string, _operation?: string) => {},
  error: (_message: string, _operation?: string) => {},
  replace: (_operation: string, _kind: Kind, _message: string) => {},
  clear: (_operation: string) => {},
  block: () => () => {},
});

export function useNotify() {
  return useContext(Context);
}

export function focusPageHeading(): boolean {
  const heading =
    document.querySelector<HTMLElement>('main h1, .ja-password h1') ??
    document.querySelector<HTMLElement>('h1');
  if (!heading || heading.closest('[hidden],[inert]')) return false;
  if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
  heading.focus();
  return document.activeElement === heading;
}

function toastKey({ kind, message }: Toast) {
  return `${kind}:${message}`;
}

export function ToastProvider({
  children,
  route = '',
  scope = '',
}: {
  children: ReactNode;
  route?: string;
  scope?: string;
}) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [blocking, setBlocking] = useState(0);
  const serial = useRef(0);
  const blocked = blocking > 0;
  const environment = useRef({ route, scope, blocked });
  environment.current = { route, scope, blocked };
  const dismiss = useCallback((serial: number) => {
    setToasts((current) => current.filter((toast) => toast.serial !== serial));
  }, []);
  const block = useCallback(() => {
    setBlocking((count) => count + 1);
    return () => setBlocking((count) => count - 1);
  }, []);
  const visible = toasts.filter(
    (toast) =>
      toast.scope === scope && (toast.kind !== 'error' || toast.route === route)
  );
  useLayoutEffect(() => {
    setToasts((current) =>
      current.filter(
        (toast) =>
          toast.scope === scope &&
          (toast.kind !== 'error' || toast.route === route)
      )
    );
  }, [scope, route]);
  useLayoutEffect(() => {
    if (blocked) return;
    setToasts((current) =>
      current.some((toast) => !toast.announced)
        ? current.map((toast) =>
            toast.announced ? toast : { ...toast, announced: true }
          )
        : current
    );
  }, [blocked]);
  const notify = useMemo(() => {
    const publish = (
      kind: Kind,
      message: string,
      operation?: string,
      replace = false
    ) => {
      const latest = environment.current;
      if (!message || latest.scope !== scope || latest.route !== route) return;
      const next = {
        kind,
        message,
        operation,
        scope,
        route,
        serial: ++serial.current,
        announced: !latest.blocked,
      };
      setToasts((previous) =>
        [
          next,
          ...previous.filter(
            (toast) =>
              toast.scope === scope &&
              (toast.kind !== 'error' || toast.route === route) &&
              toastKey(toast) !== toastKey(next) &&
              !(
                operation &&
                toast.operation === operation &&
                (replace || toast.kind === 'error')
              )
          ),
        ].slice(0, 3)
      );
    };
    return {
      success: (message: string, operation?: string) =>
        publish('success', message, operation),
      deleted: (message: string, operation?: string) =>
        publish('deleted', message, operation),
      error: (message: string, operation?: string) =>
        publish('error', message, operation),
      replace: (operation: string, kind: Kind, message: string) =>
        publish(kind, message, operation, true),
      clear: (operation: string) => {
        setToasts((current) =>
          current.filter(
            (toast) =>
              toast.kind !== 'error' ||
              toast.operation !== operation ||
              toast.route !== route ||
              toast.scope !== scope
          )
        );
      },
      block,
    };
  }, [block, route, scope]);

  return (
    <Context.Provider value={notify}>
      {children}
      <div className="ja-toast-stack" inert={blocked}>
        {visible.map((toast) => (
          <ToastCard
            key={toastKey(toast)}
            toast={toast}
            paused={blocked}
            dismiss={dismiss}
          />
        ))}
      </div>
      <div
        className="ja-sr-only"
        role="status"
        aria-relevant="additions text"
        aria-atomic="false"
        data-toast-announcer="success"
      >
        {visible
          .filter((toast) => toast.kind !== 'error' && toast.announced)
          .map((toast) => (
            <ToastMessage key={toast.serial} message={toast.message} />
          ))}
      </div>
      <div
        className="ja-sr-only"
        role="alert"
        aria-relevant="additions text"
        aria-atomic="false"
        data-toast-announcer="error"
      >
        {visible
          .filter((toast) => toast.kind === 'error' && toast.announced)
          .map((toast) => (
            <ToastMessage key={toast.serial} message={toast.message} />
          ))}
      </div>
    </Context.Provider>
  );
}

function ToastCard({
  toast,
  paused,
  dismiss,
}: {
  toast: Toast;
  paused: boolean;
  dismiss: (serial: number) => void;
}) {
  const { kind, message, serial } = toast;
  const messageId = useId();
  const card = useRef<HTMLDivElement>(null);
  const remaining = useRef({ serial, time: duration });
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (remaining.current.serial !== serial)
      remaining.current = { serial, time: duration };
    if (kind === 'error' || paused || hovered || focused) return;
    const timer = remaining.current;
    const start = Date.now();
    const id = window.setTimeout(() => dismiss(serial), timer.time);
    return () => {
      window.clearTimeout(id);
      timer.time = Math.max(0, timer.time - (Date.now() - start));
    };
  }, [dismiss, focused, hovered, kind, paused, serial]);
  useLayoutEffect(() => {
    const node = card.current;
    return () => {
      if (!node?.contains(document.activeElement)) return;
      queueMicrotask(() => {
        if (document.activeElement === document.body) focusPageHeading();
      });
    };
  }, []);

  return (
    <div
      ref={card}
      className="ja-toast"
      data-kind={kind}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setFocused(false);
      }}
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        {kind === 'deleted' ? (
          <path d="M3.5 5h13m-9-2h5m2.5 2-.8 11H5.8L5 5m3 3v5m4-5v5" />
        ) : (
          <>
            <circle cx="10" cy="10" r="8" />
            {kind === 'success' ? (
              <path d="m6.5 10 2 2 5-5" />
            ) : (
              <path d="M10 6v5m0 2.5v.5" />
            )}
          </>
        )}
      </svg>
      <p id={messageId} aria-hidden="true">
        <ToastMessage message={message} />
      </p>
      <button
        className="ja-toast-close"
        type="button"
        aria-label={l.dismissNotice}
        aria-describedby={messageId}
        onClick={() => dismiss(serial)}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}

function ToastMessage({ message }: { message: string }) {
  return (
    <span className="ja-toast-message">
      {message.split('\n').map((line, index) => (
        <span key={index}>{line}</span>
      ))}
    </span>
  );
}
