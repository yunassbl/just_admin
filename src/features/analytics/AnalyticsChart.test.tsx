import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { TestRouter } from '../../test/TestRouter';
import { AnalyticsChart } from './AnalyticsChart';
import type { ChartKind } from './chartData';

function renderPlot(kind: ChartKind) {
  const rows = [1, 2, 3, 4, 5].map((number) => ({
    label: `항목 ${number}`,
    values: [number * 10],
    valueText: `${number * 10}%`,
  }));
  render(
    <TestRouter>
      <AnalyticsChart
        title="사용률 높은 항목"
        description="사용률"
        kind={kind}
        rows={rows}
        series={[{ label: '사용률' }]}
      />
    </TestRouter>
  );
  return screen.getByRole('group');
}

function renderGauge() {
  const plot = renderPlot('gauge');
  const bars = within(plot).getAllByRole('listitem');
  const announcement = () => plot.querySelector('[aria-live]')?.textContent;
  const selected = () => bars.find((bar) => bar.hasAttribute('data-current'));
  return { plot, bars, announcement, selected };
}

test('a tap keeps the indicated bar when touch leaves before focus, including a second tap', () => {
  const { plot, bars, announcement, selected } = renderGauge();
  for (const index of [4, 2]) {
    const bar = bars[index];
    fireEvent.pointerOver(bar, { pointerType: 'touch' });
    fireEvent.pointerOut(bar, { pointerType: 'touch' });
    act(() => plot.focus());
    fireEvent.click(bar);
    expect(selected()).toBe(bar);
    expect(announcement()).toBe(index === 4 ? '항목 5 · 50%' : '항목 3 · 30%');
  }
  act(() => plot.blur());
  act(() => plot.focus());
  expect(selected()).toBe(bars[0]);
});

test.each([
  ['gauge', 'li'],
  ['bar', 'li'],
  ['proportion', '.ja-chart-segment'],
  ['line', 'rect[fill="transparent"]'],
  ['stacked', 'rect[fill="transparent"]'],
] as const)(
  '%s waits for a completed tap before changing the value',
  (kind, selector) => {
    const plot = renderPlot(kind);
    const point = plot.querySelectorAll(selector)[2];
    const tooltip = () => plot.querySelector('.ja-chart-tooltip')?.textContent;
    const announcement = () => plot.querySelector('[aria-live]')?.textContent;
    act(() => plot.focus());
    expect(tooltip()).toContain('항목 1');

    // Tap a different point, then tap the same one again.
    for (const previous of ['항목 1', '항목 3']) {
      for (const event of [
        fireEvent.pointerOver,
        fireEvent.pointerDown,
        fireEvent.pointerUp,
        fireEvent.pointerOut,
      ]) {
        event(point, { pointerType: 'touch' });
        expect(tooltip()).toContain(previous);
        expect(announcement()).toContain(previous);
      }
      fireEvent.click(point);
      expect(tooltip()).toContain('항목 3');
      expect(announcement()).toContain('항목 3');
    }
  }
);

test('scrolling over a chart never previews or changes the keyboard selection', () => {
  const { plot, bars, selected } = renderGauge();
  function scroll() {
    const previous = selected();
    fireEvent.pointerOver(bars[4], { pointerType: 'touch' });
    expect(selected()).toBe(previous);
    fireEvent.pointerCancel(bars[4], { pointerType: 'touch' });
    expect(selected()).toBe(previous);
    fireEvent.pointerOut(bars[4], { pointerType: 'touch' });
  }
  scroll();
  expect(selected()).toBeUndefined();
  act(() => plot.focus());
  expect(selected()).toBe(bars[0]);
  fireEvent.keyDown(plot, { key: 'ArrowRight' });
  scroll();
  expect(selected()).toBe(bars[1]);
});

test('a simulated mouse enter after scrolling a touch-only screen cannot preview a stale point', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(pointer: coarse) and (any-hover: none)',
  }));
  try {
    const { plot, bars, selected } = renderGauge();
    fireEvent.pointerOver(bars[2], { pointerType: 'mouse' });
    expect(selected()).toBeUndefined();
    fireEvent.pointerOver(bars[1], { pointerType: 'touch' });
    fireEvent.pointerOut(bars[1], { pointerType: 'touch' });
    act(() => plot.focus());
    fireEvent.click(bars[1]);
    expect(selected()).toBe(bars[1]);
    fireEvent.pointerOver(bars[3], { pointerType: 'mouse' });
    expect(selected()).toBe(bars[1]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('pen hover previews a bar and leaving restores the keyboard selection', () => {
  const { plot, bars, selected } = renderGauge();
  act(() => plot.focus());
  fireEvent.keyDown(plot, { key: 'End' });
  expect(selected()).toBe(bars[4]);
  fireEvent.pointerOver(bars[1], { pointerType: 'pen' });
  expect(selected()).toBe(bars[1]);
  fireEvent.pointerOut(bars[1], { pointerType: 'pen' });
  expect(selected()).toBe(bars[4]);
  fireEvent.keyDown(plot, { key: 'Home' });
  expect(selected()).toBe(bars[0]);
});

test('mouse hover alone clears on leave while clicking keeps the most recent selection', () => {
  const { plot, bars, selected } = renderGauge();
  fireEvent.pointerOver(bars[2], { pointerType: 'mouse' });
  expect(selected()).toBe(bars[2]);
  fireEvent.pointerOut(bars[2], { pointerType: 'mouse' });
  expect(selected()).toBeUndefined();
  for (const bar of [bars[4], bars[1]]) {
    fireEvent.pointerOver(bar, { pointerType: 'mouse' });
    act(() => plot.focus());
    fireEvent.click(bar);
    fireEvent.pointerOut(bar, { pointerType: 'mouse' });
    expect(selected()).toBe(bar);
  }
  fireEvent.keyDown(plot, { key: 'Escape' });
  expect(selected()).toBeUndefined();
});
