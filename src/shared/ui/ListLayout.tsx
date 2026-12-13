import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEventHandler, HTMLAttributes, ReactNode } from 'react';
import type { Pagination as PageInfo } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { number } from './format';
import './list-layout.css';

let nextTableId = 0;

export function TableRegion({
  children,
  'aria-describedby': describedBy,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  const region = useRef<HTMLDivElement>(null);
  const [hintId] = useState(() => `ja-table-hint-${++nextTableId}`);
  const [layout, setLayout] = useState<'fit' | 'scroll'>();
  const scrollable = layout === 'scroll';
  useLayoutEffect(() => {
    const node = region.current;
    if (!node) return;
    const table = node.querySelector('table');
    const header = table?.tHead;
    const firstCell = header?.rows[0]?.cells[0];
    let frame = 0;
    const updateHeaderShadow = () => {
      const top = firstCell ? parseFloat(getComputedStyle(firstCell).top) : NaN;
      node.toggleAttribute(
        'data-header-stuck',
        Boolean(
          firstCell &&
            header &&
            header.getBoundingClientRect().top < top &&
            Math.abs(firstCell.getBoundingClientRect().top - top) < 1
        )
      );
    };
    const updateEndShadow = () => {
      node.toggleAttribute(
        'data-end-overlap',
        node.scrollWidth - node.clientWidth - Math.abs(node.scrollLeft) > 1
      );
    };
    const scheduleHeaderShadow = () => {
      if (!frame)
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          updateHeaderShadow();
        });
    };
    const measure = () => {
      setLayout(node.scrollWidth > node.clientWidth ? 'scroll' : 'fit');
      if (header)
        node.style.setProperty(
          '--ja-table-head-height',
          `${header.getBoundingClientRect().height}px`
        );
      updateHeaderShadow();
      updateEndShadow();
    };
    measure();
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(measure);
    observer?.observe(node);
    if (table) observer?.observe(table);
    if (header) observer?.observe(header);
    window.addEventListener('resize', measure);
    if (layout === 'fit')
      window.addEventListener('scroll', scheduleHeaderShadow, {
        passive: true,
      });
    else if (layout === 'scroll')
      node.addEventListener('scroll', updateEndShadow, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', scheduleHeaderShadow);
      node.removeEventListener('scroll', updateEndShadow);
      window.cancelAnimationFrame(frame);
    };
  }, [children, layout]);
  return (
    <>
      {scrollable && (
        <p id={hintId} className="ja-table-hint">
          <span aria-hidden="true">↔ </span>
          {l.tableScrollHint}
        </p>
      )}
      <div
        ref={region}
        className={
          layout === 'fit' ? 'ja-table-scroll is-fit' : 'ja-table-scroll'
        }
        role="region"
        tabIndex={0}
        aria-label={l.tableRegion}
        aria-describedby={
          [describedBy, scrollable ? hintId : ''].filter(Boolean).join(' ') ||
          undefined
        }
        {...props}
      >
        {children}
      </div>
    </>
  );
}

export function ResultsToolbar({
  title,
  total,
  unit = l.countUnit,
  selection,
  children,
}: {
  title: string;
  total: number;
  unit?: string;
  selection?: { count: number; id: string };
  children?: ReactNode;
}) {
  return (
    <div className="ja-results-toolbar">
      <div className="ja-results-info">
        {/* The table's caption supplies the accessible name. */}
        <span aria-hidden="true" className="ja-results-title">
          {title}
        </span>
        <span className="ja-results-total">
          {number.format(total)}
          {unit}
        </span>
        {selection && selection.count > 0 && (
          <span className="ja-results-selection">
            <span aria-hidden="true">· </span>
            <span id={selection.id}>
              {l.itemList.selected(selection.count)}
            </span>
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

export function PageSizeSelect({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string;
  options: readonly (string | number)[];
  value: string;
  disabled: boolean;
  onChange: ChangeEventHandler<HTMLSelectElement>;
}) {
  return (
    <select
      className="ja-list-select"
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={onChange}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {l.itemList.perPageOption(option)}
        </option>
      ))}
    </select>
  );
}

function visiblePages(page: number, pages: number): number[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, index) => index + 1);
  const start = Math.max(2, Math.min(page - 1, pages - 3));
  return [1, start, start + 1, start + 2, pages];
}

function PageArrow({ direction }: { direction: 'previous' | 'next' }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="12"
      height="12"
      viewBox="0 0 12 12"
    >
      <path
        d={
          direction === 'previous' ? 'M7 2.5 3.5 6 7 9.5' : 'M5 2.5 8.5 6 5 9.5'
        }
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Pagination({
  pagination: { page, pages, total },
  disabled,
  onPage,
  pageSize,
}: {
  pagination: PageInfo;
  disabled: boolean;
  onPage: (page: number) => void;
  pageSize?: ReactNode;
}) {
  const showPages = pages > 1;
  if (!pageSize && !showPages) return null;
  const locked = disabled || page > pages;
  const numbers = visiblePages(page, pages);

  return (
    <div className="ja-pagination">
      {pageSize}
      {showPages && (
        <nav className="ja-page-controls" aria-label={l.pagination.label}>
          <button
            type="button"
            disabled={locked || page <= 1}
            onClick={() => onPage(page - 1)}
          >
            <PageArrow direction="previous" />
            {l.previous}
          </button>
          <span className="ja-page-position">
            {number.format(page)} / {number.format(pages)}
          </span>
          <div className="ja-page-numbers">
            {numbers.map((value, index) => (
              <Fragment key={value}>
                {index > 0 && value - numbers[index - 1] > 1 && (
                  <span className="ja-page-gap" aria-hidden="true">
                    …
                  </span>
                )}
                <button
                  type="button"
                  aria-current={value === page ? 'page' : undefined}
                  aria-label={l.pagination.page(number.format(value))}
                  disabled={locked || !total}
                  onClick={() => {
                    if (value !== page) onPage(value);
                  }}
                >
                  {number.format(value)}
                </button>
              </Fragment>
            ))}
          </div>
          <button
            type="button"
            disabled={locked || page >= pages}
            onClick={() => onPage(page + 1)}
          >
            {l.next}
            <PageArrow direction="next" />
          </button>
        </nav>
      )}
    </div>
  );
}

export function OutOfRangeNotice({
  pages,
  disabled,
  onFirstPage,
}: {
  pages: number;
  disabled: boolean;
  onFirstPage: () => void;
}) {
  return (
    <div role="status">
      <p>{l.itemList.outOfRange(Math.max(1, pages))}</p>
      <button type="button" disabled={disabled} onClick={onFirstPage}>
        {l.itemList.firstPage}
      </button>
    </div>
  );
}
