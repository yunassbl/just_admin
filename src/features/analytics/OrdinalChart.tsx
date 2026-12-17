import { Link } from 'react-router';
import { analyticsLabels as a } from '../../config/analyticsLabels';
import { formatShare, formatValue } from './chartData';
import type { ChartRow, ChartSeries } from './chartData';

export function OverflowLabel({ note }: { note?: string }) {
  return (
    <span className="ja-chart-overflow">
      <span aria-hidden="true">!</span>
      {note ? `${note} ${a.chart.overflow}` : a.chart.overflow}
    </span>
  );
}

export function GaugeValue({ row }: { row: ChartRow }) {
  return (
    <>
      {row.valueText}
      <span className="ja-chart-gauge-note">
        {row.values[0] > 100 ? (
          <OverflowLabel note={row.valueNote} />
        ) : (
          row.valueNote
        )}
      </span>
    </>
  );
}

export function ChartRowLabel({
  row,
  tabIndex,
}: {
  row: ChartRow;
  tabIndex?: number;
}) {
  return (
    <>
      {row.to ? (
        <Link to={row.to} tabIndex={tabIndex}>
          {row.label}
        </Link>
      ) : (
        row.label
      )}
      {row.secondaryLabel && (
        <small className="ja-chart-row-code ja-chart-mono">
          {row.secondaryLabel}
        </small>
      )}
    </>
  );
}

export function OrdinalChart({
  title,
  kind,
  rows,
  series,
  total,
  activeIndex,
  onPoint,
}: {
  title: string;
  kind: 'proportion' | 'bar' | 'gauge';
  rows: readonly ChartRow[];
  series: ChartSeries;
  total: number;
  activeIndex: number | null;
  onPoint: (index: number, pointerType: string) => void;
}) {
  const gauge = kind === 'gauge';
  const max = Math.max(1, ...rows.map((row) => row.values[0]));
  if (kind === 'proportion') {
    return (
      <div
        className="ja-chart-segments"
        role="img"
        aria-label={`${title}, ${a.chart.total} ${formatValue(series, total)}`}
      >
        {rows.map((row, index) => {
          const value = row.values[0];
          if (!value) return null;
          return (
            <div
              key={`${row.label}-${index}`}
              className="ja-chart-segment"
              data-chart-color={row.color ?? '1'}
              data-current={activeIndex === index || undefined}
              onPointerEnter={(event) => onPoint(index, event.pointerType)}
              style={{ flexGrow: value }}
            >
              <span className="ja-chart-segment-value">
                {formatShare(value, total)} · {formatValue(series, value)}
              </span>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <ul className="ja-chart-bars" aria-label={title}>
      {rows.map((row, index) => {
        const value = row.values[0];
        const over = gauge && value > 100;
        const fraction = value / max;
        const color = over ? 'critical' : row.color ?? series.color ?? '1';
        const displayed = row.valueText ?? formatValue(series, value);
        return (
          <li
            key={`${row.label}-${index}`}
            className={gauge ? 'ja-chart-bar' : 'ja-chart-bar is-ranked'}
            data-current={activeIndex === index || undefined}
            onPointerEnter={(event) => onPoint(index, event.pointerType)}
          >
            <span className={row.mono ? 'ja-chart-mono' : undefined}>
              <ChartRowLabel row={row} tabIndex={-1} />
            </span>
            {gauge ? (
              <>
                <span className="ja-chart-meter is-gauge" aria-hidden="true">
                  <span
                    data-chart-color={color}
                    style={{ inlineSize: `${Math.min(100, value)}%` }}
                  />
                </span>
                <strong>
                  <GaugeValue row={row} />
                </strong>
              </>
            ) : (
              <span className="ja-chart-bar-extent">
                <span
                  className="ja-chart-meter"
                  aria-hidden="true"
                  style={{
                    flexGrow: fraction,
                    inlineSize: `${fraction * 100}%`,
                  }}
                >
                  <span data-chart-color={color} />
                </span>
                <strong>{displayed}</strong>
                <span
                  className="ja-chart-bar-remainder"
                  aria-hidden="true"
                  style={{ flexGrow: 1 - fraction }}
                />
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
