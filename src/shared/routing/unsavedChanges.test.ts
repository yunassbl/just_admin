import { vi } from 'vitest';
import {
  createUnsavedChangesRegistry,
  installUnsavedChangesGuard,
} from './unsavedChanges';

function testWindow() {
  const frame = document.createElement('iframe');
  document.body.appendChild(frame);
  if (!frame.contentWindow) throw new Error('Expected an isolated window.');
  return { frame, target: frame.contentWindow };
}

function unload(target: Window) {
  const event = new Event('beforeunload', { cancelable: true });
  // JSDOM exposes Event.returnValue as a boolean rather than BeforeUnloadEvent's string.
  Object.defineProperty(event, 'returnValue', {
    configurable: true,
    writable: true,
    value: 'initial',
  });
  const allowed = target.dispatchEvent(event);
  return { event, allowed };
}

test('runs before a later worker listener and leaves a cancelled page protected', () => {
  const { frame, target } = testWindow();
  try {
    const guard = createUnsavedChangesRegistry();
    guard.install(target);
    const workerClosed = vi.fn();
    target.addEventListener('beforeunload', workerClosed);
    const release = guard.retain();

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { event, allowed } = unload(target);
      expect(allowed).toBe(false);
      expect(event.defaultPrevented).toBe(true);
      expect(event.returnValue).toBe('');
      expect(workerClosed).not.toHaveBeenCalled();
    }

    release();
    const clean = unload(target);
    expect(clean.allowed).toBe(true);
    expect(clean.event.defaultPrevented).toBe(false);
    expect(workerClosed).toHaveBeenCalledTimes(1);
  } finally {
    frame.remove();
  }
});

test('retains every owner independently and releases each at most once', () => {
  const { frame, target } = testWindow();
  try {
    const guard = createUnsavedChangesRegistry();
    guard.install(target);
    const workerClosed = vi.fn();
    target.addEventListener('beforeunload', workerClosed);
    const first = guard.retain();
    const second = guard.retain();

    first();
    first();
    expect(unload(target).allowed).toBe(false);
    expect(workerClosed).not.toHaveBeenCalled();

    second();
    second();
    expect(unload(target).allowed).toBe(true);
    expect(workerClosed).toHaveBeenCalledTimes(1);
  } finally {
    frame.remove();
  }
});

test('duplicate installation and owner cleanup preserve the early listener position', () => {
  const { frame, target } = testWindow();
  try {
    const add = vi.spyOn(target, 'addEventListener');
    const remove = vi.spyOn(target, 'removeEventListener');
    const guard = createUnsavedChangesRegistry();
    guard.install(target);
    const firstListener = add.mock.calls.find(
      ([type]) => type === 'beforeunload'
    )?.[1];
    const downstream = vi.fn();
    target.addEventListener('beforeunload', downstream);

    guard.install(target);
    const release = guard.retain();
    release();
    guard.install(target);
    const releaseAgain = guard.retain();
    expect(unload(target).allowed).toBe(false);
    expect(downstream).not.toHaveBeenCalled();
    expect(
      add.mock.calls.filter(
        ([type, listener]) =>
          type === 'beforeunload' && listener === firstListener
      )
    ).toHaveLength(1);
    expect(remove).not.toHaveBeenCalled();
    releaseAgain();
  } finally {
    frame.remove();
  }
});

test('bootstrap and module reloads share one registry per window without sharing dirty owners across windows', async () => {
  const first = testWindow();
  const second = testWindow();
  try {
    const add = vi.spyOn(first.target, 'addEventListener');
    const registry = installUnsavedChangesGuard(first.target);
    expect(installUnsavedChangesGuard(first.target)).toBe(registry);
    vi.resetModules();
    const reloaded = await import('./unsavedChanges');
    expect(reloaded.installUnsavedChangesGuard).not.toBe(
      installUnsavedChangesGuard
    );
    expect(reloaded.installUnsavedChangesGuard(first.target)).toBe(registry);
    expect(
      add.mock.calls.filter(([type]) => type === 'beforeunload')
    ).toHaveLength(1);

    const otherRegistry = installUnsavedChangesGuard(second.target);
    expect(otherRegistry).not.toBe(registry);
    const release = registry.retain();
    expect(unload(first.target).allowed).toBe(false);
    expect(unload(second.target).allowed).toBe(true);
    release();
    expect(unload(first.target).allowed).toBe(true);
  } finally {
    first.frame.remove();
    second.frame.remove();
  }
});
