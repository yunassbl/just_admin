import { useLayoutEffect, useRef, useState } from 'react';
import { number } from '../../shared/ui/format';
import { analyticsLabels as a } from '../../config/analyticsLabels';
import { formatValue, sum } from './chartData';
import type { ChartRow, ChartSeries } from './chartData';

const height = 216;
const top = 20;
const baseline = 184;
const left = 42;
const right = 12;
const compactNumber = new Intl.NumberFormat('ko-KR', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

function roundedBar(x: number, y: number, width: number, depth: number) {
  const bottom = y + depth;
  const radius = Math.min(4, width / 2, depth);
  return `M${x} ${bottom}V${y + radius}Q${x} ${y} ${x + radius} ${y}H${
    x + width - radius
  }Q${x + width} ${y} ${x + width} ${y + radius}V${bottom}Z`;
}

function axisStep(maximum: number) {
  const target = Math.max(1, maximum / 4);
  const unit = 10 ** Math.floor(Math.log10(target));
  const multiples = [1, 2, 5, 10];
  return (multiples.find((multiple) => multiple * unit >= target) ?? 10) * unit;
}

export function TimeChart({
  title,
  kind,
  rows,
  series,
  activeIndex,
  onPoint,
  axisFormat,
}: {
  title: string;
  kind: 'line' | 'stacked';
  rows: readonly ChartRow[];
  series: readonly ChartSeries[];
  activeIndex: number | null;
  onPoint: (index: number, pointerType: string) => void;
  axisFormat?: (value: number) => string;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);

  useLayoutEffect(() => {
    const element = wrapper.current;
    if (!element) return;
    const measure = () => {
      setWidth(
        Math.max(120, Math.floor(element.getBoundingClientRect().width))
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const totals = rows.map((row) => sum(row.values));
  const max = Math.max(...totals);
  const maxIndex = totals.indexOf(max);
  const step = axisStep(max);
  const tickCount = Math.max(2, Math.ceil(max / step));
  const plotWidth = width - left - right;
  const columnWidth = plotWidth / rows.length;
  const x = (index: number) => left + columnWidth * (index + 0.5);
  const y = (value: number) =>
    baseline - (value / (tickCount * step)) * (baseline - top);
  const labelStep = Math.max(1, Math.ceil(54 / columnWidth));
  const last = rows.length - 1;
  const labels = rows.flatMap((_, index) =>
    index === last || (index % labelStep === 0 && index <= last - labelStep)
      ? [index]
      : []
  );
  const ticks = Array.from(
    { length: tickCount + 1 },
    (_, index) => index * step
  );
  const barWidth = Math.max(1, Math.min(40, columnWidth * 0.65));
  const summary = `${title}, ${a.chart.max} ${formatValue(series[0], max)} (${
    rows[maxIndex].label
  })`;

  return (
    <div ref={wrapper} className="ja-chart-time">
      <svg
        role="img"
        aria-label={summary}
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
      >
        {ticks.map((value) => (
          <g key={value} className="ja-chart-axis">
            <line x1={left} x2={width - right} y1={y(value)} y2={y(value)} />
            <text x={left - 8} y={y(value) + 4} textAnchor="end">
              {axisFormat?.(value) ?? compactNumber.format(value)}
            </text>
          </g>
        ))}
        {labels.map((index) => {
          const center = x(index);
          const labelX = Math.min(
            width - right - 22,
            Math.max(left + 10, center)
          );
          return (
            <text
              key={index}
              className="ja-chart-axis"
              x={labelX}
              y={height - 9}
              textAnchor="middle"
            >
              {rows[index].shortLabel ?? rows[index].label}
            </text>
          );
        })}
        {activeIndex !== null && (
          <line
            className="ja-chart-guide"
            x1={x(activeIndex)}
            x2={x(activeIndex)}
            y1={top}
            y2={baseline}
          />
        )}
        {kind === 'line' ? (
          <>
            <polyline
              className="ja-chart-line"
              data-chart-color={series[0].color ?? '1'}
              points={totals
                .map((value, index) => `${x(index)},${y(value)}`)
                .join(' ')}
            />
            {(activeIndex !== null || rows.length === 1) && (
              <circle
                className="ja-chart-point"
                data-chart-color={series[0].color ?? '1'}
                cx={x(activeIndex ?? 0)}
                cy={y(totals[activeIndex ?? 0])}
                r="4"
              />
            )}
          </>
        ) : (
          rows.map((row, index) => {
            const high = row.values.findLastIndex((value) => value > 0);
            let cumulative = 0;
            return (
              <g key={index}>
                {series.map((entry, seriesIndex) => {
                  const value = row.values[seriesIndex];
                  const lower = y(cumulative);
                  cumulative += value;
                  if (value <= 0) return null;
                  const upper = y(cumulative);
                  const barX = x(index) - barWidth / 2;
                  const color = entry.color ?? '1';
                  return seriesIndex === high ? (
                    <path
                      key={entry.label}
                      className="ja-chart-mark"
                      data-chart-color={color}
                      d={roundedBar(barX, upper, barWidth, lower - upper)}
                    />
                  ) : (
                    <rect
                      key={entry.label}
                      className="ja-chart-mark"
                      data-chart-color={color}
                      x={barX}
                      y={upper}
                      width={barWidth}
                      height={lower - upper}
                    />
                  );
                })}
                {index === (activeIndex ?? maxIndex) && totals[index] > 0 && (
                  <text
                    className="ja-chart-direct-label"
                    x={x(index)}
                    y={y(totals[index]) - 6}
                    textAnchor="middle"
                  >
                    {number.format(totals[index])}
                  </text>
                )}
              </g>
            );
          })
        )}
        {rows.map((_, index) => (
          <rect
            key={index}
            x={left + columnWidth * index}
            y={top}
            width={columnWidth}
            height={baseline - top}
            fill="transparent"
            onPointerEnter={(event) => onPoint(index, event.pointerType)}
          />
        ))}
      </svg>
    </div>
  );
}
