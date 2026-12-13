import { matchPath } from 'react-router';
import { analyticsLabels } from './analyticsLabels';
import { labels } from './labels';
import type { Permission } from './permissions';

export interface RouteMenu {
  order: number;
  group: string;
  icon?: string;
}

export interface ScreenRouteDefinition {
  kind: 'screen';
  id: string;
  path: string;
  exact: true;
  title: string;
  permission: Permission | null;
  menu?: RouteMenu;
}

export type RouteDefinition =
  | ScreenRouteDefinition
  | {
      kind: 'redirect';
      id: string;
      path: string;
      exact: true;
      to: string;
    };

/** Matching order and menu order are distinct; child routes keep their own grants. */
export const routes = [
  { kind: 'redirect', id: 'home', path: '/', exact: true, to: '/dashboard' },
  {
    kind: 'screen',
    id: 'dashboard',
    path: '/dashboard',
    exact: true,
    title: labels.dashboard,
    permission: 'dashboard.view',
    menu: { order: 0, group: '', icon: 'dashboard' },
  },
  {
    kind: 'screen',
    id: 'items.list',
    path: '/items',
    exact: true,
    title: labels.items,
    permission: 'items.view',
    menu: { order: 1, group: labels.sections[0], icon: 'box' },
  },
  {
    kind: 'screen',
    id: 'items.create',
    path: '/items/new',
    exact: true,
    title: labels.items,
    permission: 'items.create',
  },
  {
    kind: 'screen',
    id: 'items.detail',
    path: '/items/:id',
    exact: true,
    title: labels.items,
    permission: 'items.view',
  },
  {
    kind: 'screen',
    id: 'admins.list',
    path: '/admins',
    exact: true,
    title: labels.admins,
    permission: 'admins.view',
    menu: { order: 7, group: labels.sections[2], icon: 'users' },
  },
  {
    kind: 'screen',
    id: 'admins.create',
    path: '/admins/new',
    exact: true,
    title: labels.admins,
    permission: 'admins.manage',
  },
  {
    kind: 'screen',
    id: 'admins.edit',
    path: '/admins/:id/edit',
    exact: true,
    title: labels.admins,
    permission: 'admins.manage',
  },
  {
    kind: 'screen',
    id: 'admins.detail',
    path: '/admins/:id',
    exact: true,
    title: labels.admins,
    permission: 'admins.view',
  },
  {
    kind: 'screen',
    id: 'categories.list',
    path: '/categories',
    exact: true,
    title: labels.categories,
    permission: 'categories.view',
    menu: { order: 2, group: labels.sections[0], icon: 'folder' },
  },
  {
    kind: 'screen',
    id: 'plans.list',
    path: '/plans',
    exact: true,
    title: labels.plans,
    permission: 'plans.view',
    menu: { order: 3, group: labels.sections[1], icon: 'layers' },
  },
  {
    kind: 'screen',
    id: 'posts.list',
    path: '/posts',
    exact: true,
    title: labels.posts,
    permission: 'posts.view',
    menu: { order: 4, group: labels.sections[1], icon: 'megaphone' },
  },
  {
    kind: 'screen',
    id: 'posts.create',
    path: '/posts/new',
    exact: true,
    title: labels.posts,
    permission: 'posts.manage',
  },
  {
    kind: 'screen',
    id: 'posts.edit',
    path: '/posts/:id/edit',
    exact: true,
    title: labels.posts,
    permission: 'posts.manage',
  },
  {
    kind: 'screen',
    id: 'audit.list',
    path: '/audit-logs',
    exact: true,
    title: labels.auditLogs,
    permission: 'auditLogs.view',
    menu: { order: 8, group: labels.sections[2], icon: 'history' },
  },
  {
    kind: 'screen',
    id: 'analytics.items',
    path: '/analytics/items',
    exact: true,
    title: analyticsLabels.itemTitle,
    permission: 'items.view',
    menu: { order: 5, group: analyticsLabels.group, icon: 'chart' },
  },
  {
    kind: 'screen',
    id: 'analytics.audit',
    path: '/analytics/audit-logs',
    exact: true,
    title: analyticsLabels.auditTitle,
    permission: 'auditLogs.view',
    menu: { order: 6, group: analyticsLabels.group, icon: 'activity' },
  },
  {
    kind: 'screen',
    id: 'me',
    path: '/me',
    exact: true,
    title: labels.me,
    permission: null,
    menu: { order: 9, group: labels.account, icon: 'account' },
  },
  {
    kind: 'screen',
    id: 'settings',
    path: '/settings',
    exact: true,
    title: labels.settings,
    permission: 'settings.view',
    menu: { order: 10, group: labels.account, icon: 'sliders' },
  },
] as const satisfies readonly RouteDefinition[];

export type ScreenId = Extract<
  (typeof routes)[number],
  { kind: 'screen' }
>['id'];

export function matchRoute(pathname: string) {
  return routes.find((route) =>
    matchPath({ path: route.path, end: route.exact }, pathname)
  );
}
