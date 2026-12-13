import { Component, useEffect } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createSessionStore } from '../auth/session';
import { PublicApiClient } from '../api/client';
import { App, createAppRouter } from './App';
import type { DemoOptions } from './types';
import { branding } from '../config/app';
import { resolveRuntimeConfig } from '../config/runtime';
import { installUnsavedChangesGuard } from '../shared/routing/unsavedChanges';

class BootBoundary extends Component<
  { children: ReactNode; onError: (error: unknown) => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    this.props.onError(error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function FirstCommit({ onCommit }: { onCommit: () => void }) {
  useEffect(onCommit, [onCommit]);
  return null;
}

export async function startApp(root: HTMLElement) {
  const baseUrl = import.meta.env.BASE_URL;
  const runtime = resolveRuntimeConfig(
    {
      VITE_APP_MODE: import.meta.env.VITE_APP_MODE,
      VITE_ROUTER: import.meta.env.VITE_ROUTER,
      VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
    },
    baseUrl,
    window.location.origin
  );
  installUnsavedChangesGuard();
  let demo: DemoOptions | undefined;
  // Vite replaces this environment check at build time and drops the demo imports in API mode.
  if (import.meta.env.VITE_APP_MODE !== 'api' && runtime.mode === 'demo') {
    const [
      { createDemoDatabase },
      { startDemoWorker },
      { DEMO_ACCOUNTS, DEMO_PASSWORD },
    ] = await Promise.all([
      import('../demo/db'),
      import('../demo/browser'),
      import('../demo/seed'),
    ]);
    const db = await createDemoDatabase();
    await startDemoWorker(db, baseUrl);
    demo = {
      accounts: DEMO_ACCOUNTS,
      password: DEMO_PASSWORD,
      resetDatabase: () => db.reset(),
    };
  }
  const session = createSessionStore();
  const api = new PublicApiClient({ baseUrl: runtime.apiBaseUrl, session });
  document.title = branding.name;
  const router = createAppRouter({ api, session, runtime, demo });
  const appRoot = createRoot(root);
  try {
    await new Promise<void>((resolve, reject) => {
      appRoot.render(
        <BootBoundary onError={reject}>
          <App router={router} />
          <FirstCommit onCommit={resolve} />
        </BootBoundary>
      );
    });
  } catch (error) {
    // Release React's ownership before the entry point shows its DOM fallback.
    appRoot.unmount();
    router.dispose();
    throw error;
  }
}
