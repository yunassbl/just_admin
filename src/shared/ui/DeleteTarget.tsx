import type { ReactNode } from 'react';
import { labels as l } from '../../config/labels';

export function DeleteTarget({
  fields,
}: {
  fields: ReadonlyArray<readonly [label: string, value: ReactNode]>;
}) {
  return (
    <div className="ja-delete-target">
      <p>{l.deleteTarget}</p>
      <dl>
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
