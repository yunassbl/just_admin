import { analyticsLabels as a } from './analyticsLabels';
import { labels as l } from './labels';
import { navigation } from './navigation';
import { can } from './permissions';
import { matchRoute, routes } from './routes';

test('keeps exact route matching order and distinct child grants', () => {
  expect(
    routes.map((route) => [
      route.path,
      route.kind === 'screen' ? route.permission : route.to,
    ])
  ).toEqual([
    ['/', '/dashboard'],
    ['/dashboard', 'dashboard.view'],
    ['/items', 'items.view'],
    ['/items/new', 'items.create'],
    ['/items/:id', 'items.view'],
    ['/admins', 'admins.view'],
    ['/admins/new', 'admins.manage'],
    ['/admins/:id/edit', 'admins.manage'],
    ['/admins/:id', 'admins.view'],
    ['/categories', 'categories.view'],
    ['/plans', 'plans.view'],
    ['/posts', 'posts.view'],
    ['/posts/new', 'posts.manage'],
    ['/posts/:id/edit', 'posts.manage'],
    ['/audit-logs', 'auditLogs.view'],
    ['/analytics/items', 'items.view'],
    ['/analytics/audit-logs', 'auditLogs.view'],
    ['/me', null],
    ['/settings', 'settings.view'],
  ]);
  expect(routes.every((route) => route.exact)).toBe(true);
  expect(new Set(routes.map((route) => route.id)).size).toBe(routes.length);
  expect(new Set(routes.map((route) => route.path)).size).toBe(routes.length);
});

test('derives menu entries in their configured order, groups and role visibility', () => {
  expect(
    navigation.map(({ path, label, group }) => [path, label, group])
  ).toEqual([
    ['/dashboard', l.dashboard, ''],
    ['/items', l.items, l.sections[0]],
    ['/categories', l.categories, l.sections[0]],
    ['/plans', l.plans, l.sections[1]],
    ['/posts', l.posts, l.sections[1]],
    ['/analytics/items', a.itemTitle, a.group],
    ['/analytics/audit-logs', a.auditTitle, a.group],
    ['/admins', l.admins, l.sections[2]],
    ['/audit-logs', l.auditLogs, l.sections[2]],
    ['/me', l.me, l.account],
    ['/settings', l.settings, l.account],
  ]);
  const visible = (role: string) =>
    navigation
      .filter((entry) => can({ role, status: 'active' }, entry.permission))
      .map(({ path }) => path);
  expect(visible('super')).toEqual(navigation.map(({ path }) => path));
  expect(visible('admin')).toEqual([
    '/dashboard',
    '/items',
    '/categories',
    '/posts',
    '/analytics/items',
    '/analytics/audit-logs',
    '/admins',
    '/audit-logs',
    '/me',
    '/settings',
  ]);
  expect(visible('manager')).toEqual([
    '/dashboard',
    '/items',
    '/categories',
    '/posts',
    '/analytics/items',
    '/me',
    '/settings',
  ]);
  expect(visible('unknown')).toEqual([]);
  expect(navigation.find(({ path }) => path === '/me')?.permission).toBeNull();
  expect(navigation.map(({ icon }) => icon)).toEqual([
    'dashboard',
    'box',
    'folder',
    'layers',
    'megaphone',
    'chart',
    'activity',
    'users',
    'history',
    'account',
    'sliders',
  ]);
});

test.each([
  ['/dashboard', l.dashboard],
  ['/items/', l.items],
  ['/items/new', l.items],
  ['/items/12', l.items],
  ['/admins', l.admins],
  ['/admins/new', l.admins],
  ['/admins/12', l.admins],
  ['/admins/12/edit', l.admins],
  ['/categories', l.categories],
  ['/plans', l.plans],
  ['/posts', l.posts],
  ['/posts/new', l.posts],
  ['/posts/12/edit', l.posts],
  ['/audit-logs', l.auditLogs],
  ['/analytics/items', a.itemTitle],
  ['/analytics/audit-logs', a.auditTitle],
  ['/me', l.me],
  ['/settings', l.settings],
])('title for %s follows the matched screen metadata', (path, expected) => {
  expect(matchRoute(path)).toMatchObject({ kind: 'screen', title: expected });
});

test.each([
  '/',
  '/items/12/edit',
  '/items/12/extra',
  '/admins/12/extra',
  '/admins/12/edit/extra',
  '/posts/settings/nested',
  '/posts/12',
  '/dashboard/extra',
  '/me/settings',
  '/audit-logs/12',
  '/unknown',
])(
  'unknown or redirect-only path %s does not borrow a parent title',
  (path) => {
    expect(matchRoute(path)?.kind).not.toBe('screen');
  }
);
