import { vi } from 'vitest';
import type { AuthTokens, SessionUser } from '../api/contracts';
import {
  createSessionStore,
  SESSION_STORAGE_KEY,
  StorageLike,
} from './session';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '데모 관리자',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};

const tokens: AuthTokens = {
  accessToken: 'access-one',
  refreshToken: 'refresh-one',
  expiresIn: 900,
  user,
};

function memoryStorage() {
  const data = new Map<string, string>();
  const storage: StorageLike = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
  return { data, storage };
}

test('restores the public snapshot and preserves unrelated storage namespaces', () => {
  const { data, storage } = memoryStorage();
  data.set('other-app:settings', 'keep');
  const first = createSessionStore({ storage });
  first.set(tokens);
  const restored = createSessionStore({ storage });
  expect(restored.getSnapshot()).toEqual({
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    user,
  });
  restored.clear();
  expect(data.get('other-app:settings')).toBe('keep');
  expect(data.has(SESSION_STORAGE_KEY)).toBe(false);
});

test.each([
  '{broken',
  JSON.stringify(null),
  JSON.stringify({ ...tokens, accessToken: '' }),
  JSON.stringify({ ...tokens, user: { ...user, role: 'unknown' } }),
  JSON.stringify({ ...tokens, user: { ...user, role: ['super'] } }),
  JSON.stringify({ ...tokens, user: { ...user, id: '1' } }),
  JSON.stringify({ ...tokens, user: { ...user, id: -1 } }),
  JSON.stringify({ ...tokens, user: { ...user, status: 'unknown' } }),
  JSON.stringify({ ...tokens, user: { ...user, mustChangePassword: 'false' } }),
  JSON.stringify({ ...tokens, user: { ...user, lastLoginAt: 'invalid' } }),
  JSON.stringify({ ...tokens, user: { ...user, email: 'invalid' } }),
  JSON.stringify({ ...tokens, user: { ...user, email: 'owner@@example.com' } }),
])(
  'rejects malformed stored session %# without touching other keys',
  (stored) => {
    const { data, storage } = memoryStorage();
    data.set(SESSION_STORAGE_KEY, stored);
    data.set('other-app:session', 'keep');
    const session = createSessionStore({ storage });
    expect(session.getSnapshot()).toBeNull();
    expect(data.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(data.get('other-app:session')).toBe('keep');
  }
);

test('notifies subscribers for session changes and keeps user updates in the current epoch', () => {
  const { storage } = memoryStorage();
  const session = createSessionStore({ storage });
  const listener = vi.fn();
  const unsubscribe = session.subscribe(listener);
  expect(session.getEpoch()).toBe(0);
  session.set(tokens);
  expect(session.getEpoch()).toBe(1);
  session.updateUser({ ...user, name: '새 이름', mustChangePassword: true });
  expect(session.getEpoch()).toBe(1);
  expect(session.getSnapshot()?.user.name).toBe('새 이름');
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();
  session.clear();
  expect(session.getEpoch()).toBe(2);
  expect(session.getSnapshot()).toBeNull();
  expect(listener).toHaveBeenCalledTimes(2);
});

test.each([false, true])(
  'advances the request epoch without changing the snapshot, storage, or subscribers (signed in: %s)',
  (loggedIn) => {
    const { data, storage } = memoryStorage();
    const write = vi.spyOn(storage, 'setItem');
    const remove = vi.spyOn(storage, 'removeItem');
    const session = createSessionStore({ storage });
    if (loggedIn) session.set(tokens);
    const snapshot = session.getSnapshot();
    const stored = Array.from(data.entries());
    const epoch = session.getEpoch();
    const listener = vi.fn();
    session.subscribe(listener);
    write.mockClear();
    remove.mockClear();

    expect(session.advanceEpoch()).toBe(epoch + 1);
    expect(session.advanceEpoch()).toBe(epoch + 2);
    expect(session.getEpoch()).toBe(epoch + 2);
    expect(session.getSnapshot()).toBe(snapshot);
    expect(Array.from(data.entries())).toEqual(stored);
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  }
);

test('storage failures cannot retain an in-memory session after clear', () => {
  const storage: StorageLike = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('full');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  const session = createSessionStore({ storage });
  session.set(tokens);
  expect(session.getSnapshot()?.accessToken).toBe(tokens.accessToken);
  expect(() => session.clear()).not.toThrow();
  expect(session.getSnapshot()).toBeNull();
});

test('uses a caller-supplied key and stores only public session fields', () => {
  const { data, storage } = memoryStorage();
  const session = createSessionStore({ storage, key: 'test:session' });
  session.set({
    ...tokens,
    user: { ...user, password: 'never-store' },
  } as AuthTokens);
  expect(data.has('test:session')).toBe(true);
  expect(data.has(SESSION_STORAGE_KEY)).toBe(false);
  expect(data.get('test:session')).not.toContain('never-store');
});
