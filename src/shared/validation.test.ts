import { labels } from '../config/labels';
import {
  isValidEmail,
  isValidHttpsUrl,
  isValidPassword,
  isValidPhone,
} from './validation';

test.each([
  ['email', isValidEmail],
  ['phone', isValidPhone],
  ['linkUrl', isValidHttpsUrl],
] as const)('the %s form example passes validation', (field, isValid) => {
  expect(labels.formPlaceholder[field]).toMatch(/^예: /);
  expect(isValid(labels.formPlaceholder[field].slice('예: '.length))).toBe(
    true
  );
});

test.each(Array.from('!@#$%^&*()_+-='))(
  'accepts the allowed password special character %j',
  (special) => {
    expect(isValidPassword(`Abc1234${special}`)).toBe(true);
  }
);

test('enforces the inclusive password length boundaries and each required character group', () => {
  expect(isValidPassword('Abc123!')).toBe(false);
  expect(isValidPassword('Abc1234!')).toBe(true);
  expect(isValidPassword(`A1!${'a'.repeat(17)}`)).toBe(true);
  expect(isValidPassword(`A1!${'a'.repeat(18)}`)).toBe(false);
  expect(isValidPassword('Abcdefg!')).toBe(false);
  expect(isValidPassword('1234567!')).toBe(false);
  expect(isValidPassword('Abcd1234')).toBe(false);
});

test.each([
  '',
  'Abc1234?',
  'Abc1234[',
  'Abc1234`',
  'Abc1234 ',
  ' Abc1234!',
  'Abc1234!가',
  'Ábc1234!',
  'Abcdef!١',
  'Abc1234!\u200b',
  'Abc1234!\n',
  'Abc1234!\r',
  'Abc1234!\u2028',
  'Abc1234!\u2029',
])(
  'rejects characters outside the exact ASCII password policy: %j',
  (value) => {
    expect(isValidPassword(value)).toBe(false);
  }
);

test.each([
  'https://example.com',
  'HTTPS://example.com/path',
  'https://example.com:8443/path?q=one%20two#section',
  'https://example.com/경로',
  'https://example.com/path?next=javascript:alert(1)',
])('accepts a complete HTTPS URL: %j', (value) => {
  expect(isValidHttpsUrl(value)).toBe(true);
});

test.each([
  '',
  'https://',
  'example.com',
  '//example.com',
  '/relative/path',
  'http://example.com',
  'ftp://example.com',
  // eslint-disable-next-line no-script-url -- Intentional rejected-input regression fixture.
  'javascript:alert(1)//https://example.com',
  'data:text/html,https://example.com',
  'blob:https://example.com/id',
  'foo https://example.com',
  'https://example.com:invalid',
  '\thttps://example.com',
  'h\tttps://example.com',
  'https://example.com/\nnext',
  'https://example.com\r',
  'https://example.com/\u0000',
  'https://example.com/\u007f',
  'https://example.com/\u0085',
])(
  'rejects incomplete URLs, non-HTTPS schemes, substring bypasses, and controls: %j',
  (value) => {
    expect(isValidHttpsUrl(value)).toBe(false);
  }
);

test.each(['owner@example.com', 'first.last+tag@example.co.kr'])(
  'accepts a basic email address: %j',
  (value) => {
    expect(isValidEmail(value)).toBe(true);
  }
);

test.each([
  '',
  'owner',
  'owner@',
  '@example.com',
  'owner@example',
  'owner@@example.com',
  'owner@another@example.com',
  ' owner@example.com',
  'owner @example.com',
  'owner@example.com ',
  'owner@example.com\n',
  'owner\u0000@example.com',
])(
  'rejects incomplete or malformed email addresses without trimming: %j',
  (value) => {
    expect(isValidEmail(value)).toBe(false);
  }
);

test.each([
  '1',
  '01012345678',
  '02-1234-5678',
  '123456789012345678901234567890',
])(
  'accepts ASCII phone digits and hyphens without a country or length restriction: %j',
  (value) => {
    expect(isValidPhone(value)).toBe(true);
  }
);

test.each([
  '',
  '---',
  '+82-10-1234-5678',
  '010 1234 5678',
  '02-ABCD-5678',
  '１２３４',
  ' 1234',
  '1234\n',
])(
  'rejects phone values without digits or containing other characters: %j',
  (value) => {
    expect(isValidPhone(value)).toBe(false);
  }
);
