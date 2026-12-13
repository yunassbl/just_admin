import type { PublicApiClient } from '../../api/client';
import type {
  AuditAnalyticsData,
  AuditAnalyticsRange,
} from '../../api/contracts';
import { analyticsLabels as a } from '../../config/analyticsLabels';
import { labels as l } from '../../config/labels';
import { StatTiles } from '../../shared/ui/StatTiles';
import { parseAuditAnalyticsRange } from '../../shared/analytics';
import {
  AnalyticsPage,
  bucketLabel,
  compactBucket,
  count,
} from './AnalyticsPage';
import { AnalyticsChart } from './AnalyticsChart';

const ranges = ['7d', '14d', '30d'] as const;
const chart = a.audit;

function AuditCharts({
  data,
  range,
}: {
  data: AuditAnalyticsData;
  range: AuditAnalyticsRange;
}) {
  const { kpis } = data;
  const days = kpis.total
    ? data.byDay.map(({ date, success, failure }) => ({
        label: bucketLabel(date, range),
        shortLabel: compactBucket(date, range),
        values: [success, failure],
      }))
    : [];

  return (
    <>
      <StatTiles
        metrics={[
          { label: chart.total, value: kpis.total, unit: l.countUnit },
          { label: chart.success, value: kpis.success, unit: l.countUnit },
          { label: chart.failure, value: kpis.failure, unit: l.countUnit },
          {
            label: chart.failureRate,
            value: Math.round(kpis.failureRate * 10) / 10,
            unit: '%',
          },
        ]}
      />
      <div className="ja-analytics-grid ja-audit-charts">
        <AnalyticsChart
          title={chart.daily}
          description={chart.dailyHint}
          kind="stacked"
          rows={days}
          series={[
            { label: chart.success, color: '1', format: count },
            { label: chart.failure, color: 'critical', format: count },
          ]}
          labelHeading={l.datetime}
          centerLabels
        />
        <AnalyticsChart
          title={chart.methods}
          description={chart.methodsHint}
          kind="bar"
          rows={data.byMethod.map(({ method, count }) => ({
            label: method,
            mono: true,
            values: [count],
          }))}
          series={[{ label: chart.requests, format: count }]}
          labelHeading={l.method}
          centerLabels
        />
        <AnalyticsChart
          title={chart.paths}
          description={chart.pathsHint}
          kind="bar"
          rows={data.topPaths.map(({ path, count }) => ({
            label: path,
            mono: true,
            values: [count],
          }))}
          series={[{ label: chart.requests, format: count }]}
          labelHeading={l.path}
        />
      </div>
    </>
  );
}

export function AuditAnalyticsPage({ api }: { api: PublicApiClient }) {
  return (
    <AnalyticsPage<AuditAnalyticsData, AuditAnalyticsRange>
      api={api}
      path="/analytics/audit-logs"
      title={a.auditTitle}
      ranges={ranges}
      parseRange={parseAuditAnalyticsRange}
    >
      {(data, range) => <AuditCharts data={data} range={range} />}
    </AnalyticsPage>
  );
}
