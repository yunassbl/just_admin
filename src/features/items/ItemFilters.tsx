import type { FormEvent, Ref } from 'react';
import type { Category } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import type { ItemFilters as Values } from '../../shared/items';
import {
  FilterActions,
  FilterInput,
  FilterRange,
} from '../../shared/ui/FilterForm';

export function ItemFilters({
  values,
  setValues,
  fields,
  categories,
  categoriesLoading = false,
  appliedCount,
  formRef,
  submit,
  reset,
}: {
  values: Values;
  setValues: (values: Values) => void;
  fields: Record<string, string>;
  categories: Category[];
  categoriesLoading?: boolean;
  appliedCount: number;
  formRef?: Ref<HTMLFormElement>;
  submit: (event: FormEvent) => void;
  reset: () => void;
}) {
  const input = (
    name: 'q' | 'createdFrom' | 'createdTo' | 'amountMin' | 'amountMax',
    label: string,
    options?: { type?: 'date'; placeholder?: string; unit?: string }
  ) => (
    <FilterInput
      label={label}
      inRange={name !== 'q'}
      inputMode={options?.unit ? 'numeric' : undefined}
      value={values[name]}
      error={fields[name]}
      onChange={(e) => setValues({ ...values, [name]: e.target.value })}
      {...options}
    />
  );
  const statuses = values.status.split(',').filter(Boolean);
  const statusOptions = [
    ...Object.entries(l.status),
    ...Array.from(new Set(statuses))
      .filter(
        (status) => !Object.prototype.hasOwnProperty.call(l.status, status)
      )
      .map((status) => [status, l.itemList.unknownStatus(status)]),
  ];
  return (
    <form
      ref={formRef}
      className="ja-item-filters ja-item-search"
      onSubmit={submit}
      noValidate
    >
      {input('q', l.itemList.keyword, {
        placeholder: l.itemList.keywordPlaceholder,
      })}
      <fieldset
        className="ja-filter-statuses"
        aria-invalid={!!fields.status}
        aria-describedby={fields.status ? 'filter-status-error' : undefined}
      >
        <legend>{l.itemList.statuses}</legend>
        <div className="ja-filter-chips">
          {statusOptions.map(([status, label]) => (
            <label key={status} className="ja-filter-chip ja-choice-option">
              <input
                className="ja-sr-only"
                type="checkbox"
                checked={statuses.includes(status)}
                onChange={(e) =>
                  setValues({
                    ...values,
                    status: e.target.checked
                      ? [...statuses, status].join(',')
                      : statuses.filter((value) => value !== status).join(','),
                  })
                }
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        {fields.status && (
          <small id="filter-status-error" className="ja-field-error">
            {fields.status}
          </small>
        )}
      </fieldset>
      <label className="ja-edit-field">
        <span>{l.itemList.category}</span>
        <select
          value={values.categoryId}
          onChange={(e) => setValues({ ...values, categoryId: e.target.value })}
          aria-label={l.itemList.category}
          aria-invalid={!!fields.categoryId}
          aria-describedby={
            fields.categoryId ? 'filter-category-error' : undefined
          }
        >
          <option value="">{l.itemList.all}</option>
          {values.categoryId &&
            !categories.some(
              (category) => String(category.id) === values.categoryId
            ) && (
              <option value={values.categoryId}>
                {categoriesLoading
                  ? l.loading
                  : l.itemList.unknownCategory(values.categoryId)}
              </option>
            )}
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
              {category.isActive ? '' : ` (${l.item.categoryInactive})`}
            </option>
          ))}
        </select>
        {fields.categoryId && (
          <small id="filter-category-error" className="ja-field-error">
            {fields.categoryId}
          </small>
        )}
      </label>
      <FilterRange
        title={l.itemList.dates}
        start={input('createdFrom', l.itemList.from, { type: 'date' })}
        end={input('createdTo', l.itemList.to, { type: 'date' })}
      />
      <FilterRange
        title={l.itemList.amounts}
        start={input('amountMin', l.itemList.minimum, {
          placeholder: l.itemList.minimum,
          unit: l.moneyUnit,
        })}
        end={input('amountMax', l.itemList.maximum, {
          placeholder: l.itemList.maximum,
          unit: l.moneyUnit,
        })}
      />
      <FilterActions count={appliedCount} reset={reset} />
    </form>
  );
}
