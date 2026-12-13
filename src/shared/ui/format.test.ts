import { formatFileSize } from './format';

test.each([
  [0, '0 B'],
  [999, '999 B'],
  [1_200, '1.2 KB'],
  [5_068, '5.07 KB'],
  [500_000, '500 KB'],
  [1_000_000, '1 MB'],
])(
  'formats %s decimal bytes without unnecessary trailing digits',
  (size, text) => {
    expect(formatFileSize(size)).toBe(text);
  }
);

test.each([
  [500_001, '500 KB (500,001 B)'],
  [1_000_001, '1 MB (1,000,001 B)'],
])(
  'shows the exact selected byte count for a rounded limit boundary',
  (size, text) => {
    expect(formatFileSize(size, true)).toBe(text);
  }
);

test.each([-1, 1.5, NaN, Infinity])(
  'does not label invalid byte counts as a file size',
  (size) => {
    expect(formatFileSize(size)).toBe('-');
  }
);
