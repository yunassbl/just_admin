import { vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { SIDEBAR_MOBILE_QUERY, useMediaQuery } from './useMediaQuery';

const originalMatchMedia = window.matchMedia;

afterEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: originalMatchMedia,
  });
});

function Probe({ query = SIDEBAR_MOBILE_QUERY, fallback = false }) {
  return <output>{String(useMediaQuery(query, fallback))}</output>;
}

function mediaFixture(initial: boolean, legacy = false) {
  let matches = initial;
  const listeners = new Set<() => void>();
  const add = vi.fn((event: string, listener: () => void) =>
    listeners.add(listener)
  );
  const remove = vi.fn((event: string, listener: () => void) =>
    listeners.delete(listener)
  );
  const addLegacy = vi.fn((listener: () => void) => listeners.add(listener));
  const removeLegacy = vi.fn((listener: () => void) =>
    listeners.delete(listener)
  );
  const media = {
    get matches() {
      return matches;
    },
    addEventListener: legacy ? undefined : add,
    removeEventListener: legacy ? undefined : remove,
    addListener: addLegacy,
    removeListener: removeLegacy,
  } as unknown as MediaQueryList;
  return {
    media,
    add,
    remove,
    addLegacy,
    removeLegacy,
    change(value: boolean) {
      matches = value;
      listeners.forEach((listener) => listener());
    },
  };
}

test('tracks live breakpoint changes and removes the modern listener on unmount', () => {
  const media = mediaFixture(false);
  const matchMedia = vi.fn(() => media.media);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: matchMedia,
  });
  const { unmount } = render(<Probe />);
  expect(matchMedia).toHaveBeenCalledWith('(max-width: 767px)');
  expect(screen.getByRole('status').textContent).toBe('false');
  act(() => media.change(true));
  expect(screen.getByRole('status').textContent).toBe('true');
  act(() => media.change(false));
  expect(screen.getByRole('status').textContent).toBe('false');
  expect(media.addLegacy).not.toHaveBeenCalled();
  unmount();
  expect(media.remove).toHaveBeenCalledWith(
    'change',
    media.add.mock.calls[0][1]
  );
});

test('resubscribes when the query changes and ignores changes from the previous query', () => {
  const mobile = mediaFixture(false);
  const alternate = mediaFixture(true);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) =>
      query === SIDEBAR_MOBILE_QUERY ? mobile.media : alternate.media,
  });
  const { rerender } = render(<Probe />);
  rerender(<Probe query="(orientation: portrait)" />);
  expect(screen.getByRole('status').textContent).toBe('true');
  expect(mobile.remove).toHaveBeenCalledWith(
    'change',
    mobile.add.mock.calls[0][1]
  );
  act(() => mobile.change(false));
  expect(screen.getByRole('status').textContent).toBe('true');
  act(() => alternate.change(false));
  expect(screen.getByRole('status').textContent).toBe('false');
});

test('supports legacy MediaQueryList listeners and cleans them up', () => {
  const media = mediaFixture(true, true);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => media.media,
  });
  const { unmount } = render(<Probe />);
  expect(screen.getByRole('status').textContent).toBe('true');
  act(() => media.change(false));
  expect(screen.getByRole('status').textContent).toBe('false');
  unmount();
  expect(media.removeLegacy).toHaveBeenCalledWith(
    media.addLegacy.mock.calls[0][0]
  );
});

test('uses the fallback without matchMedia and keeps sidebar storage independent', () => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: undefined,
  });
  const read = vi.spyOn(Storage.prototype, 'getItem');
  try {
    const { rerender } = render(<Probe fallback />);
    expect(screen.getByRole('status').textContent).toBe('true');
    rerender(<Probe />);
    expect(screen.getByRole('status').textContent).toBe('false');
    expect(read).not.toHaveBeenCalled();
  } finally {
    read.mockRestore();
  }
});
