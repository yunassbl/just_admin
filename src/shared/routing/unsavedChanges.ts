export interface UnsavedChangesRegistry {
  install(target: Window): void;
  retain(): () => void;
}

export function createUnsavedChangesRegistry(): UnsavedChangesRegistry {
  const owners = new Set<symbol>();
  const installedTargets = new WeakSet<Window>();
  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (!owners.size) return;
    event.preventDefault();
    event.returnValue = '';
    // MSW must not treat an attempted, cancelled navigation as a closed client.
    event.stopImmediatePropagation();
  };

  return {
    install(target) {
      if (installedTargets.has(target)) return;
      target.addEventListener('beforeunload', beforeUnload);
      installedTargets.add(target);
    },
    retain() {
      const owner = Symbol();
      owners.add(owner);
      return () => {
        owners.delete(owner);
      };
    },
  };
}

const REGISTRY_KEY: unique symbol = Symbol.for('just-admin.unsaved-changes');
type GuardWindow = Window & { [REGISTRY_KEY]?: UnsavedChangesRegistry };

/** Install before starting MSW; retain the listener's position for this window. */
export function installUnsavedChangesGuard(
  target: Window = window
): UnsavedChangesRegistry {
  const guardedWindow = target as GuardWindow;
  let registry = guardedWindow[REGISTRY_KEY];
  if (!registry) {
    registry = createUnsavedChangesRegistry();
    Object.defineProperty(guardedWindow, REGISTRY_KEY, { value: registry });
  }
  // Reuse the window-owned registry during repeated bootstrap and hot reloads.
  registry.install(target);
  return registry;
}
