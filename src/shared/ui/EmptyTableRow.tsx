import type { ReactNode } from 'react';
import { labels as l } from '../../config/labels';
import './empty-table-row.css';

export function EmptyTableRow({
  columns,
  kind = 'unregistered',
  onReset,
  createAction,
  disabled,
}: {
  columns: number;
  kind?: 'unregistered' | 'filtered' | 'audit';
  onReset?: () => void;
  createAction?: ReactNode;
  disabled?: boolean;
}) {
  const hint =
    kind === 'unregistered'
      ? undefined
      : onReset
      ? l.emptyTable.filterHint
      : l.emptyTable.periodHint;

  return (
    <tr className="ja-empty-row">
      <td colSpan={columns}>
        <div className="ja-empty-content">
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
            <path d="M3 12l3-7h12l3 7v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z" />
            <path d="M3 12h5l2 3h4l2-3h5" />
          </svg>
          <p className="ja-empty-title">{l.emptyTable[kind]}</p>
          {hint && <p>{hint}</p>}
          {onReset ? (
            <button type="button" onClick={onReset} disabled={disabled}>
              {l.itemList.reset}
            </button>
          ) : (
            createAction
          )}
        </div>
      </td>
    </tr>
  );
}
