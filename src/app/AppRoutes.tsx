import type { ReactNode } from 'react';
import { Navigate, useLocation, useRoutes } from 'react-router';
import type { PublicApiClient } from '../api/client';
import type { SessionUser } from '../api/contracts';
import type { ResetControls } from '../shared/appControls';
import { matchRoute } from '../config/routes';
import type { ScreenId } from '../config/routes';
import { Dashboard } from '../features/dashboard/DashboardPage';
import { AdminListPage } from '../features/admins/AdminListPage';
import { AdminCreatePage } from '../features/admins/AdminCreatePage';
import { AdminDetailPage } from '../features/admins/AdminDetailPage';
import { ItemCreatePage } from '../features/items/ItemCreatePage';
import { ItemListPage } from '../features/items/ItemListPage';
import { ItemDetail } from '../features/items/ItemDetailPage';
import { MePage } from '../features/me/MePage';
import { CategoryPage } from '../features/categories/CategoryPage';
import { PlansPage } from '../features/plans/PlansPage';
import { PostListPage } from '../features/posts/PostListPage';
import { PostEditorPage } from '../features/posts/PostEditorPage';
import { AuditLogPage } from '../features/audit-logs/AuditLogPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { AuditAnalyticsPage } from '../features/analytics/AuditAnalyticsPage';
import { ItemAnalyticsPage } from '../features/analytics/ItemAnalyticsPage';
import { DocumentTitle } from './DocumentTitle';
import { Guard } from './Guard';
import { NotFound } from './NotFound';

interface Props extends Partial<ResetControls> {
  api: PublicApiClient;
  user: SessionUser;
}

const screens: Record<ScreenId, (props: Props) => ReactNode> = {
  dashboard: ({ api, user }) => <Dashboard api={api} user={user} />,
  'items.list': (props) => <ItemListPage {...props} />,
  'items.create': (props) => <ItemCreatePage {...props} />,
  'items.detail': (props) => <ItemDetail {...props} />,
  'admins.list': (props) => <AdminListPage {...props} />,
  'admins.create': (props) => <AdminCreatePage {...props} />,
  'admins.edit': (props) => <AdminDetailPage {...props} edit />,
  'admins.detail': (props) => <AdminDetailPage {...props} />,
  'categories.list': (props) => <CategoryPage {...props} />,
  'plans.list': (props) => <PlansPage {...props} />,
  'posts.list': (props) => <PostListPage {...props} />,
  'posts.create': (props) => <PostEditorPage {...props} />,
  'posts.edit': (props) => <PostEditorPage {...props} edit />,
  'audit.list': (props) => <AuditLogPage {...props} />,
  'analytics.items': ({ api }) => <ItemAnalyticsPage api={api} />,
  'analytics.audit': ({ api }) => <AuditAnalyticsPage api={api} />,
  me: (props) => <MePage {...props} />,
  settings: ({ reset, resetBusy }) => (
    <SettingsPage reset={reset} resetBusy={resetBusy ?? false} />
  ),
};

export function AppRoutes(props: Props) {
  const location = useLocation();
  const route = matchRoute(location.pathname);
  const content =
    route?.kind === 'screen' ? (
      <>
        <DocumentTitle title={route.title} />
        {screens[route.id](props)}
      </>
    ) : null;
  const screen = !route ? (
    <NotFound />
  ) : route.kind === 'redirect' ? (
    <Navigate replace to={route.to} />
  ) : route.permission ? (
    <Guard user={props.user} permission={route.permission}>
      {content}
    </Guard>
  ) : (
    content
  );
  // One route at the same depth preserves detail/edit state and supplies params.
  return useRoutes([{ path: route?.path ?? '*', element: screen }]);
}
