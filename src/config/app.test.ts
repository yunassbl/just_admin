import { demoPaths } from './app';

test('keeps API, worker and scope under the Pages project directory', () => {
  expect(demoPaths('/just_admin/', 'https://example.github.io')).toEqual({
    basePath: '/just_admin/',
    apiBaseUrl: 'https://example.github.io/just_admin/api',
    workerUrl: '/just_admin/mockServiceWorker.js',
    workerScope: '/just_admin/',
  });
  expect(demoPaths('', 'http://localhost:3000').basePath).toBe('/');
});

test('rejects an external public URL instead of moving demo requests elsewhere', () => {
  expect(() =>
    demoPaths('https://elsewhere.example/', 'https://example.github.io')
  ).toThrow();
  expect(() =>
    demoPaths('/just_admin/?redirect=x', 'https://example.github.io')
  ).toThrow();
});
