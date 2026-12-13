import { useContext, useState } from 'react';
import { Link } from 'react-router';
import type { PublicApiClient } from '../../api/client';
import type {
  Admin,
  AdminSummary,
  ListResponse,
  SessionUser,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import {
  DEFAULT_ADMIN_FILTERS,
  parseAdminQuery,
  serializeAdminQuery,
} from '../../shared/admins';
import { useUrlSearch } from '../../shared/routing/useUrlSearch';
import {
  PAGE_SIZES,
  usePreferences,
} from '../../shared/preferences/PreferencesProvider';
import { PageHeading } from '../../shared/ui/PageHeading';
import { StatTiles } from '../../shared/ui/StatTiles';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ReadState } from '../../shared/ui/ReadState';
import { EmptyTableRow } from '../../shared/ui/EmptyTableRow';
import { useDate } from '../../shared/ui/format';
import { FilterActions, FilterInput } from '../../shared/ui/FilterForm';
import { useFilterToast } from '../../shared/ui/form/useFilterToast';
import {
  OutOfRangeNotice,
  PageSizeSelect,
  Pagination,
  ResultsToolbar,
  TableRegion,
} from '../../shared/ui/ListLayout';
import { useRead } from '../../shared/ui/useRead';
import { AdminStatusBadge } from './AdminStatusBadge';

export function AdminListPage({
  api,
  user,
}: {
  api: PublicApiClient;
  user: SessionUser;
}) {
  const date = useDate();
  const { preferences } = usePreferences();
  const search = useUrlSearch(
    '/admins',
    parseAdminQuery,
    serializeAdminQuery,
    preferences.pageSize
  );
  const applied = search.values;
  const filterCount = search.valid
    ? [applied.email, applied.name, applied.role, applied.status].filter(
        Boolean
      ).length
    : 0;
  const paused = useContext(ReadPauseContext);
  const [reload, setReload] = useState(0);
  const state = useRead<ListResponse<Admin, AdminSummary>>(
    api,
    '/admins',
    search.requestSearch,
    reload,
    search.valid
  );
  const data = search.valid ? state.data : undefined;
  const from = `/admins${search.search}`;
  const canManage = can(user, 'admins.manage');
  const labels = l.adminList;
  const { form, retry } = useFilterToast(search.fields, labels.conditions);
  const field = (key: 'email' | 'name', title: string) => (
    <FilterInput
      label={title}
      value={search.draft[key]}
      error={search.fields[key]}
      placeholder={
        key === 'email' ? l.filter.emailPlaceholder : l.filter.namePlaceholder
      }
      onChange={(event) =>
        search.setDraft({ ...search.draft, [key]: event.target.value })
      }
    />
  );
  const select = (
    key: 'role' | 'status',
    title: string,
    options: Record<string, string>
  ) => (
    <label className="ja-edit-field">
      <span>{title}</span>
      <select
        aria-describedby={
          search.fields[key] ? `admin-filter-${key}-error` : undefined
        }
        aria-label={title}
        value={search.draft[key]}
        aria-invalid={!!search.fields[key]}
        onChange={(event) =>
          search.setDraft({ ...search.draft, [key]: event.target.value })
        }
      >
        <option value="">{l.itemList.all}</option>
        {search.draft[key] &&
          !Object.prototype.hasOwnProperty.call(options, search.draft[key]) && (
            <option value={search.draft[key]}>
              {labels.unknownValue(search.draft[key])}
            </option>
          )}
        {Object.entries(options).map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
      {search.fields[key] && (
        <small className="ja-field-error" id={`admin-filter-${key}-error`}>
          {search.fields[key]}
        </small>
      )}
    </label>
  );
  const outOfRange =
    !!data && data.pagination.page > Math.max(1, data.pagination.pages);
  const resetFilters = () => {
    if (search.commit({ ...DEFAULT_ADMIN_FILTERS }, 'preferred'))
      setReload((value) => value + 1);
  };
  const createAction = canManage && (
    <Link
      className="ja-button ja-primary"
      to={`/admins/new?from=${encodeURIComponent(from)}`}
    >
      {l.catalog.create}
    </Link>
  );
  return (
    <>
      <PageHeading
        title={l.admins}
        eyebrow="WORKSPACE"
        actions={
          <>
            <button
              type="button"
              disabled={paused}
              onClick={() => setReload((value) => value + 1)}
            >
              {l.refresh}
            </button>
            {createAction}
          </>
        }
      />
      <section className="ja-card">
        <form
          ref={form}
          className="ja-item-filters ja-admin-filters"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (search.commit({ ...search.draft, page: '1' }))
              setReload((value) => value + 1);
            else retry();
          }}
        >
          {field('email', l.email)}
          {field('name', l.name)}
          {select('role', l.role, l.roles)}
          {select('status', l.state, l.adminStatus)}
          <FilterActions count={filterCount} reset={resetFilters} />
        </form>
        <ReadState
          state={state}
          retry={() => setReload((value) => value + 1)}
        />
      </section>
      {data && (
        <>
          {data.summary && (
            <StatTiles
              compact
              metrics={[
                { label: l.itemList.all, value: data.summary.total },
                { label: l.adminStatus.active, value: data.summary.active },
                { label: l.adminStatus.inactive, value: data.summary.inactive },
                {
                  label: l.adminStatus.deleted,
                  value: Math.max(
                    0,
                    data.summary.total -
                      data.summary.active -
                      data.summary.inactive
                  ),
                },
              ].map((metric) => ({ ...metric, unit: labels.peopleUnit }))}
            />
          )}
          <section className="ja-card">
            <ResultsToolbar
              title={`${l.admins} ${l.itemList.list}`}
              total={data.pagination.total}
              unit={labels.peopleUnit}
            />
            {outOfRange && (
              <OutOfRangeNotice
                pages={data.pagination.pages}
                disabled={paused}
                onFirstPage={() =>
                  search.commit({ ...search.values, page: '1' })
                }
              />
            )}
            <TableRegion>
              <table className="ja-admin-table">
                <caption className="ja-sr-only">
                  {l.admins} {l.itemList.list}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{l.name}</th>
                    <th scope="col">{l.email}</th>
                    {[l.role, l.state, labels.createdAt, l.lastLogin].map(
                      (label) => (
                        <th scope="col" key={label} className="ja-cell-center">
                          {label}
                        </th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody>
                  {!data.data.length && !outOfRange && (
                    <EmptyTableRow
                      columns={6}
                      kind={filterCount ? 'filtered' : 'unregistered'}
                      onReset={filterCount ? resetFilters : undefined}
                      createAction={!filterCount && createAction}
                      disabled={paused}
                    />
                  )}
                  {data.data.map((admin) => (
                    <tr key={admin.id}>
                      <td>
                        {canManage || admin.id === user.id ? (
                          <Link
                            to={`/admins/${admin.id}?from=${encodeURIComponent(
                              from
                            )}`}
                          >
                            {admin.name}
                          </Link>
                        ) : (
                          admin.name
                        )}
                      </td>
                      <td className="ja-admin-email">{admin.email}</td>
                      <td className="ja-cell-center">{l.roles[admin.role]}</td>
                      <td className="ja-cell-center">
                        <AdminStatusBadge status={admin.status} />
                      </td>
                      <td className="ja-cell-center">
                        {date(admin.createdAt)}
                      </td>
                      <td className="ja-cell-center">
                        {admin.lastLoginAt ? date(admin.lastLoginAt) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
            <Pagination
              pagination={data.pagination}
              pageSize={
                <PageSizeSelect
                  label={l.itemList.perPage}
                  options={PAGE_SIZES}
                  value={search.values.limit}
                  disabled={paused}
                  onChange={(event) =>
                    search.commit(
                      {
                        ...search.values,
                        limit: event.target.value,
                        page: '1',
                      },
                      'explicit'
                    )
                  }
                />
              }
              disabled={paused}
              onPage={(page) =>
                search.commit({ ...search.values, page: String(page) })
              }
            />
          </section>
        </>
      )}
    </>
  );
}
