import { useEffect, useState } from 'react';
import {
  createBrowserRouter,
  createHashRouter,
  matchPath,
  Navigate,
  useLocation,
  useNavigate,
  useRouteError,
} from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { labels as l } from '../config/labels';
import { Login } from '../features/login/LoginPage';
import { internalRedirect } from '../shared/routing/internalRedirect';
import { errorText, quiet } from '../shared/ui/feedback';
import type { AppProps } from './types';
import { DocumentTitle } from './DocumentTitle';
import { ProtectedApp } from './ProtectedApp';
import { ReadPauseContext } from '../shared/ui/ReadPauseContext';
import { PreferencesProvider } from '../shared/preferences/PreferencesProvider';
import { ThemeProvider } from '../shared/theme/ThemeProvider';
import { ToastProvider } from '../shared/ui/Toast';
import '../styles/fonts.css';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/components.css';
import '../styles/forms.css';

function RouteError(): never {
  // Let the bootstrap boundary display the existing startup recovery screen.
  throw useRouteError();
}

export function createAppRouter(props: AppProps) {
  const routes = [
    {
      path: '*',
      element: <AppContent {...props} />,
      errorElement: <RouteError />,
    },
  ];
  return props.runtime?.router === 'browser'
    ? createBrowserRouter(routes, { basename: props.runtime.routerBasename })
    : createHashRouter(routes);
}

export function App({
  router,
}: {
  router: ReturnType<typeof createAppRouter>;
}) {
  useEffect(() => () => router.dispose(), [router]);
  return (
    <ThemeProvider>
      <PreferencesProvider>
        <RouterProvider router={router} useTransitions={false} />
      </PreferencesProvider>
    </ThemeProvider>
  );
}

function AppContent({ api, session, demo }: AppProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const isLogin = Boolean(matchPath('/login', location.pathname));
  const signingOut = isLogin && location.state?.signOut === true;
  const [snapshot, setSnapshot] = useState(session.getSnapshot());
  const [checking, setChecking] = useState(Boolean(snapshot));
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState('');
  const [resetCompleted, setResetCompleted] = useState(false);
  const reset = async () => {
    if (!demo || resetBusy) return false;
    const previous = session.getSnapshot();
    const epoch = session.getEpoch();
    setResetBusy(true);
    setResetError('');
    let prepared = false;
    const prepare = async () => {
      await demo.resetDatabase();
      prepared = true;
      setResetCompleted(true);
    };
    try {
      if (!previous) {
        await prepare();
        return session.getEpoch() === epoch;
      }
      const account = demo.accounts.find(
        (entry) => entry.role === previous.user.role
      );
      if (!account) throw new Error('데모 역할을 확인해 주세요.');
      await api.signIn(account.email, demo.password, {
        prepare,
      });
      return true;
    } catch (reason) {
      if (!quiet(reason))
        setResetError(
          reason &&
            typeof reason === 'object' &&
            'code' in reason &&
            reason.code === 'DEMO_STORAGE_FULL'
            ? prepared
              ? l.storageFullAfterReset
              : l.storageResetFailed
            : errorText(reason)
        );
      return false;
    } finally {
      setResetBusy(false);
    }
  };
  useEffect(
    () =>
      session.subscribe(() => {
        const next = session.getSnapshot();
        if (next) {
          setResetError('');
          setResetCompleted(false);
        }
        setSnapshot(next);
      }),
    [session]
  );
  useEffect(() => {
    let active = true;
    if (!session.getSnapshot()) {
      setChecking(false);
      return;
    }
    api
      .loadMe()
      .catch(() => undefined)
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [api, session]);
  useEffect(() => {
    // The route only commits after any unsaved-changes confirmation succeeds.
    if (!signingOut) return;
    if (session.getSnapshot()) void api.signOut();
    void navigate('/login', { replace: true });
  }, [api, navigate, session, signingOut]);
  return (
    <ToastProvider
      route={location.pathname}
      scope={
        snapshot
          ? `${snapshot.user.id}:${snapshot.user.role}:${snapshot.user.status}:${resetBusy}`
          : ''
      }
    >
      {checking ? (
        <div className="ja-loading" role="status">
          {l.loading}
        </div>
      ) : (
        <>
          {resetError && snapshot && (
            <p className="ja-reset-error ja-error" role="alert">
              {resetError}
            </p>
          )}
          <ReadPauseContext.Provider value={resetBusy}>
            {isLogin ? (
              snapshot && !signingOut ? (
                <Navigate
                  replace
                  to={
                    snapshot.user.mustChangePassword
                      ? '/change-password'
                      : internalRedirect(
                          new URLSearchParams(location.search).get('redirect')
                        )
                  }
                />
              ) : (
                <>
                  <DocumentTitle title={l.login} />
                  <Login
                    api={api}
                    demo={demo}
                    reset={demo ? reset : undefined}
                    resetBusy={resetBusy}
                    resetError={resetError}
                    resetCompleted={resetCompleted}
                    dismissResetError={() => setResetError('')}
                  />
                </>
              )
            ) : (
              <ProtectedApp
                api={api}
                user={snapshot?.user ?? null}
                reset={demo ? reset : undefined}
                resetBusy={resetBusy}
              />
            )}
          </ReadPauseContext.Provider>
        </>
      )}
    </ToastProvider>
  );
}
