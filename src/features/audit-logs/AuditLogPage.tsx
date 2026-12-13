import { useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { PublicApiClient } from '../../api/client';
import type {
  AuditLog,
  HttpMethod,
  ListResponse,
  SessionUser,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import {
  AUDIT_LIMITS,
  AUDIT_METHODS,
  AUDIT_MUTATION_METHODS,
  createDefaultAuditFilters,
  parseAuditQuery,
  serializeAuditQuery,
} from '../../shared/auditLogs';
import {
  FilterActions,
  FilterInput,
  FilterRange,
} from '../../shared/ui/FilterForm';
import { PageHeading } from '../../shared/ui/PageHeading';
import { useUrlSearch } from '../../shared/routing/useUrlSearch';
import { usePreferences } from '../../shared/preferences/PreferencesProvider';
import { useFilterToast } from '../../shared/ui/form/useFilterToast';
import { useDate } from '../../shared/ui/format';
import {
  OutOfRangeNotice,
  PageSizeSelect,
  Pagination,
  ResultsToolbar,
  TableRegion,
} from '../../shared/ui/ListLayout';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ReadState } from '../../shared/ui/ReadState';
import { EmptyTableRow } from '../../shared/ui/EmptyTableRow';
import { useRead } from '../../shared/ui/useRead';
import { AuditLogDetailModal } from './AuditLogDetailModal';
import { AuditResult } from './AuditResult';
import { auditLabels as a } from './auditLabels';

type Props = { api: PublicApiClient; user: SessionUser };
const dateFilterHint = { id: 'audit-filter-date-hint', text: a.dateHint };

export function AuditLogPage({ api, user }: Props) {
  const paused = useContext(ReadPauseContext);
  const lifetime = useRef({ api, generation: 0 });
  if (lifetime.current.api !== api)
    lifetime.current = { api, generation: lifetime.current.generation + 1 };
  if (!can(user, 'auditLogs.view'))
    return (
      <p role="alert" className="ja-error">
        {l.forbidden}
      </p>
    );
  const scope = `${lifetime.current.generation}|${user.id}|${user.role}|${user.status}|${user.mustChangePassword}|${paused}`;
  return <AuditLogContent key={scope} api={api} />;
}

function AuditLogContent({ api }: { api: PublicApiClient }) {
  const date = useDate();
  const navigate = useNavigate();
  const paused = useContext(ReadPauseContext);
  const { preferences } = usePreferences();
  const search = useUrlSearch(
    '/audit-logs',
    parseAuditQuery,
    serializeAuditQuery,
    preferences.pageSize
  );
  const applied = search.values;
  const defaults = createDefaultAuditFilters();
  const filterCount = search.valid
    ? [
        applied.actor,
        applied.method,
        applied.from !== defaults.from || applied.to !== defaults.to,
      ].filter(Boolean).length
    : 0;
  const raw = new URLSearchParams(search.search);
  const missingDates = !raw.has('from') || !raw.has('to');
  const canonical = search.serializeUrl(search.values);
  const enabled = search.valid && !missingDates && !paused;
  const [reload, setReload] = useState(0);
  const state = useRead<ListResponse<AuditLog>>(
    api,
    '/audit-logs',
    search.requestSearch,
    reload,
    enabled
  );
  const previous = useRef<{ key: string; data: ListResponse<AuditLog> }>(
    undefined
  );
  if (state.data)
    previous.current = { key: search.requestSearch, data: state.data };
  const data = enabled
    ? state.data ??
      (previous.current?.key === search.requestSearch
        ? previous.current.data
        : undefined)
    : undefined;
  const key = `${search.requestSearch}|${search.navigationKey.key ?? ''}`;
  const [selection, setSelection] = useState<{ key: string; id: number }>();
  const selected = selection?.key === key ? selection.id : undefined;
  const { form, retry } = useFilterToast(search.fields, a.conditions);
  const outOfRange =
    !!data && data.pagination.page > Math.max(1, data.pagination.pages);

  useEffect(() => {
    if (search.valid && missingDates && !paused)
      void navigate(`/audit-logs?${canonical}`, { replace: true });
  }, [search.valid, missingDates, paused, canonical, navigate]);
  useEffect(() => {
    setSelection(undefined);
  }, [key]);

  const submit = () => {
    const values = { ...search.draft, page: '1' };
    if (search.commit(values)) setReload((value) => value + 1);
    else retry();
  };
  const resetFilters = () => {
    if (search.commit(createDefaultAuditFilters(Date.now()), 'preferred'))
      setReload((value) => value + 1);
  };
  const input = (name: 'actor' | 'from' | 'to', label: string) => (
    <FilterInput
      id={`audit-filter-${name}`}
      label={label}
      type={name === 'actor' ? 'text' : 'date'}
      inRange={name !== 'actor'}
      placeholder={name === 'actor' ? l.filter.actorPlaceholder : undefined}
      value={search.draft[name]}
      disabled={paused}
      error={search.fields[name]}
      aria-describedby={name === 'actor' ? undefined : dateFilterHint.id}
      onChange={(event) =>
        search.setDraft({ ...search.draft, [name]: event.target.value })
      }
    />
  );
  const open = (id: number, button: HTMLButtonElement) => {
    if (!enabled || state.loading) return;
    button.focus();
    setSelection({ key, id });
  };
  return (
    <>
      <PageHeading
        title={l.auditLogs}
        eyebrow="WORKSPACE"
        actions={
          <button
            type="button"
            disabled={paused || !search.valid || missingDates}
            onClick={() => setReload((value) => value + 1)}
          >
            {l.refresh}
          </button>
        }
      />
      <section className="ja-card">
        <form
          ref={form}
          className="ja-item-filters ja-audit-filters"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <FilterRange
            title={a.period}
            start={input('from', a.from)}
            end={input('to', a.to)}
          />
          {input('actor', a.actorFilter)}
          <label className="ja-edit-field">
            <span>{a.methodFilter}</span>
            <select
              id="audit-filter-method"
              aria-label={a.methodFilter}
              value={search.draft.method}
              disabled={paused}
              aria-invalid={!!search.fields.method}
              aria-describedby={
                search.fields.method ? 'audit-filter-method-error' : undefined
              }
              onChange={(event) =>
                search.setDraft({ ...search.draft, method: event.target.value })
              }
            >
              <option value="">{l.itemList.all}</option>
              {(search.draft.method === 'GET' ||
                search.values.method === 'GET') && (
                <option value="GET">{a.legacyReadMethod}</option>
              )}
              {search.draft.method &&
                !AUDIT_METHODS.includes(search.draft.method as HttpMethod) && (
                  <option value={search.draft.method}>
                    {l.adminList.unknownValue(search.draft.method)}
                  </option>
                )}
              {AUDIT_MUTATION_METHODS.map((method) => (
                <option key={method} value={method}>
                  {method}
                </option>
              ))}
            </select>
            {search.fields.method && (
              <small id="audit-filter-method-error" className="ja-field-error">
                {search.fields.method}
              </small>
            )}
          </label>
          {search.fields.limit && (
            <label className="ja-edit-field">
              <span>{l.itemList.perPage}</span>
              <select
                id="audit-filter-limit"
                aria-label={l.itemList.perPage}
                value={search.draft.limit}
                disabled={paused}
                aria-invalid
                aria-describedby="audit-filter-limit-error"
                onChange={(event) =>
                  search.setDraft({
                    ...search.draft,
                    limit: event.target.value,
                  })
                }
              >
                {!AUDIT_LIMITS.some(
                  (limit) => limit === search.draft.limit
                ) && (
                  <option value={search.draft.limit}>
                    {l.adminList.unknownValue(search.draft.limit)}
                  </option>
                )}
                {AUDIT_LIMITS.map((limit) => (
                  <option key={limit} value={limit}>
                    {limit}
                    {l.countUnit}
                  </option>
                ))}
              </select>
              <small id="audit-filter-limit-error" className="ja-field-error">
                {search.fields.limit}
              </small>
            </label>
          )}
          <FilterActions
            count={filterCount}
            disabled={paused}
            hint={dateFilterHint}
            reset={resetFilters}
          />
        </form>
        <ReadState
          state={state}
          retry={() => setReload((value) => value + 1)}
        />
      </section>
      {data && (
        <section className="ja-card">
          <ResultsToolbar
            title={`${l.auditLogs} ${l.itemList.list}`}
            total={data.pagination.total}
          />
          {outOfRange && (
            <OutOfRangeNotice
              pages={data.pagination.pages}
              disabled={paused}
              onFirstPage={() => search.commit({ ...search.values, page: '1' })}
            />
          )}
          <TableRegion>
            <table className="ja-data-table ja-audit-table">
              <caption className="ja-sr-only">
                {l.auditLogs} {l.itemList.list}
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="ja-cell-center">
                    {l.datetime}
                  </th>
                  <th scope="col">{l.actor}</th>
                  <th scope="col" className="ja-cell-center">
                    {l.method}
                  </th>
                  <th scope="col">{l.path}</th>
                  <th scope="col" className="ja-cell-center">
                    {l.result}
                  </th>
                  <th scope="col" className="ja-cell-center">
                    {a.ip}
                  </th>
                </tr>
              </thead>
              <tbody>
                {!data.data.length &&
                  !outOfRange &&
                  !state.error &&
                  !state.loading && (
                    <EmptyTableRow
                      columns={6}
                      kind="audit"
                      onReset={filterCount ? resetFilters : undefined}
                      disabled={paused}
                    />
                  )}
                {data.data.map((log) => (
                  <tr
                    key={log.id}
                    data-audit-id={log.id}
                    onClick={(event) => {
                      if (
                        event.target instanceof Element &&
                        event.target.closest('button,a')
                      )
                        return;
                      const trigger =
                        event.currentTarget.querySelector('button');
                      if (trigger) open(log.id, trigger);
                    }}
                  >
                    <th scope="row" className="ja-cell-center">
                      <button
                        type="button"
                        className="ja-audit-detail-trigger"
                        disabled={paused || state.loading}
                        aria-label={a.details(
                          log.method,
                          log.path,
                          date(log.createdAt)
                        )}
                        onClick={(event) => open(log.id, event.currentTarget)}
                      >
                        <time dateTime={log.createdAt}>
                          {date(log.createdAt)}
                        </time>
                      </button>
                    </th>
                    <td className="ja-audit-actor">
                      <span>
                        {log.actorName || log.actorEmail || a.anonymous}
                      </span>
                      {log.actorName && log.actorEmail && (
                        <small>{log.actorEmail}</small>
                      )}
                    </td>
                    <td className="ja-cell-center">
                      <span className="ja-badge ja-audit-method">
                        {log.method}
                      </span>
                    </td>
                    <td className="ja-audit-path">
                      <span>{log.path}</span>
                    </td>
                    <td className="ja-audit-result ja-cell-center">
                      <AuditResult log={log} />
                    </td>
                    <td className="ja-cell-center">{log.ip}</td>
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
                options={AUDIT_LIMITS}
                value={search.values.limit}
                disabled={paused}
                onChange={(event) =>
                  search.commit(
                    { ...search.values, page: '1', limit: event.target.value },
                    'explicit'
                  )
                }
              />
            }
            disabled={paused || state.loading}
            onPage={(page) =>
              search.commit({ ...search.values, page: String(page) })
            }
          />
        </section>
      )}
      {selected !== undefined && enabled && (
        <AuditLogDetailModal
          key={selected}
          api={api}
          id={selected}
          onClose={() => setSelection(undefined)}
        />
      )}
    </>
  );
}
