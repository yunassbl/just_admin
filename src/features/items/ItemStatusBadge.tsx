import type { ItemStatus } from '../../api/contracts';
import { labels as l } from '../../config/labels';

export function ItemStatusBadge({ status }: { status: ItemStatus }) {
  return <span className={`ja-badge is-${status}`}>{l.status[status]}</span>;
}
