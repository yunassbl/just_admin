import type { CSSProperties, ReactNode } from 'react';
import { number } from './format';

interface Metric {
  label: string;
  value: number;
  unit: string;
}

export function StatTiles({
  metrics,
  compact = false,
  children,
}: {
  metrics: readonly Metric[];
  compact?: boolean;
  children?: ReactNode;
}) {
  const size = compact ? ' is-compact' : '';
  const columns = metrics.length === 5 ? ' has-five' : '';
  const tiles = metrics.map(({ label, value, unit }) => {
    const displayed = number.format(value);
    return { label, displayed, unit, length: displayed.length + unit.length };
  });
  const longest = Math.max(1, ...tiles.map((tile) => tile.length));
  return (
    <div
      className={`ja-kpis${size}${columns}`}
      style={{ '--ja-stat-longest': longest } as CSSProperties}
    >
      {tiles.map(({ label, displayed, unit, length }) => (
        <section className="ja-card" key={label}>
          <p className="ja-muted">{label}</p>
          <strong style={{ '--ja-stat-chars': length } as CSSProperties}>
            {displayed}
            <small>{unit}</small>
          </strong>
        </section>
      ))}
      {children}
    </div>
  );
}
