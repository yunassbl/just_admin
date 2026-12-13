import { Navigate, useLocation } from 'react-router';
import type { PublicApiClient } from '../api/client';
import type { SessionUser } from '../api/contracts';
import { labels as l } from '../config/labels';
import { PasswordPage } from '../features/password/PasswordPage';
import type { ResetControls } from './types';
import { AdminLayout } from './AdminLayout';
import { DocumentTitle } from './DocumentTitle';

export function ProtectedApp({
  api,
  user,
  reset,
  resetBusy,
}: ResetControls & { api: PublicApiClient; user: SessionUser | null }) {
  const location = useLocation();
  if (!user)
    return (
      <Navigate
        replace
        to={`/login?redirect=${encodeURIComponent(
          location.pathname + location.search
        )}`}
      />
    );
  if (user.mustChangePassword && location.pathname !== '/change-password')
    return <Navigate replace to="/change-password" />;
  if (location.pathname === '/change-password')
    return (
      <>
        <DocumentTitle title={l.passwordTitle} />
        <PasswordPage api={api} user={user} />
      </>
    );
  return (
    <AdminLayout api={api} user={user} reset={reset} resetBusy={resetBusy} />
  );
}
