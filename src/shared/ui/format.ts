import { usePreferences } from '../preferences/PreferencesProvider';

export const number = new Intl.NumberFormat('ko-KR');
export const date = (value: unknown) =>
  value ? new Date(String(value)).toLocaleString('ko-KR') : '-';

const date24 = (value: unknown) =>
  value
    ? new Date(String(value)).toLocaleString('ko-KR', {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      })
    : '-';

export function useDate() {
  const { preferences } = usePreferences();
  return preferences.timeFormat === '24' ? date24 : date;
}

const fileNumber = new Intl.NumberFormat('ko-KR', {
  maximumFractionDigits: 2,
});

/** Decimal units match the upload limits; selected files can expose the exact bytes. */
export function formatFileSize(bytes: number, exact = false): string {
  if (!Number.isSafeInteger(bytes) || bytes < 0) return '-';
  if (bytes < 1_000) return `${number.format(bytes)} B`;
  const divisor = bytes >= 1_000_000 ? 1_000_000 : 1_000;
  const unit = bytes >= 1_000_000 ? 'MB' : 'KB';
  return `${fileNumber.format(bytes / divisor)} ${unit}${
    exact ? ` (${number.format(bytes)} B)` : ''
  }`;
}
