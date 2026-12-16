import type { Category } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import type { ItemDraft } from './itemForm';
import { itemLabels as t } from './itemLabels';

const placeholders: Partial<Record<keyof ItemDraft, string>> = {
  name: l.formPlaceholder.itemName,
  ownerName: l.formPlaceholder.name,
  ownerEmail: l.formPlaceholder.email,
  ownerPhone: l.formPlaceholder.phone,
};

export function ItemFields({
  draft,
  categories,
  originalCategoryId,
  fields,
  disabled,
  onChange,
}: {
  draft: ItemDraft;
  categories: Category[];
  originalCategoryId?: number;
  fields: Record<string, string>;
  disabled: boolean;
  onChange: <K extends keyof ItemDraft>(key: K, value: ItemDraft[K]) => void;
}) {
  const error = (key: keyof ItemDraft) =>
    fields[key] ? (
      <small className="ja-field-error" id={`item-${key}-error`} role="alert">
        {fields[key]}
      </small>
    ) : null;
  const aria = (key: keyof ItemDraft) => ({
    'aria-invalid': !!fields[key],
    'aria-describedby': fields[key] ? `item-${key}-error` : undefined,
  });
  const input = (
    key: keyof Omit<ItemDraft, 'status' | 'memo'>,
    label: string,
    type: 'text' | 'email' | 'tel' | 'number' | 'date' = 'text',
    required = false
  ) => (
    <div className="ja-edit-field">
      <label htmlFor={`item-${key}`}>
        {label} {required && <span aria-hidden="true">*</span>}
      </label>
      <input
        id={`item-${key}`}
        type={type}
        value={draft[key]}
        data-empty={
          type === 'date' && !draft[key] ? l.formPlaceholder.date : undefined
        }
        placeholder={placeholders[key]}
        required={required}
        disabled={disabled}
        min={key === 'limit' ? 1 : type === 'number' ? 0 : undefined}
        step={type === 'number' ? 1 : undefined}
        {...aria(key)}
        onChange={(event) => onChange(key, event.target.value)}
      />
      {error(key)}
    </div>
  );
  const options = categories.filter(
    (category) => category.isActive || category.id === originalCategoryId
  );
  return (
    <>
      <section className="ja-card">
        <h2>{l.sectionOne}</h2>
        <div className="ja-form-grid">
          {input('name', l.itemName, 'text', true)}
          <div className="ja-edit-field">
            <label htmlFor="item-categoryId">
              {t.category} <span aria-hidden="true">*</span>
            </label>
            <select
              id="item-categoryId"
              required
              value={draft.categoryId}
              disabled={disabled}
              {...aria('categoryId')}
              onChange={(event) => onChange('categoryId', event.target.value)}
            >
              <option value="">{t.selectCategory}</option>
              {options.map((category) => (
                <option value={category.id} key={category.id}>
                  {category.name}
                  {!category.isActive ? ` (${t.categoryInactive})` : ''}
                </option>
              ))}
            </select>
            {error('categoryId')}
          </div>
          <div className="ja-edit-field">
            <label htmlFor="item-status">
              {l.state} <span aria-hidden="true">*</span>
            </label>
            <select
              id="item-status"
              value={draft.status}
              required
              disabled={disabled}
              {...aria('status')}
              onChange={(event) =>
                onChange('status', event.target.value as ItemDraft['status'])
              }
            >
              {Object.entries(l.status).map(([value, label]) => (
                <option value={value} key={value}>
                  {label}
                </option>
              ))}
            </select>
            {error('status')}
          </div>
          {input('startDate', t.startDate, 'date')}
        </div>
      </section>
      <section className="ja-card">
        <h2>{l.sectionTwo}</h2>
        <div className="ja-form-grid">
          {input('ownerName', t.ownerName)}
          {input('ownerEmail', t.ownerEmail, 'email')}
          {input('ownerPhone', t.ownerPhone, 'tel')}
        </div>
      </section>
      <section className="ja-card">
        <h2>{t.sectionThree}</h2>
        <div className="ja-form-grid">
          {input('amount', t.amount, 'number', true)}
          {input('limit', t.limit, 'number', true)}
          <div className="ja-edit-field is-wide">
            <label htmlFor="item-memo">{l.memo}</label>
            <textarea
              id="item-memo"
              rows={3}
              placeholder={l.formPlaceholder.memo}
              maxLength={200}
              value={draft.memo}
              disabled={disabled}
              {...aria('memo')}
              onChange={(event) => onChange('memo', event.target.value)}
            />
            {error('memo')}
          </div>
        </div>
      </section>
    </>
  );
}
