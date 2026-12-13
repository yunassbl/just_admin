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
  return (
    <div className={`ja-kpis${size}${columns}`}>
      {metrics.map(({ label, value, unit }) => {
        const displayed = number.format(value);
        return (
          <section className="ja-card" key={label}>
            <p className="ja-muted">{label}</p>
            <strong
              style={
                {
                  '--ja-stat-chars': displayed.length + unit.length,
                } as CSSProperties
              }
            >
              {displayed}
              <small>{unit}</small>
            </strong>
          </section>
        );
      })}
      {children}
    </div>
  );
}
