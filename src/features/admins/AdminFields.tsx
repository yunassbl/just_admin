import type { AdminCreateInput, AdminUpdateInput } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { adminLabels as t } from './adminLabels';

export function AdminFields({
  value,
  fields,
  disabled,
  self = false,
  onChange,
}: {
  value: AdminCreateInput | AdminUpdateInput;
  fields: Record<string, string>;
  disabled: boolean;
  self?: boolean;
  onChange: (key: string, value: string) => void;
}) {
  const input = (key: 'email' | 'name', label: string, type = 'text') => (
    <div className="ja-edit-field">
      <label htmlFor={`admin-${key}`}>
        {label} <span aria-hidden="true">*</span>
      </label>
      <input
        id={`admin-${key}`}
        type={type}
        placeholder={l.formPlaceholder[key]}
        value={key in value ? value[key as keyof typeof value] : ''}
        disabled={disabled}
        required
        maxLength={key === 'name' ? 20 : 254}
        autoComplete={key === 'email' ? 'off' : undefined}
        aria-invalid={!!fields[key]}
        aria-describedby={fields[key] ? `admin-${key}-error` : undefined}
        onChange={(event) => onChange(key, event.target.value)}
      />
      {fields[key] && (
        <small
          id={`admin-${key}-error`}
          role="alert"
          className="ja-field-error"
        >
          {fields[key]}
        </small>
      )}
    </div>
  );
  const select = (
    key: 'role' | 'status',
    text: string,
    options: Record<string, string>
  ) => (
    <div className="ja-edit-field">
      <label htmlFor={`admin-${key}`}>
        {text} <span aria-hidden="true">*</span>
      </label>
      <select
        id={`admin-${key}`}
        value={key in value ? value[key as keyof typeof value] : ''}
        disabled={disabled || self}
        required
        aria-invalid={!!fields[key]}
        aria-describedby={fields[key] ? `admin-${key}-error` : undefined}
        onChange={(event) => onChange(key, event.target.value)}
      >
        {Object.entries(options).map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
      {fields[key] && (
        <small
          id={`admin-${key}-error`}
          role="alert"
          className="ja-field-error"
        >
          {fields[key]}
        </small>
      )}
    </div>
  );
  return (
    <section className="ja-card">
      <div className="ja-form-grid">
        {'email' in value && input('email', l.email, 'email')}
        {input('name', l.name)}
        {select('role', l.role, l.roles)}
        {'status' in value && select('status', l.state, l.adminStatus)}
      </div>
      {self && <p className="ja-muted">{t.selfHint}</p>}
    </section>
  );
}
