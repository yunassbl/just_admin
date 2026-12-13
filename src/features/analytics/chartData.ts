import { number } from '../../shared/ui/format';

export type ChartKind = 'line' | 'stacked' | 'proportion' | 'bar' | 'gauge';
export type ChartColor = '1' | '2' | '3' | '4' | 'critical';

export interface ChartSeries {
  label: string;
  color?: ChartColor;
  format?: (value: number) => string;
}

export interface ChartRow {
  label: string;
  shortLabel?: string;
  values: readonly number[];
  valueText?: string;
  valueNote?: string;
  secondaryLabel?: string;
  color?: ChartColor;
  to?: string;
  mono?: boolean;
}

export function sum(values: readonly number[]) {
  return values.reduce((total, value) => total + value, 0);
}

export function formatValue(series: ChartSeries, value: number) {
  return series.format?.(value) ?? number.format(value);
}

const percent = new Intl.NumberFormat('ko-KR', {
  style: 'percent',
  maximumFractionDigits: 1,
});

export function formatShare(value: number, total: number) {
  return percent.format(total > 0 ? value / total : 0);
}
