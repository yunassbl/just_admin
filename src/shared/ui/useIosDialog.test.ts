import { fireEvent, renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import { useIosDialog } from './useIosDialog';

function fixture(ios = true) {
  const viewport = Object.assign(new EventTarget(), {
    height: 700,
    offsetTop: 0,
    scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('CSS', {
    supports: (key: string, value: string) =>
      ios && key === '-webkit-touch-callout' && value === 'none',
  });
  vi.stubGlobal('scrollY', 40);
  const scroll = vi.fn();
  vi.stubGlobal('scrollTo', scroll);
  const backdrop = document.createElement('div');
  const input = document.createElement('input');
  const notes = document.createElement('textarea');
  const save = document.createElement('button');
  backdrop.append(input, notes, save);
  document.body.appendChild(backdrop);
  Object.defineProperty(backdrop, 'clientHeight', { value: 700 });
  const mount = () => {
    const ref = { current: backdrop };
    return renderHook(() => useIosDialog(ref));
  };
  return { viewport, scroll, backdrop, input, notes, save, mount };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

test('non-iOS dialogs install no gesture, focus or viewport listeners', () => {
  const { backdrop, viewport, mount } = fixture(false);
  const gestures = vi.spyOn(backdrop, 'addEventListener');
  const resize = vi.spyOn(viewport, 'addEventListener');
  const page = vi.spyOn(window, 'addEventListener');
  const { unmount } = mount();
  expect(gestures).not.toHaveBeenCalled();
  expect(resize).not.toHaveBeenCalled();
  expect(page.mock.calls.some(([event]) => event === 'scroll')).toBe(false);
  unmount();
});

test('swipes stop at the dialog edges but nested scrollers and pinch zoom still work', () => {
  const { notes, viewport, mount } = fixture();
  mount();
  const point = (clientY: number) => ({ clientX: 10, clientY });
  function swipe(y: number, pinch = false) {
    fireEvent.touchStart(notes, { touches: [point(100)] });
    return fireEvent.touchMove(notes, {
      touches: pinch ? [point(y), point(100)] : [point(y)],
      cancelable: true,
    });
  }

  expect(swipe(80)).toBe(false);
  expect(swipe(80, true)).toBe(true);
  viewport.scale = 2;
  expect(swipe(80)).toBe(true);
  viewport.scale = 1;
  notes.style.overflowY = 'auto';
  Object.defineProperties(notes, {
    scrollHeight: { value: 150 },
    clientHeight: { value: 100 },
  });
  expect(swipe(80)).toBe(true);
  expect(swipe(120)).toBe(false);
  notes.scrollTop = 50;
  expect(swipe(80)).toBe(false);
  expect(swipe(120)).toBe(true);
});

test('a swipe survives initial finger wobble only where scrolling is possible', () => {
  const { backdrop, notes, save, mount } = fixture();
  mount();
  const start = (target: Element) =>
    fireEvent.touchStart(target, { touches: [{ clientX: 50, clientY: 100 }] });
  const move = (target: Element, dx: number, dy: number) =>
    fireEvent.touchMove(target, {
      touches: [{ clientX: 50 + dx, clientY: 100 + dy }],
      cancelable: true,
    });
  const wobbles = [
    [0, 0],
    [1, 0],
    [-1, 1],
    [4, 0],
    [0, 3],
  ];
  notes.style.overflowY = 'auto';
  Object.defineProperties(notes, {
    scrollHeight: { value: 150 },
    clientHeight: { value: 100 },
  });
  for (const [x, y] of wobbles) {
    start(save);
    expect(move(save, x, y)).toBe(false);
    start(notes);
    expect(move(notes, x, y)).toBe(true);
    expect(move(notes, 0, -24)).toBe(true);
  }
  // A slow outward drag reaches the threshold even in one-pixel steps.
  start(notes);
  for (let y = 1; y < 8; y++) expect(move(notes, 0, y)).toBe(true);
  expect(move(notes, 0, 8)).toBe(false);

  backdrop.style.overflowY = 'auto';
  Object.defineProperty(backdrop, 'scrollHeight', { value: 900 });
  for (const [x, y] of [...wobbles, [0, 20], [0, -20], [20, 0]]) {
    start(save);
    expect(move(save, x, y)).toBe(true);
    expect(move(save, 0, -40)).toBe(true);
  }
  notes.scrollTop = 50;
  start(notes);
  expect(move(notes, 0, -20)).toBe(true);
});

test('focuses only keyboard fields without cancelling native caret placement', () => {
  const { input, notes, save, mount } = fixture();
  mount();
  const focus = vi.spyOn(notes, 'focus');
  input.type = 'checkbox';
  fireEvent.mouseDown(input);
  fireEvent.mouseDown(save);
  expect(document.activeElement).toBe(document.body);
  expect(fireEvent.mouseDown(notes)).toBe(true);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(document.activeElement).toBe(notes);
  fireEvent.mouseDown(notes);
  expect(focus).toHaveBeenCalledTimes(1);
});

test('keyboard padding and field navigation keep the save button under the finger', () => {
  const { viewport, backdrop, input, notes, save, mount } = fixture();
  mount();
  input.focus();
  vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 310, 100, 40)
  );
  vi.spyOn(notes, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 410, 100, 80)
  );
  viewport.height = 400;
  viewport.offsetTop = 30;
  viewport.dispatchEvent(new Event('resize'));
  expect(backdrop.style.getPropertyValue('--ja-covered-top')).toBe('30px');
  expect(backdrop.style.getPropertyValue('--ja-covered-bottom')).toBe('270px');
  expect(backdrop.scrollTop).toBe(100);
  fireEvent.focusOut(input, { relatedTarget: notes });
  expect(backdrop.scrollTop).toBe(320);
  fireEvent.focusOut(notes, { relatedTarget: save });
  expect(backdrop.scrollTop).toBe(320);
  viewport.height = 650;
  viewport.dispatchEvent(new Event('resize'));
  expect(backdrop.style.getPropertyValue('--ja-covered-bottom')).toBe('0px');
  expect(backdrop.style.getPropertyValue('--ja-covered-top')).toBe('0px');
});

test('ignores zoom and corrects page movement only while mounted, restoring once on close', () => {
  const { viewport, scroll, backdrop, input, mount } = fixture();
  const gestures = vi.spyOn(backdrop, 'removeEventListener');
  const { unmount } = mount();
  viewport.height = 400;
  viewport.scale = 2;
  vi.stubGlobal('scrollY', 240);
  viewport.dispatchEvent(new Event('resize'));
  fireEvent.scroll(window);
  expect(scroll).not.toHaveBeenCalled();
  expect(backdrop.style.getPropertyValue('--ja-covered-bottom')).toBe('0px');
  viewport.scale = 1;
  viewport.dispatchEvent(new Event('resize'));
  fireEvent.scroll(window);
  expect(scroll).toHaveBeenCalledWith(0, 40);
  viewport.dispatchEvent(new Event('scroll'));
  expect(scroll).toHaveBeenCalledTimes(2);
  unmount();
  expect(scroll).toHaveBeenCalledTimes(3);
  expect(scroll).toHaveBeenLastCalledWith(0, 40);
  expect(gestures.mock.calls.map(([type]) => type).sort()).toEqual([
    'focusout',
    'mousedown',
    'touchmove',
    'touchstart',
  ]);
  fireEvent.mouseDown(input);
  expect(document.activeElement).not.toBe(input);
  const previous = backdrop.style.cssText;
  viewport.height = 700;
  viewport.dispatchEvent(new Event('resize'));
  viewport.dispatchEvent(new Event('scroll'));
  fireEvent.scroll(window);
  expect(scroll).toHaveBeenCalledTimes(3);
  expect(backdrop.style.cssText).toBe(previous);
});
