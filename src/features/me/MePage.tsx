import type { PublicApiClient } from '../../api/client';
import type { SessionUser } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { DetailsList } from '../../shared/ui/DetailsList';
import { useDate } from '../../shared/ui/format';
import { PageHeading } from '../../shared/ui/PageHeading';
import { AdminStatusBadge } from '../admins/AdminStatusBadge';
import { PasswordPage } from '../password/PasswordPage';

export function MePage({
  api,
  user,
}: {
  api: PublicApiClient;
  user: SessionUser;
}) {
  const date = useDate();
  return (
    <>
      <PageHeading eyebrow="ACCOUNT" title={l.me} />
      <section className="ja-card">
        <h2>{l.accountInfo}</h2>
        <DetailsList
          fields={[
            [l.name, user.name],
            [l.email, user.email],
            [l.role, l.roles[user.role]],
            [l.state, <AdminStatusBadge status={user.status} />],
            [l.lastLogin, date(user.lastLoginAt)],
          ]}
        />
      </section>
      <PasswordPage api={api} user={user} embedded />
    </>
  );
}
