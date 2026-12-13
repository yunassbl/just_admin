import type {
  AuditAnalyticsData,
  AuditAnalyticsRange,
  Item,
  ItemAnalyticsData,
  ItemAnalyticsRange,
} from '../api/contracts';
import {
  AUDIT_ANALYTICS_RANGES,
  ITEM_ANALYTICS_RANGES,
} from '../shared/analytics';
import { calendarDay, localDateRange, localDay } from '../shared/auditLogs';
import { ITEM_STATUSES } from '../shared/items';
import type { DemoState } from './models';

function period(now: number, length: number) {
  const today = localDay(now);
  const first = calendarDay(today) - length + 1;
  // UTC day ordinals enumerate calendar dates without stepping across DST in milliseconds.
  const days = Array.from({ length }, (_, index) =>
    new Date((first + index) * 86_400_000).toISOString().slice(0, 10)
  );
  return { days, ...localDateRange(days[0], today) };
}

function usageRate(item: Item) {
  // Version 1 demo snapshots can contain a zero limit.
  if (item.limit === 0) return item.usage > 0 ? Infinity : 0;
  return item.usage / item.limit;
}

export function itemAnalytics(
  state: DemoState,
  range: ItemAnalyticsRange,
  now: number
): ItemAnalyticsData {
  const { days, start, end } = period(now, ITEM_ANALYTICS_RANGES[range]);
  const counts = { active: 0, pending: 0, paused: 0, closed: 0 };
  const trend: ItemAnalyticsData['trend'] = [];
  const buckets = new Map<string, ItemAnalyticsData['trend'][number]>();
  const bucketWidth = range === '90d' ? 7 : 1;
  days.forEach((day, index) => {
    const startsBucket =
      range === '1y' ? day.endsWith('-01') : index % bucketWidth === 0;
    if (!index || startsBucket) trend.push({ bucket: day, count: 0 });
    buckets.set(day, trend[trend.length - 1]);
  });
  const categoryNames = new Map(
    state.categories.map(({ id, name }) => [id, name])
  );
  const categories = new Map<number, { amount: number; count: number }>();
  const items: Item[] = [];
  let amountTotal = 0;
  let overLimit = 0;
  for (const item of state.items) {
    const timestamp = Date.parse(item.createdAt);
    if (timestamp < start || timestamp >= end) continue;
    items.push(item);
    if (item.usage > item.limit) overLimit += 1;
    amountTotal += item.amount;
    counts[item.status] += 1;
    const bucket = buckets.get(localDay(timestamp));
    if (bucket) bucket.count += 1;
    const category = categories.get(item.categoryId) ?? { amount: 0, count: 0 };
    category.amount += item.amount;
    category.count += 1;
    categories.set(item.categoryId, category);
  }
  const kpis = {
    created: items.length,
    active: counts.active,
    amountTotal,
    overLimit,
  };
  const byStatus = ITEM_STATUSES.map((status) => ({
    status,
    count: counts[status],
  }));
  const sortedCategories = [...categories]
    .map(([categoryId, totals]) => ({
      categoryId,
      name: categoryNames.get(categoryId) ?? `#${categoryId}`,
      ...totals,
    }))
    .sort(
      (left, right) =>
        right.amount - left.amount || left.categoryId - right.categoryId
    );
  const byCategory: ItemAnalyticsData['byCategory'] = sortedCategories.slice(
    0,
    8
  );
  if (sortedCategories.length > 8) {
    const other = { categoryId: null, name: '기타', amount: 0, count: 0 };
    for (const { amount, count } of sortedCategories.slice(8)) {
      other.amount += amount;
      other.count += count;
    }
    byCategory.push(other);
  }
  const nearLimit = items
    .sort(
      (left, right) => usageRate(right) - usageRate(left) || left.id - right.id
    )
    .slice(0, 5)
    .map(({ id, code, name, usage, limit }) => ({
      id,
      code,
      name,
      usage,
      limit,
    }));
  return { kpis, trend, byStatus, byCategory, nearLimit };
}

export function auditAnalytics(
  state: DemoState,
  range: AuditAnalyticsRange,
  now: number
): AuditAnalyticsData {
  const { days, start, end } = period(now, AUDIT_ANALYTICS_RANGES[range]);
  const byDay = days.map((date) => ({ date, success: 0, failure: 0 }));
  const buckets = new Map(byDay.map((bucket) => [bucket.date, bucket]));
  const methods = new Map<
    AuditAnalyticsData['byMethod'][number]['method'],
    number
  >();
  const paths = new Map<string, number>();
  let success = 0;
  let failure = 0;
  for (const entry of state.auditLogs) {
    const timestamp = Date.parse(entry.createdAt);
    if (timestamp < start || timestamp >= end) continue;
    const bucket = buckets.get(localDay(timestamp));
    if (entry.statusCode >= 200 && entry.statusCode < 400) {
      success += 1;
      if (bucket) bucket.success += 1;
    } else {
      failure += 1;
      if (bucket) bucket.failure += 1;
    }
    const path = entry.path.replace(/\/\d+(?=\/|$)/g, '/:id');
    methods.set(entry.method, (methods.get(entry.method) ?? 0) + 1);
    paths.set(path, (paths.get(path) ?? 0) + 1);
  }
  const total = success + failure;
  const kpis = {
    total,
    success,
    failure,
    failureRate: total ? (failure / total) * 100 : 0,
  };
  const byMethod = [...methods].map(([method, count]) => ({ method, count }));
  byMethod.sort(
    (left, right) =>
      right.count - left.count || left.method.localeCompare(right.method)
  );
  const topPaths = [...paths]
    .map(([path, count]) => ({ path, count }))
    .sort(
      (left, right) =>
        right.count - left.count || left.path.localeCompare(right.path)
    )
    .slice(0, 5);
  return { kpis, byDay, byMethod, topPaths };
}
