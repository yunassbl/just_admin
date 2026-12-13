import type { ReactNode } from 'react';

export function DetailsList({
  fields,
  id,
}: {
  fields: ReadonlyArray<readonly [label: string, value: ReactNode]>;
  id?: string;
}) {
  return (
    <dl className="ja-details" id={id}>
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            {value == null || value === '' || value === '-' ? (
              <span className="ja-muted">-</span>
            ) : (
              value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
