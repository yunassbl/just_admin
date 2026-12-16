import { useState } from 'react';
import { Link } from 'react-router';
import type { PublicApiClient } from '../../api/client';
import type {
  DataResponse,
  DashboardData,
  SessionUser,
} from '../../api/contracts';
import { analyticsLabels as a } from '../../config/analyticsLabels';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import { PageHeading } from '../../shared/ui/PageHeading';
import { StatTiles } from '../../shared/ui/StatTiles';
import { number, useDate } from '../../shared/ui/format';
import { useRead } from '../../shared/ui/useRead';
import { ReadState } from '../../shared/ui/ReadState';

export function Dashboard({
  api,
  user,
}: {
  api: PublicApiClient;
  user: SessionUser;
}) {
  const date = useDate();
  const [reload, setReload] = useState(0);
  const state = useRead<DataResponse<DashboardData>>(
    api,
    '/dashboard',
    '',
    reload
  );
  const data = state.data?.data;
  return (
    <>
      <PageHeading
        title={l.dashboard}
        eyebrow="OVERVIEW"
        description={l.dashboardLead}
        actions={
          <button onClick={() => setReload(reload + 1)}>{l.refresh}</button>
        }
      />
      <ReadState state={state} retry={() => setReload(reload + 1)} />
      {data && (
        <>
          <StatTiles
            metrics={[
              {
                label: l.total,
                value: data.itemCounts.total,
                unit: l.countUnit,
              },
              { label: l.amount, value: data.amountTotal, unit: l.moneyUnit },
              { label: l.livePosts, value: data.livePosts, unit: l.countUnit },
            ]}
          >
            <section className="ja-card ja-kpi-status-card">
              <p className="ja-muted">{l.itemStates}</p>
              <dl className="ja-kpi-statuses">
                {(Object.keys(l.status) as (keyof typeof l.status)[]).map(
                  (status) => (
                    <div key={status}>
                      <dt>{l.status[status]}</dt>
                      <dd>
                        {number.format(data.itemCounts.byStatus[status])}
                        {l.countUnit}
                      </dd>
                    </div>
                  )
                )}
              </dl>
            </section>
          </StatTiles>
          <section className="ja-card">
            <div className="ja-card-heading ja-recent-logs-heading">
              <h2>{l.topUsage}</h2>
              {can(user, 'items.view') && (
                <Link
                  to="/analytics/items"
                  aria-label={`${l.items} ${a.details}`}
                >
                  {a.details}
                </Link>
              )}
            </div>
            {data.topUsage.map((row) => (
              <Link className="ja-usage" to={`/items/${row.id}`} key={row.id}>
                <span>{row.name}</span>
                <progress
                  className="ja-usage-progress"
                  data-over-limit={row.usage > row.limit || undefined}
                  aria-label={`${row.name} ${l.item.usage}`}
                  value={Math.min(row.usage, row.limit)}
                  max={row.limit}
                />
                <strong>
                  {number.format(row.usage)} / {number.format(row.limit)}
                </strong>
              </Link>
            ))}
          </section>
          {data.recentLogs && (
            <section className="ja-card ja-recent-logs">
              <div className="ja-card-heading ja-recent-logs-heading">
                <h2>{l.recentLogs}</h2>
                <div className="ja-dashboard-links">
                  <Link to="/audit-logs">{l.allLogs}</Link>
                  {can(user, 'auditLogs.view') && (
                    <Link
                      to="/analytics/audit-logs"
                      aria-label={`${l.auditLogs} ${a.details}`}
                    >
                      {a.details}
                    </Link>
                  )}
                </div>
              </div>
              {data.recentLogs.map((log) => {
                const loggedAt = date(log.createdAt);
                const dateEnd = loggedAt.lastIndexOf('. ') + 1;
                const actor = log.actorName || '-';
                const request = `${log.method} ${log.path}`;
                return (
                  <div className="ja-log" key={log.id}>
                    <time dateTime={log.createdAt} title={loggedAt}>
                      {dateEnd ? (
                        <>
                          {loggedAt.slice(0, dateEnd)}{' '}
                          <span>{loggedAt.slice(dateEnd + 1)}</span>
                        </>
                      ) : (
                        loggedAt
                      )}
                    </time>
                    <strong title={actor}>{actor}</strong>
                    <span title={request}>{request}</span>
                  </div>
                );
              })}
            </section>
          )}
        </>
      )}
    </>
  );
}
