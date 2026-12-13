import { expect, test } from 'vitest';
import { APP_NAME, branding, demoPaths } from './app';
import { resolveRuntimeConfig } from './runtime';

const origin = 'https://example.github.io';

test('keeps the existing demo, hash router and root URLs without environment values', () => {
  expect(resolveRuntimeConfig({}, '', origin)).toEqual({
    mode: 'demo',
    router: 'hash',
    basePath: '/',
    routerBasename: '/',
    apiBaseUrl: `${origin}/api`,
    demo: demoPaths('', origin),
  });
});

test.each([
  '/just_admin',
  '/just_admin/',
  '/just_admin///',
  `${origin}/just_admin/`,
])('normalizes the project directory for the browser router: %s', (baseUrl) => {
  const config = resolveRuntimeConfig(
    { VITE_ROUTER: 'browser' },
    baseUrl,
    origin
  );
  expect(config.router).toBe('browser');
  expect(config.basePath).toBe('/just_admin/');
  expect(config.routerBasename).toBe('/just_admin');
  expect(config.apiBaseUrl).toBe(`${origin}/just_admin/api`);
  expect(config.demo).toEqual(demoPaths('/just_admin', origin));
});

test('keeps hash paths independent from the Pages directory', () => {
  const config = resolveRuntimeConfig({}, '/just_admin', origin);
  expect(config.router).toBe('hash');
  expect(config.routerBasename).toBe('/just_admin');
  expect(config.demo?.workerScope).toBe('/just_admin/');
});

test.each([
  ['/api', `${origin}/api`],
  ['/backend/v1/', `${origin}/backend/v1`],
  ['/', origin],
  ['https://api.example.com/v1/', 'https://api.example.com/v1'],
  ['http://localhost:8080/api/', 'http://localhost:8080/api'],
])(
  'uses the explicit API base instead of the hosting directory: %s',
  (input, expected) => {
    const config = resolveRuntimeConfig(
      { VITE_APP_MODE: 'api', VITE_API_BASE_URL: input },
      '/just_admin/',
      origin
    );
    expect(config.apiBaseUrl).toBe(expected);
    expect(config.demo).toBeNull();
    expect(config.router).toBe('hash');
  }
);

test('supports an API deployment with browser routing under a project directory', () => {
  const config = resolveRuntimeConfig(
    {
      VITE_APP_MODE: 'api',
      VITE_ROUTER: 'browser',
      VITE_API_BASE_URL: '/backend',
    },
    '/admin',
    origin
  );
  expect(config.routerBasename).toBe('/admin');
  expect(config.apiBaseUrl).toBe(`${origin}/backend`);
  expect(config.demo).toBeNull();
});

test.each([undefined, '', '   '])(
  'requires an API base in API mode: %s',
  (input) => {
    expect(() =>
      resolveRuntimeConfig(
        { VITE_APP_MODE: 'api', VITE_API_BASE_URL: input },
        '',
        origin
      )
    ).toThrow('VITE_API_BASE_URL');
  }
);

test.each([
  'api',
  '//elsewhere.example/api',
  'ftp://elsewhere.example/api',
  ['javascript', ':alert(1)'].join(''),
  'https://user:secret@elsewhere.example/api',
  'https://user@elsewhere.example/api',
  '/api?token=secret',
  '/api?',
  '/api#fragment',
  '/api#',
  'https://api.example.com/v1?x=1',
  'https://api.example.com/v1#x',
  '/\\elsewhere.example/api',
  '/api\n/v1',
  'https://',
])('rejects ambiguous or credential-bearing API configuration: %s', (input) => {
  expect(() =>
    resolveRuntimeConfig(
      { VITE_APP_MODE: 'api', VITE_API_BASE_URL: input },
      '',
      origin
    )
  ).toThrow('VITE_API_BASE_URL');
});

test.each(['', 'production', 'DEMO', ' demo '])(
  'rejects an unsupported explicit mode: %s',
  (mode) => {
    expect(() =>
      resolveRuntimeConfig({ VITE_APP_MODE: mode }, '', origin)
    ).toThrow('VITE_APP_MODE');
  }
);

test.each(['', 'history', 'Browser', ' hash '])(
  'rejects an unsupported explicit router: %s',
  (router) => {
    expect(() =>
      resolveRuntimeConfig({ VITE_ROUTER: router }, '', origin)
    ).toThrow('VITE_ROUTER');
  }
);

test.each([
  'https://elsewhere.example/just_admin',
  '/just_admin?redirect=x',
  '/just_admin#route',
])('rejects an invalid hosting location: %s', (baseUrl) => {
  expect(() => resolveRuntimeConfig({}, baseUrl, origin)).toThrow();
});

test('identifies --base when the hosting URL includes credentials', () => {
  expect(() =>
    resolveRuntimeConfig(
      {},
      'https://user:secret@example.github.io/just_admin',
      origin
    )
  ).toThrow('--base(BASE_URL)');
});

test('does not use an API override while demo mode is active', () => {
  expect(
    resolveRuntimeConfig(
      { VITE_API_BASE_URL: 'https://elsewhere.example/private' },
      '/just_admin/',
      origin
    ).apiBaseUrl
  ).toBe(`${origin}/just_admin/api`);
});

test.each([
  '',
  'not-an-origin',
  'file:///app',
  'https://user:secret@example.com',
  'https://example.com/subpath',
  'https://example.com/?query=1',
  'https://example.com/#fragment',
])('rejects an invalid site origin: %s', (invalidOrigin) => {
  expect(() => resolveRuntimeConfig({}, '', invalidOrigin)).toThrow(
    '사이트 주소'
  );
});

test('exposes branding while retaining the previous APP_NAME contract', () => {
  expect(branding).toEqual({
    name: 'Just Admin',
    mark: 'JA',
    copyright: '© 2026 yunassbl',
  });
  expect(APP_NAME).toBe(branding.name);
});
