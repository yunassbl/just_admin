import { fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { showBootFailure } from './bootstrapFailure';
import { DEMO_STORAGE_KEY } from '../demo/storage';

let root: HTMLElement;

beforeEach(() => {
  vi.stubEnv('VITE_APP_MODE', undefined);
  root = document.createElement('div');
  root.textContent = '이전 화면';
  document.body.append(root);
});

afterEach(() => {
  root.remove();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

test.each([
  { code: 'DEMO_STORAGE_FULL', name: 'DemoStorageError' },
  new DOMException('Full', 'QuotaExceededError'),
  { name: 'NS_ERROR_DOM_QUOTA_REACHED' },
  { code: 22 },
  { code: 1014 },
])('offers recovery for a recognized storage failure %#', (error) => {
  showBootFailure(root, error, { allowDemoRecovery: true });
  expect(
    screen.queryByRole('button', { name: '데모 초기화 후 다시 시도' })
  ).not.toBeNull();
  expect(screen.queryByText('이전 화면')).toBeNull();
});

test.each([undefined, false])(
  'an API or unknown-mode storage failure never offers demo deletion: %s',
  (allowDemoRecovery) => {
    const removeItem = vi.fn();
    showBootFailure(root, new DOMException('Full', 'QuotaExceededError'), {
      allowDemoRecovery,
      storage: { removeItem },
    });
    expect(screen.getByRole('heading').textContent).toBe(
      '앱을 시작하지 못했습니다.'
    );
    expect(
      screen.queryByRole('button', { name: '데모 초기화 후 다시 시도' })
    ).toBeNull();
    expect(removeItem).not.toHaveBeenCalled();
  }
);

test('the API environment cannot enable demo recovery', () => {
  vi.stubEnv('VITE_APP_MODE', 'api');
  showBootFailure(root, new DOMException('Full', 'QuotaExceededError'), {
    allowDemoRecovery: true,
  });
  expect(screen.getByRole('heading').textContent).toBe(
    '앱을 시작하지 못했습니다.'
  );
  expect(
    screen.queryByRole('button', { name: '데모 초기화 후 다시 시도' })
  ).toBeNull();
});

test.each([
  new Error('Service worker registration failed'),
  new Error('QuotaExceededError'),
  new DOMException('Worker permission denied', 'SecurityError'),
  { code: 'WORKER_FAILED' },
  null,
])(
  'does not offer data deletion for an unrelated bootstrap failure %#',
  (error) => {
    const reload = vi.fn();
    const removeItem = vi.fn();
    const confirm = vi.fn();
    showBootFailure(root, error, { reload, storage: { removeItem }, confirm });
    expect(
      screen.queryByRole('button', { name: '데모 초기화 후 다시 시도' })
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
  }
);

test('confirmed recovery removes only the demo database and then reloads', () => {
  const values = new Map([
    [DEMO_STORAGE_KEY, 'large demo database'],
    ['just-admin:session:v1', 'session'],
    ['other-project:data', 'other project'],
  ]);
  const removeItem = vi.fn((key: string) => {
    values.delete(key);
  });
  const confirm = vi.fn(() => true);
  const reload = vi.fn();
  showBootFailure(
    root,
    { code: 'DEMO_STORAGE_FULL' },
    {
      allowDemoRecovery: true,
      storage: { removeItem },
      confirm,
      reload,
    }
  );
  fireEvent.click(
    screen.getByRole('button', { name: '데모 초기화 후 다시 시도' })
  );
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(removeItem).toHaveBeenCalledTimes(1);
  expect(removeItem).toHaveBeenCalledWith(DEMO_STORAGE_KEY);
  expect(values.has(DEMO_STORAGE_KEY)).toBe(false);
  expect(values.get('just-admin:session:v1')).toBe('session');
  expect(values.get('other-project:data')).toBe('other project');
  expect(reload).toHaveBeenCalledTimes(1);
});

test('canceling recovery leaves storage untouched and does not reload', () => {
  const removeItem = vi.fn();
  const reload = vi.fn();
  showBootFailure(
    root,
    { code: 'DEMO_STORAGE_FULL' },
    {
      allowDemoRecovery: true,
      storage: { removeItem },
      confirm: () => false,
      reload,
    }
  );
  fireEvent.click(
    screen.getByRole('button', { name: '데모 초기화 후 다시 시도' })
  );
  expect(removeItem).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});

test('failed removal gives an accessible explanation and allows another attempt', () => {
  const removeItem = vi
    .fn()
    .mockImplementationOnce(() => {
      throw new Error('Blocked');
    })
    .mockImplementationOnce(() => undefined);
  const reload = vi.fn();
  showBootFailure(
    root,
    { code: 'DEMO_STORAGE_FULL' },
    {
      allowDemoRecovery: true,
      storage: { removeItem },
      confirm: () => true,
      reload,
    }
  );
  const button = screen.getByRole('button', {
    name: '데모 초기화 후 다시 시도',
  });
  fireEvent.click(button);
  expect(screen.getByRole('status').textContent).toContain(
    '초기화하지 못했습니다'
  );
  expect((button as HTMLButtonElement).disabled).toBe(false);
  expect(reload).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(reload).toHaveBeenCalledTimes(1);
});

test('blocked access to browser storage is handled without reloading', () => {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('Storage is blocked', 'SecurityError');
  });
  const reload = vi.fn();
  showBootFailure(
    root,
    { code: 'DEMO_STORAGE_FULL' },
    { allowDemoRecovery: true, confirm: () => true, reload }
  );
  fireEvent.click(
    screen.getByRole('button', { name: '데모 초기화 후 다시 시도' })
  );
  expect(screen.getByRole('status').textContent).toContain('저장소 권한');
  expect(reload).not.toHaveBeenCalled();
});
