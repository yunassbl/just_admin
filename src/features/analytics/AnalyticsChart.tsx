import { useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';
import { analyticsLabels as a } from '../../config/analyticsLabels';
import { formatShare, formatValue, sum } from './chartData';
import type { ChartKind, ChartRow, ChartSeries } from './chartData';
import {
  ChartRowLabel,
  GaugeValue,
  OrdinalChart,
  OverflowLabel,
} from './OrdinalChart';
import { TimeChart } from './TimeChart';
import './analytics-chart.css';

export type { ChartRow, ChartSeries } from './chartData';

interface ChartProps {
  title: string;
  description: string;
  kind: ChartKind;
  rows: readonly ChartRow[];
  series: readonly ChartSeries[];
  labelHeading?: string;
  centerLabels?: boolean;
  axisFormat?: (value: number) => string;
}

type PlotProps = Omit<
  ChartProps,
  'description' | 'labelHeading' | 'centerLabels'
> & {
  total: number;
};

function ChartPlot({
  title,
  kind,
  rows,
  series,
  axisFormat,
  total,
}: PlotProps) {
  const instructionsId = useId();
  const navigate = useNavigate();
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  // A tap can leave the plot before the browser dispatches focus and click.
  const pointedIndex = useRef<number | null>(null);
  const index = hoverIndex ?? focusIndex;
  const activeIndex = index !== null ? Math.min(index, rows.length - 1) : null;
  const active = activeIndex !== null ? rows[activeIndex] : null;
  const hasLinks = rows.some((row) => row.to);

  let value = '';
  if (active) {
    const count = formatValue(series[0], active.values[0]);
    if (kind === 'proportion') {
      value = `${formatShare(active.values[0], total)} · ${count}`;
    } else if (kind === 'stacked') {
      const parts = series.map(
        (entry, index) =>
          `${entry.label} ${formatValue(entry, active.values[index])}`
      );
      value = `${a.chart.total} ${formatValue(
        series[0],
        sum(active.values)
      )} · ${parts.join(' · ')}`;
    } else if (kind === 'gauge') {
      value = [active.valueText, active.valueNote].filter(Boolean).join(' · ');
    } else {
      value =
        active.valueText ??
        (kind === 'line' ? `${series[0].label} ${count}` : count);
    }
  }
  const over = kind === 'gauge' && active !== null && active.values[0] > 100;
  const announcement = active
    ? `${active.label} · ${value}${over ? ` · ${a.chart.overflow}` : ''}`
    : '';

  function handlePoint(index: number, pointerType: string) {
    // WebKit can synthesize a mouse enter at the last tap location after scrolling.
    if (
      pointerType === 'mouse' &&
      window.matchMedia?.('(pointer: coarse) and (any-hover: none)').matches
    )
      return;
    pointedIndex.current = index;
    // Touch may turn into a scroll. Wait for a completed tap to select.
    if (pointerType !== 'touch') setHoverIndex(index);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = rows.length - 1;
    const current = activeIndex ?? 0;
    let next: number;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
        next = Math.max(0, current - 1);
        break;
      case 'ArrowRight':
      case 'ArrowDown':
        next = Math.min(last, activeIndex === null ? 0 : current + 1);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      case 'Escape':
        setFocusIndex(null);
        setHoverIndex(null);
        return;
      case 'Enter':
        if (active?.to) {
          event.preventDefault();
          void navigate(active.to);
        }
        return;
      default:
        return;
    }
    event.preventDefault();
    setHoverIndex(null);
    setFocusIndex(next);
  }

  return (
    <div
      className="ja-chart-plot"
      role="group"
      aria-label={a.chart.name(title)}
      aria-describedby={instructionsId}
      tabIndex={0}
      onFocus={() => setFocusIndex(pointedIndex.current ?? 0)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          pointedIndex.current = null;
          setFocusIndex(null);
        }
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') pointedIndex.current = null;
        setHoverIndex(null);
      }}
      onPointerCancel={() => {
        pointedIndex.current = null;
        setHoverIndex(null);
      }}
      onClick={() => {
        if (pointedIndex.current !== null) setFocusIndex(pointedIndex.current);
      }}
      onKeyDown={handleKeyDown}
    >
      <span className="ja-sr-only" id={instructionsId}>
        {a.chart.keyboard}
        {hasLinks && ` ${a.chart.keyboardLink}`}
      </span>
      {kind === 'line' || kind === 'stacked' ? (
        <TimeChart
          title={title}
          kind={kind}
          rows={rows}
          series={series}
          activeIndex={activeIndex}
          onPoint={handlePoint}
          axisFormat={axisFormat}
        />
      ) : (
        <OrdinalChart
          title={title}
          kind={kind}
          rows={rows}
          series={series[0]}
          total={total}
          activeIndex={activeIndex}
          onPoint={handlePoint}
        />
      )}
      <div
        className="ja-chart-tooltip-slot"
        data-kind={kind}
        aria-hidden="true"
      >
        {active && (
          <p className="ja-chart-tooltip">
            <strong>{value}</strong> · {active.label}
            {over && <OverflowLabel />}
          </p>
        )}
      </div>
      <span className="ja-sr-only" aria-live="polite" aria-atomic="true">
        {focusIndex !== null && hoverIndex === null ? announcement : ''}
      </span>
    </div>
  );
}

export function AnalyticsChart({
  title,
  description,
  kind,
  rows,
  series,
  labelHeading = a.chart.item,
  centerLabels,
  axisFormat,
}: ChartProps) {
  const headingId = useId();
  const tableId = useId();
  const [tableOpen, setTableOpen] = useState(false);
  const proportion = kind === 'proportion';
  const total = proportion ? sum(rows.map((row) => row.values[0])) : 0;
  const legend = proportion
    ? rows.map(({ label, color, values }) => ({
        color,
        label: `${label} ${formatValue(series[0], values[0])} · ${formatShare(
          values[0],
          total
        )}`,
      }))
    : series;
  const labelClass = centerLabels ? 'ja-cell-center' : undefined;
  const hasData = rows.length > 0 && (!proportion || total > 0);

  return (
    <section className="ja-card ja-chart-card" aria-labelledby={headingId}>
      <header className="ja-chart-heading">
        <div>
          <h2 id={headingId}>{title}</h2>
          <p>{description}</p>
        </div>
        {hasData && (
          <button
            type="button"
            aria-expanded={tableOpen}
            aria-controls={tableId}
            onClick={() => setTableOpen((open) => !open)}
          >
            {tableOpen ? a.chart.hideTable : a.chart.showTable}
          </button>
        )}
      </header>
      {hasData ? (
        <>
          <ChartPlot
            title={title}
            kind={kind}
            rows={rows}
            series={series}
            total={total}
            axisFormat={axisFormat}
          />
          {legend.length > 1 && (
            <ul
              className="ja-chart-legend"
              data-proportion={proportion || undefined}
              aria-label={a.chart.legend}
            >
              {legend.map(({ label, color }, index) => (
                <li key={`${label}-${index}`}>
                  <span data-chart-color={color ?? '1'} aria-hidden="true">
                    {color === 'critical' ? '!' : ''}
                  </span>
                  {label}
                </li>
              ))}
            </ul>
          )}
          <div
            id={tableId}
            className="ja-table-scroll ja-chart-table"
            hidden={!tableOpen}
          >
            {tableOpen && (
              <table aria-labelledby={headingId}>
                <thead>
                  <tr>
                    <th scope="col" className={labelClass}>
                      {labelHeading}
                    </th>
                    {series.map(({ label }) => (
                      <th scope="col" className="ja-cell-number" key={label}>
                        {label}
                      </th>
                    ))}
                    {proportion && (
                      <th scope="col" className="ja-cell-number">
                        {a.chart.proportion}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={`${row.label}-${index}`}>
                      <td
                        className={
                          row.mono
                            ? `ja-chart-mono ${labelClass ?? ''}`.trim()
                            : labelClass
                        }
                      >
                        <ChartRowLabel row={row} />
                      </td>
                      {series.map((entry, seriesIndex) => (
                        <td className="ja-cell-number" key={entry.label}>
                          {kind === 'gauge' ? (
                            <GaugeValue row={row} />
                          ) : (
                            formatValue(entry, row.values[seriesIndex])
                          )}
                        </td>
                      ))}
                      {proportion && (
                        <td className="ja-cell-number">
                          {formatShare(row.values[0], total)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      ) : (
        <div className="ja-chart-empty">
          <svg
            aria-hidden="true"
            width="26"
            height="26"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 4v16h16M8 15v2m4-5v5m4-8v8" />
          </svg>
          <p>{a.chart.empty}</p>
        </div>
      )}
    </section>
  );
}
