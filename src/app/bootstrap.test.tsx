import { act } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createAppRouter } from './App';

const { mockEvents, render } = vi.hoisted(() => ({
  mockEvents: [] as string[],
  render: vi.fn<() => ReactElement>(),
}));
const mockModuleLoads: string[] = [];
const resetDatabase = vi.fn(async () => undefined);

vi.mock('react-dom/client', { spy: true });
vi.mock('./App', { spy: true });
vi.mock('../features/login/LoginPage', () => ({ Login: render }));
vi.mock('../shared/routing/unsavedChanges', () => ({
  installUnsavedChangesGuard: () => mockEvents.push('guard'),
}));

let root: HTMLElement;

beforeEach(() => {
  vi.resetModules();
  render.mockImplementation(() => <p>App mounted</p>);
  resetDatabase.mockClear();
  mockModuleLoads.length = 0;
  mockEvents.length = 0;
  vi.stubEnv('BASE_URL', '/');
  vi.stubEnv('VITE_APP_MODE', undefined);
  vi.stubEnv('VITE_ROUTER', undefined);
  vi.stubEnv('VITE_API_BASE_URL', undefined);
  vi.doMock('../demo/db', () => {
    mockModuleLoads.push('database');
    return {
      createDemoDatabase: async () => {
        mockEvents.push('database');
        return { reset: resetDatabase };
      },
    };
  });
  vi.doMock('../demo/browser', () => {
    mockModuleLoads.push('worker');
    return {
      startDemoWorker: async () => {
        mockEvents.push('worker');
      },
    };
  });
  vi.doMock('../demo/seed', () => {
    mockModuleLoads.push('seed');
    return {
      DEMO_ACCOUNTS: [{ id: 1, email: 'super@example.com', role: 'super' }],
      DEMO_PASSWORD: 'Demo1234!',
    };
  });
  localStorage.clear();
  window.history.replaceState(null, '', '/#/login');
  root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
});

afterEach(() => {
  act(() => {
    for (const result of vi.mocked(createRoot).mock.results) {
      if (result.type === 'return') result.value.unmount();
    }
  });
  root.remove();
  window.history.replaceState(null, '', '/');
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function renderedProps() {
  return vi.mocked(createAppRouter).mock.calls[0][0];
}

async function mountApp() {
  const { startApp } = await import('./bootstrap');
  let contentOnResolve: Promise<string | null> | undefined;
  await act(async () => {
    contentOnResolve = startApp(root).then(
      () => root.querySelector('p')?.textContent ?? null
    );
    await vi.dynamicImportSettled();
  });
  return contentOnResolve;
}

test('API bootstrap uses the configured transport without loading or mutating demo modules', async () => {
  vi.stubEnv('VITE_APP_MODE', 'api');
  vi.stubEnv('VITE_API_BASE_URL', '/backend');
  vi.stubEnv('VITE_ROUTER', 'browser');
  vi.stubEnv('BASE_URL', '/portal/');
  window.history.replaceState(null, '', '/portal/login');
  localStorage.setItem('just-admin:demo:v1', 'existing demo data');
  const fetcher = vi.fn(async (_input: RequestInfo | URL) => ({
    ok: true,
    status: 200,
    json: async () => ({ data: [] }),
  }));
  vi.stubGlobal('fetch', fetcher);

  expect(await mountApp()).toBe('App mounted');

  expect(mockModuleLoads).toEqual([]);
  expect(mockEvents).toEqual(['guard']);
  expect(localStorage.getItem('just-admin:demo:v1')).toBe('existing demo data');
  expect(render).toHaveBeenCalledTimes(1);
  const props = renderedProps();
  expect(props.demo).toBeUndefined();
  expect(props.runtime).toMatchObject({
    router: 'browser',
    routerBasename: '/portal',
  });
  await props.api.get('/items');
  expect(String(fetcher.mock.calls[0][0])).toBe(
    `${window.location.origin}/backend/items`
  );
});

test('the default demo starts its worker before mounting and supplies demo controls', async () => {
  vi.stubEnv('BASE_URL', '/just_admin/');
  await mountApp();

  expect([...mockModuleLoads].sort()).toEqual(['database', 'seed', 'worker']);
  expect(mockEvents).toEqual(['guard', 'database', 'worker']);
  const props = renderedProps();
  expect(props.runtime).toMatchObject({
    router: 'hash',
    routerBasename: '/just_admin',
  });
  expect(props.demo?.accounts[0].email).toBe('super@example.com');
  expect(props.demo?.password).toBe('Demo1234!');
  await props.demo?.resetDatabase();
  expect(resetDatabase).toHaveBeenCalledTimes(1);
});

test('invalid API configuration fails before rendering or preparing demo data', async () => {
  vi.stubEnv('VITE_APP_MODE', 'api');
  const { startApp } = await import('./bootstrap');
  await expect(startApp(root)).rejects.toThrow('VITE_API_BASE_URL');
  expect(render).not.toHaveBeenCalled();
  expect(mockModuleLoads).toEqual([]);
  expect(mockEvents).toEqual([]);
});

test('a first render failure releases the React root and displays the API retry screen', async () => {
  vi.stubEnv('VITE_APP_MODE', 'api');
  vi.stubEnv('VITE_API_BASE_URL', '/backend');
  const failure = new Error('Intentional first render failure');
  render.mockImplementation(() => {
    throw failure;
  });
  const isReactFailure = (args: unknown[]) => {
    const [format, error, component, boundary] = args;
    return (
      args.length === 4 &&
      format === '%o\n\n%s\n\n%s\n' &&
      error === failure &&
      typeof component === 'string' &&
      component.startsWith('The above error occurred in the ') &&
      typeof boundary === 'string' &&
      boundary.endsWith('BootBoundary.')
    );
  };
  const originalError = console.error;
  const errorLog = vi.spyOn(console, 'error').mockImplementation((...args) => {
    const [message, reason] = args;
    if (
      isReactFailure(args) ||
      (args.length === 2 &&
        message === 'Failed to start the app.' &&
        reason === failure.message)
    ) {
      return;
    }
    originalError(...args);
  });

  try {
    await act(async () => {
      await import('../index');
      await vi.dynamicImportSettled();
    });

    const alert = root.querySelector('[role="alert"]');
    expect(alert?.querySelector('h1')?.textContent).toBe(
      '앱을 시작하지 못했습니다.'
    );
    expect(alert?.querySelector('button')?.textContent).toBe('다시 시도');
    expect(alert?.querySelectorAll('button')).toHaveLength(1);
    expect(errorLog.mock.calls.filter(isReactFailure)).toHaveLength(1);
    expect(
      errorLog.mock.calls.filter(
        ([message]) => message === 'Failed to start the app.'
      )
    ).toEqual([['Failed to start the app.', failure.message]]);
    const reactRoot = vi.mocked(createRoot).mock.results[0].value;
    expect(() => reactRoot.render(null)).toThrow(
      'Cannot update an unmounted root.'
    );
  } finally {
    errorLog.mockRestore();
  }
});
