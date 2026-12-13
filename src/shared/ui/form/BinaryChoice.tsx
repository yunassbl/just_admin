export function BinaryChoice({
  id,
  legend,
  onLabel,
  offLabel,
  value,
  disabled,
  hint,
  error,
  onChange,
}: {
  id: string;
  legend: string;
  onLabel: string;
  offLabel: string;
  value: boolean;
  disabled: boolean;
  hint?: string;
  error?: string;
  onChange: (value: boolean) => void;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <fieldset
      id={id}
      className="ja-edit-field ja-binary-choice"
      disabled={disabled}
      aria-invalid={Boolean(error)}
      aria-describedby={
        [hintId, errorId].filter(Boolean).join(' ') || undefined
      }
    >
      <legend>{legend}</legend>
      <div className="ja-binary-options">
        {([true, false] as const).map((option) => (
          <label key={String(option)} className="ja-choice-option">
            <input
              className="ja-sr-only"
              type="radio"
              name={id}
              value={String(option)}
              checked={value === option}
              aria-describedby={errorId}
              onChange={() => onChange(option)}
            />
            <span>{option ? onLabel : offLabel}</span>
          </label>
        ))}
      </div>
      {hint && (
        <small id={hintId} className="ja-muted">
          {hint}
        </small>
      )}
      {error && (
        <small id={errorId} role="alert" className="ja-field-error">
          {error}
        </small>
      )}
    </fieldset>
  );
}
