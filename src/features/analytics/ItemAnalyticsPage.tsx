import type { PublicApiClient } from '../../api/client';
import type {
  ItemAnalyticsData,
  ItemAnalyticsRange,
} from '../../api/contracts';
import { analyticsLabels as a } from '../../config/analyticsLabels';
import { labels as l } from '../../config/labels';
import { StatTiles } from '../../shared/ui/StatTiles';
import { parseItemAnalyticsRange } from '../../shared/analytics';
import { number } from '../../shared/ui/format';
import {
  AnalyticsPage,
  bucketLabel,
  compactBucket,
  count,
  money,
} from './AnalyticsPage';
import { AnalyticsChart } from './AnalyticsChart';
import type { ChartRow } from './AnalyticsChart';
import { formatShare } from './chartData';

const ranges = ['30d', '90d', '1y'] as const;
const statusColors = {
  active: '1',
  pending: '2',
  paused: '3',
  closed: '4',
} as const;
const chart = a.items;

function ItemCharts({
  data,
  range,
}: {
  data: ItemAnalyticsData;
  range: ItemAnalyticsRange;
}) {
  const { kpis } = data;
  const trend = kpis.created
    ? data.trend.map(({ bucket, count }) => ({
        label: bucketLabel(bucket, range),
        shortLabel: compactBucket(bucket, range),
        values: [count],
      }))
    : [];
  const statuses: ChartRow[] = kpis.created
    ? Object.entries(statusColors).map(([key, color]) => {
        const status = key as keyof typeof statusColors;
        return {
          label: l.status[status],
          color,
          values: [
            data.byStatus.find((row) => row.status === status)?.count ?? 0,
          ],
        };
      })
    : [];

  return (
    <>
      <StatTiles
        metrics={[
          { label: chart.created, value: kpis.created, unit: l.countUnit },
          { label: chart.active, value: kpis.active, unit: l.countUnit },
          { label: chart.amount, value: kpis.amountTotal, unit: l.moneyUnit },
          { label: chart.overLimit, value: kpis.overLimit, unit: l.countUnit },
        ]}
      />
      <div className="ja-analytics-grid">
        <AnalyticsChart
          title={chart.trend}
          description={chart.trendHint}
          kind="line"
          rows={trend}
          series={[{ label: chart.created, format: count }]}
          labelHeading={l.datetime}
          centerLabels
        />
        <AnalyticsChart
          title={chart.status}
          description={chart.statusHint}
          kind="proportion"
          rows={statuses}
          series={[{ label: l.countUnit, format: count }]}
          labelHeading={l.state}
          centerLabels
        />
        <AnalyticsChart
          title={chart.category}
          description={chart.categoryHint}
          kind="bar"
          rows={data.byCategory.map((category) => ({
            label: category.name,
            values: [category.amount],
          }))}
          series={[{ label: l.amount, format: money }]}
          labelHeading={l.categories}
        />
        <AnalyticsChart
          title={chart.nearLimit}
          description={chart.nearLimitHint}
          kind="gauge"
          rows={data.nearLimit.map(({ id, code, name, usage, limit }) => {
            const percent = limit > 0 ? (usage / limit) * 100 : 0;
            return {
              label: name,
              secondaryLabel: code,
              values: [limit === 0 && usage > 0 ? Infinity : percent],
              valueText: `${number.format(usage)} / ${number.format(limit)}`,
              valueNote: limit > 0 ? formatShare(usage, limit) : undefined,
              to: `/items/${id}`,
            };
          })}
          series={[{ label: chart.usage }]}
          labelHeading={l.itemName}
        />
      </div>
    </>
  );
}

export function ItemAnalyticsPage({ api }: { api: PublicApiClient }) {
  return (
    <AnalyticsPage<ItemAnalyticsData, ItemAnalyticsRange>
      api={api}
      path="/analytics/items"
      title={a.itemTitle}
      ranges={ranges}
      parseRange={parseItemAnalyticsRange}
    >
      {(data, range) => <ItemCharts data={data} range={range} />}
    </AnalyticsPage>
  );
}
