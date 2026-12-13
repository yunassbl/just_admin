import type { ComponentPropsWithRef } from 'react';
import { labels as l } from '../../../config/labels';

type Props = Omit<ComponentPropsWithRef<'input'>, 'type'> & {
  revealed: boolean;
  onToggle: () => void;
};

export function PasswordInput({ revealed, onToggle, ...props }: Props) {
  const label = revealed
    ? l.passwordVisibility.hide
    : l.passwordVisibility.show;
  return (
    <div className="ja-password-input">
      <input {...props} type={revealed ? 'text' : 'password'} />
      <button
        type="button"
        className="ja-password-toggle"
        aria-label={label}
        aria-pressed={revealed}
        aria-controls={props.id}
        disabled={props.disabled}
        onClick={onToggle}
        title={label}
      >
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
          {revealed && <path d="m3 3 18 18" />}
        </svg>
      </button>
    </div>
  );
}
