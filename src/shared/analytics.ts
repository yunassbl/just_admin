import type { AuditAnalyticsRange, ItemAnalyticsRange } from '../api/contracts';

export const ITEM_ANALYTICS_RANGES = {
  '30d': 30,
  '90d': 90,
  '1y': 365,
} as const;
export const AUDIT_ANALYTICS_RANGES = {
  '7d': 7,
  '14d': 14,
  '30d': 30,
} as const;

export function parseItemAnalyticsRange(
  value: string | null | undefined
): ItemAnalyticsRange {
  return value === '30d' || value === '1y' ? value : '90d';
}

export function parseAuditAnalyticsRange(
  value: string | null | undefined
): AuditAnalyticsRange {
  return value === '7d' || value === '30d' ? value : '14d';
}
