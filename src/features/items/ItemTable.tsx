import { Fragment, useRef, useEffect } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { Category, Item } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { DetailsList } from '../../shared/ui/DetailsList';
import { useDate, number } from '../../shared/ui/format';
import { TableRegion } from '../../shared/ui/ListLayout';
import { ItemStatusBadge } from './ItemStatusBadge';
import { maskEmail, maskName, maskPhone } from './listPresentation';

function ItemCreatedAt({ value }: { value: string }) {
  const date = useDate();
  const formatted = date(value);
  const dateEnd = formatted.lastIndexOf('. ') + 1;
  if (!dateEnd) return <>{formatted}</>;
  return (
    <time dateTime={value} className="ja-item-created">
      {formatted.slice(0, dateEnd)}{' '}
      <span className="ja-muted">{formatted.slice(dateEnd + 1)}</span>
    </time>
  );
}

export function ItemTable({
  rows,
  emptyRow,
  categories,
  from,
  selectable,
  selected,
  onSelect,
  expanded,
  onExpand,
  sort,
  onSort,
  disabled,
}: {
  rows: Item[];
  emptyRow?: ReactNode;
  categories: Category[];
  from: string;
  selectable: boolean;
  selected: number[];
  onSelect: (ids: number[]) => void;
  expanded: number[];
  onExpand: (ids: number[]) => void;
  sort: string;
  onSort: (field: string) => void;
  disabled: boolean;
}) {
  const all = rows.length > 0 && rows.every((row) => selected.includes(row.id));
  const check = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (check.current)
      check.current.indeterminate = !all && selected.length > 0;
  }, [all, selected.length]);
  const header = (field: string, text: string, className?: string) => (
    <th
      scope="col"
      className={className}
      aria-sort={
        sort.startsWith(`${field}:`)
          ? sort.endsWith(':asc')
            ? 'ascending'
            : 'descending'
          : 'none'
      }
    >
      <button
        type="button"
        className="ja-sort-button"
        onClick={() => onSort(field)}
        disabled={disabled}
      >
        {text}
        {sort.startsWith(`${field}:`)
          ? sort.endsWith(':asc')
            ? ' ↑'
            : ' ↓'
          : ' ↕'}
      </button>
    </th>
  );
  return (
    <TableRegion>
      <table className="ja-item-table">
        <caption className="ja-sr-only">
          {l.items} {l.itemList.list}
        </caption>
        <thead>
          <tr>
            {selectable && (
              <th scope="col" className="ja-cell-center">
                <input
                  ref={check}
                  type="checkbox"
                  aria-label={l.itemList.selectPage}
                  checked={all}
                  disabled={disabled || !rows.length}
                  onChange={(e) =>
                    onSelect(e.target.checked ? rows.map((row) => row.id) : [])
                  }
                />
              </th>
            )}
            <th scope="col" className="ja-item-code ja-cell-center">
              {l.code}
            </th>
            {header('name', l.itemName, 'ja-item-name')}
            <th scope="col">{l.item.category}</th>
            <th scope="col" className="ja-cell-center">
              {l.state}
            </th>
            <th scope="col" className="ja-cell-center">
              {l.item.ownerName}
            </th>
            <th scope="col" className="ja-cell-center">
              {l.item.ownerPhone}
            </th>
            {header('amount', l.item.amount, 'ja-cell-number')}
            <th scope="col" className="ja-cell-center">
              {l.itemList.usageLimit}
            </th>
            {header('createdAt', l.item.createdAt, 'ja-cell-center')}
            <th scope="col" className="ja-item-actions ja-table-actions">
              {l.itemList.extra}
            </th>
          </tr>
        </thead>
        <tbody>
          {emptyRow}
          {rows.map((row) => (
            <Fragment key={row.id}>
              <tr data-selected={selected.includes(row.id) || undefined}>
                {selectable && (
                  <td className="ja-cell-center">
                    <input
                      type="checkbox"
                      aria-label={`${row.code} ${l.itemList.selectRow}`}
                      checked={selected.includes(row.id)}
                      disabled={disabled}
                      onChange={(e) =>
                        onSelect(
                          e.target.checked
                            ? [...selected, row.id]
                            : selected.filter((id) => id !== row.id)
                        )
                      }
                    />
                  </td>
                )}
                <td className="ja-item-code ja-cell-center">
                  <Link
                    to={`/items/${row.id}?from=${encodeURIComponent(from)}`}
                  >
                    {row.code}
                  </Link>
                </td>
                <td className="ja-item-name">
                  <span title={row.name}>{row.name}</span>
                </td>
                <td>
                  {categories.find((c) => c.id === row.categoryId)?.name ?? '-'}
                  {categories.some(
                    (c) => c.id === row.categoryId && !c.isActive
                  ) && ` (${l.item.categoryInactive})`}
                </td>
                <td className="ja-cell-center">
                  <ItemStatusBadge status={row.status} />
                </td>
                <td className="ja-cell-center">{maskName(row.ownerName)}</td>
                <td className="ja-cell-center">{maskPhone(row.ownerPhone)}</td>
                <td className="ja-cell-number">
                  {number.format(row.amount)}
                  {l.moneyUnit}
                </td>
                <td
                  className={
                    row.usage > row.limit
                      ? 'ja-cell-center ja-usage-over'
                      : 'ja-cell-center'
                  }
                >
                  <progress
                    className="ja-usage-progress"
                    data-over-limit={row.usage > row.limit || undefined}
                    aria-label={`${row.code} ${l.item.usage}`}
                    max={row.limit}
                    value={Math.min(row.usage, row.limit)}
                  />{' '}
                  <span>
                    {number.format(row.usage)} / {number.format(row.limit)}
                    {row.usage > row.limit && ` · ${l.itemList.exceeded}`}
                  </span>
                </td>
                <td className="ja-cell-center">
                  <ItemCreatedAt value={row.createdAt} />
                </td>
                <td className="ja-item-actions ja-table-actions">
                  <button
                    type="button"
                    aria-label={`${row.code} ${
                      expanded.includes(row.id)
                        ? l.itemList.collapse
                        : l.itemList.expand
                    }`}
                    aria-expanded={expanded.includes(row.id)}
                    aria-controls={`item-extra-${row.id}`}
                    onClick={() =>
                      onExpand(
                        expanded.includes(row.id)
                          ? expanded.filter((id) => id !== row.id)
                          : [...expanded, row.id]
                      )
                    }
                  >
                    {expanded.includes(row.id)
                      ? l.itemList.collapse
                      : l.itemList.expand}
                  </button>
                </td>
              </tr>
              {expanded.includes(row.id) && (
                <tr
                  className="ja-item-expanded"
                  data-selected={selected.includes(row.id) || undefined}
                >
                  {selectable && <td />}
                  <td colSpan={10}>
                    <DetailsList
                      id={`item-extra-${row.id}`}
                      fields={[
                        [l.email, maskEmail(row.ownerEmail)],
                        [l.item.startDate, row.startDate],
                        [l.memo, row.memo],
                      ]}
                    />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </TableRegion>
  );
}
