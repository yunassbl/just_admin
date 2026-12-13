import { Link } from 'react-router';
import { labels as l } from '../../config/labels';

export function BackToList({ to }: { to: string }) {
  return (
    <Link className="ja-button" to={to}>
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M13 8H3m0 0 4-4M3 8l4 4" />
      </svg>
      {l.list}
    </Link>
  );
}
