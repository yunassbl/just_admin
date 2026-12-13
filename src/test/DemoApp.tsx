import { App, createAppRouter } from '../app/App';
import type { AppProps } from '../app/types';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '../demo/seed';

/** Explicit demo configuration for the existing reset and demo-flow fixtures. */
export function DemoApp({
  resetDatabase,
  ...props
}: Omit<AppProps, 'demo'> & { resetDatabase: () => Promise<void> }) {
  const router = createAppRouter({
    ...props,
    demo: { accounts: DEMO_ACCOUNTS, password: DEMO_PASSWORD, resetDatabase },
  });
  return <App router={router} />;
}
