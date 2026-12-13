import { useState } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { PublicApiClient } from '../../api/client';
import type { DataResponse } from '../../api/contracts';
import { analyticsLabels as a } from '../../config/analyticsLabels';
import { labels as l } from '../../config/labels';
import { PageHeading } from '../../shared/ui/PageHeading';
import { ReadState } from '../../shared/ui/ReadState';
import { number } from '../../shared/ui/format';
import { useRead } from '../../shared/ui/useRead';
import './analytics-page.css';

type Range = keyof typeof a.ranges;

export const count = (value: number) => `${number.format(value)}${l.countUnit}`;
export const money = (value: number) => `${number.format(value)}${l.moneyUnit}`;
const dateLabel = new Intl.DateTimeFormat('ko-KR', {
  month: 'long',
  day: 'numeric',
});
const monthLabel = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'long',
});

export function bucketLabel(value: string, range: Range) {
  const date = new Date(`${value}T00:00:00`);
  if (!Number.isFinite(date.getTime())) return value;
  const label =
    range === '1y' ? monthLabel.format(date) : dateLabel.format(date);
  return range === '90d' ? a.chart.week(label) : label;
}

export function compactBucket(value: string, range: Range) {
  const [, month, day] = value.split('-');
  return range === '1y'
    ? a.chart.month(Number(month))
    : `${Number(month)}/${Number(day)}`;
}

export function AnalyticsPage<T, R extends Range>({
  api,
  path,
  title,
  ranges,
  parseRange,
  children,
}: {
  api: PublicApiClient;
  path: string;
  title: string;
  ranges: readonly R[];
  parseRange: (value: string | null) => R;
  children: (data: T, range: R) => ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const range = parseRange(params.get('range'));
  const [reload, setReload] = useState(0);
  const refresh = () => setReload((value) => value + 1);
  const state = useRead<DataResponse<T>>(
    api,
    path,
    `?range=${range}`,
    reload,
    true,
    true
  );
  const data = state.data?.data;
  const displayedRange = parseRange(
    new URLSearchParams(state.dataQuery).get('range')
  );
  return (
    <>
      <PageHeading
        title={title}
        eyebrow="INSIGHTS"
        actions={
          <button type="button" onClick={refresh}>
            {l.refresh}
          </button>
        }
      />
      <fieldset className="ja-analytics-period">
        <legend>{a.period}</legend>
        <div>
          {ranges.map((choice) => (
            <label className="ja-choice-option" key={choice}>
              <input
                className="ja-sr-only"
                type="radio"
                name="analytics-range"
                value={choice}
                checked={choice === range}
                onChange={() => setParams({ range: choice })}
              />
              <span>{a.ranges[choice]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {data && state.loading ? (
        <p className="ja-sr-only" role="status">
          {l.loading}
        </p>
      ) : (
        <ReadState state={state} retry={refresh} />
      )}
      {data && (
        <div className="ja-analytics-content" aria-busy={state.loading}>
          {children(data, displayedRange)}
        </div>
      )}
    </>
  );
}
