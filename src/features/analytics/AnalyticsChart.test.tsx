import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { TestRouter } from '../../test/TestRouter';
import { AnalyticsChart } from './AnalyticsChart';

function renderGauge() {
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
        kind="gauge"
        rows={rows}
        series={[{ label: '사용률' }]}
      />
    </TestRouter>
  );
  const plot = screen.getByRole('group');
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

test('scrolling cancels the touch preview and does not change the keyboard selection', () => {
  const { plot, bars, selected } = renderGauge();
  function scroll() {
    fireEvent.pointerOver(bars[4], { pointerType: 'touch' });
    expect(selected()).toBe(bars[4]);
    fireEvent.pointerCancel(bars[4], { pointerType: 'touch' });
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
