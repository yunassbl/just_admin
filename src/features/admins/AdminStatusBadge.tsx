import type { AdminStatus } from '../../api/contracts';
import { labels as l } from '../../config/labels';

export function AdminStatusBadge({ status }: { status: AdminStatus }) {
  return (
    <span
      className={`ja-badge ja-admin-status ${
        status === 'active' ? 'is-active' : 'is-inactive'
      }`}
    >
      {l.adminStatus[status]}
    </span>
  );
}
