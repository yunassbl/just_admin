import type { MouseEventHandler } from 'react';
import { Link } from 'react-router';
import { APP_NAME, branding } from '../config/app';

export function MenuBrand({
  label,
  expanded,
  controls,
  opensDialog,
  onToggle,
}: {
  label: string;
  expanded?: boolean;
  controls?: string;
  opensDialog?: boolean;
  onToggle: MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <div className="ja-menu-brand">
      <button
        type="button"
        className="ja-menu-toggle"
        aria-label={label}
        title={label}
        aria-expanded={expanded}
        aria-controls={controls}
        aria-haspopup={opensDialog ? 'dialog' : undefined}
        onClick={onToggle}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M2.5 4.5h13m-13 4.5h13m-13 4.5h13" />
        </svg>
      </button>
      <Link
        className="ja-brand"
        to="/dashboard"
        aria-label={APP_NAME}
        title={APP_NAME}
      >
        <span aria-hidden="true">{branding.mark}</span>
        <b className="ja-brand-name">{APP_NAME}</b>
      </Link>
    </div>
  );
}
