import type { AuthTokens, SessionUser } from '../api/contracts';
import { isValidEmail } from '../shared/validation';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SessionSnapshot {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

export interface SessionStore {
  getSnapshot(): SessionSnapshot | null;
  getEpoch(): number;
  /** Invalidate pending responses while retaining the current session snapshot. */
  advanceEpoch(): number;
  set(tokens: AuthTokens): void;
  updateUser(user: SessionUser): void;
  clear(): void;
  subscribe(listener: () => void): () => void;
}

export const SESSION_STORAGE_KEY = 'just-admin:session:v1';

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function readUser(value: unknown): SessionUser | null {
  if (!record(value)) return null;
  if (
    !Number.isSafeInteger(value.id) ||
    Number(value.id) <= 0 ||
    !nonEmptyString(value.email) ||
    !isValidEmail(value.email) ||
    !nonEmptyString(value.name) ||
    typeof value.role !== 'string' ||
    !['super', 'admin', 'manager'].includes(String(value.role)) ||
    typeof value.status !== 'string' ||
    !['active', 'inactive', 'deleted'].includes(String(value.status)) ||
    typeof value.mustChangePassword !== 'boolean' ||
    !(
      value.lastLoginAt === null ||
      (typeof value.lastLoginAt === 'string' &&
        Number.isFinite(Date.parse(value.lastLoginAt)))
    )
  ) {
    return null;
  }
  return {
    id: value.id as number,
    email: value.email,
    name: value.name,
    role: value.role as SessionUser['role'],
    status: value.status as SessionUser['status'],
    mustChangePassword: value.mustChangePassword,
    lastLoginAt: value.lastLoginAt as string | null,
  };
}

function readSnapshot(value: unknown): SessionSnapshot | null {
  if (
    !record(value) ||
    !nonEmptyString(value.accessToken) ||
    !nonEmptyString(value.refreshToken)
  ) {
    return null;
  }
  const user = readUser(value.user);
  return user
    ? { accessToken: value.accessToken, refreshToken: value.refreshToken, user }
    : null;
}

function browserStorage(): StorageLike | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

export function createSessionStore(
  options: { storage?: StorageLike; key?: string } = {}
): SessionStore {
  const storage = options.storage ?? browserStorage();
  const key = options.key ?? SESSION_STORAGE_KEY;
  const listeners = new Set<() => void>();
  let snapshot: SessionSnapshot | null = null;
  let epoch = 0;

  const removeStoredSession = () => {
    try {
      storage?.removeItem(key);
    } catch {
      // Storage may be blocked; the in-memory session remains authoritative.
    }
  };

  try {
    const stored = storage?.getItem(key);
    if (stored != null) {
      snapshot = readSnapshot(JSON.parse(stored));
      if (!snapshot) removeStoredSession();
    }
  } catch {
    removeStoredSession();
  }

  const persist = () => {
    if (!snapshot) {
      removeStoredSession();
      return;
    }
    try {
      storage?.setItem(key, JSON.stringify(snapshot));
    } catch {
      // Do not restore a previous account on reload if writing its replacement fails.
      removeStoredSession();
    }
  };

  const emit = () => {
    Array.from(listeners).forEach((listener) => listener());
  };

  return {
    getSnapshot: () => snapshot,
    getEpoch: () => epoch,
    advanceEpoch: () => ++epoch,
    set(tokens) {
      const next = readSnapshot(tokens);
      if (!next) throw new TypeError('세션 응답이 올바르지 않습니다.');
      snapshot = next;
      epoch += 1;
      persist();
      emit();
    },
    updateUser(user) {
      if (!snapshot) return;
      const nextUser = readUser(user);
      if (!nextUser) throw new TypeError('사용자 응답이 올바르지 않습니다.');
      snapshot = { ...snapshot, user: nextUser };
      persist();
      emit();
    },
    clear() {
      snapshot = null;
      epoch += 1;
      removeStoredSession();
      emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
