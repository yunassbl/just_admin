import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { createMemoryRouter, useLocation } from 'react-router';
import type { InitialEntry } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { ToastProvider } from '../shared/ui/Toast';

const RouteContent = createContext<{ children: ReactNode; toasts: boolean }>({
  children: null,
  toasts: false,
});

function TestRoute() {
  const { children, toasts } = useContext(RouteContent);
  const { pathname } = useLocation();
  return toasts ? (
    <ToastProvider route={pathname}>{children}</ToastProvider>
  ) : (
    children
  );
}

export function createTestRouter(initialEntries?: InitialEntry[]) {
  return createMemoryRouter([{ path: '*', Component: TestRoute }], {
    initialEntries,
  });
}

export function TestRouter({
  children,
  initialEntries,
  router,
  toasts = false,
}: {
  children: ReactNode;
  initialEntries?: InitialEntry[];
  router?: ReturnType<typeof createTestRouter>;
  toasts?: boolean;
}) {
  // Fixture rerenders update the route's children without replacing history.
  const [memoryRouter] = useState(
    () => router ?? createTestRouter(initialEntries)
  );
  return (
    <RouteContent.Provider value={{ children, toasts }}>
      <RouterProvider router={memoryRouter} useTransitions={false} />
    </RouteContent.Provider>
  );
}
