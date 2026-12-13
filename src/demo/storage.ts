/** Shared without importing the demo database, its seed, or application code. */
export const DEMO_STORAGE_KEY = 'just-admin:demo:v1';

export interface RemovableStorage {
  removeItem(key: string): void;
}

export function isDemoStorageFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as { code?: unknown; name?: unknown };
  return (
    value.code === 'DEMO_STORAGE_FULL' ||
    value.code === 22 ||
    value.code === 1014 ||
    value.name === 'QuotaExceededError' ||
    value.name === 'NS_ERROR_DOM_QUOTA_REACHED'
  );
}

/** Remove only the demo database; session and other projects' keys are retained. */
export function clearDemoStorage(storage?: RemovableStorage): void {
  const target = storage ?? window.localStorage;
  target.removeItem(DEMO_STORAGE_KEY);
}
