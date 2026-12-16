import { useId } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { labels as l } from '../../config/labels';
import { isDateOnly } from '../items';

export function FilterInput({
  label,
  type = 'text',
  value,
  inRange = false,
  unit,
  error,
  'aria-describedby': describedBy,
  ...input
}: Omit<ComponentPropsWithoutRef<'input'>, 'value'> & {
  label: string;
  value: string;
  inRange?: boolean;
  unit?: string;
  error?: string;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <label className="ja-edit-field">
      {!inRange && <span>{label}</span>}
      <span className={`ja-filter-input${unit ? ' ja-filter-unit-field' : ''}`}>
        <input
          {...input}
          type={type === 'date' && value && !isDateOnly(value) ? 'text' : type}
          value={value}
          data-empty={
            type === 'date' && !value ? l.formPlaceholder.date : undefined
          }
          aria-label={label}
          aria-invalid={Boolean(error)}
          aria-describedby={
            [describedBy, error && errorId].filter(Boolean).join(' ') ||
            undefined
          }
        />
        {unit && <span aria-hidden="true">{unit}</span>}
      </span>
      {error && (
        <small className="ja-field-error" id={errorId}>
          {error}
        </small>
      )}
    </label>
  );
}

export function FilterRange({
  title,
  start,
  end,
}: {
  title: string;
  start: ReactNode;
  end: ReactNode;
}) {
  return (
    <fieldset className="ja-filter-range">
      <legend>{title}</legend>
      <div className="ja-filter-range-fields">
        {start}
        <span aria-hidden="true">~</span>
        {end}
      </div>
    </fieldset>
  );
}

export function FilterActions({
  count,
  reset,
  disabled = false,
  hint,
}: {
  count: number;
  reset: () => void;
  disabled?: boolean;
  hint?: { id: string; text: string };
}) {
  return (
    <div className="ja-filter-actions">
      {(hint || count > 0) && (
        <div className="ja-filter-info ja-muted">
          {hint && (
            <p id={hint.id} className="ja-filter-hint">
              <svg
                aria-hidden="true"
                focusable="false"
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
              >
                <circle cx="8" cy="8" r="6.5" />
                <path d="M8 7.5v3.75M8 4.75v.25" />
              </svg>
              <span>{hint.text}</span>
            </p>
          )}
          {count > 0 && <span>{l.filter.applied(count)}</span>}
        </div>
      )}
      <div className="ja-row-actions">
        <button type="button" onClick={reset} disabled={disabled}>
          {l.itemList.reset}
        </button>
        <button className="ja-primary" type="submit" disabled={disabled}>
          {l.search}
        </button>
      </div>
    </div>
  );
}
