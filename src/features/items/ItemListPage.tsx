import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router';
import type { PublicApiClient } from '../../api/client';
import type {
  Category,
  Item,
  ItemStatus,
  ItemSummary,
  ListResponse,
  SessionUser,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import {
  DEFAULT_ITEM_FILTERS,
  parseItemQuery,
  serializeItemQuery,
} from '../../shared/items';
import { useUrlSearch } from '../../shared/routing/useUrlSearch';
import {
  PAGE_SIZES,
  usePreferences,
} from '../../shared/preferences/PreferencesProvider';
import { useArrivalToast } from '../../shared/routing/NavigationNotice';
import { PageHeading } from '../../shared/ui/PageHeading';
import { StatTiles } from '../../shared/ui/StatTiles';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import { EmptyTableRow } from '../../shared/ui/EmptyTableRow';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ReadState } from '../../shared/ui/ReadState';
import { useNotify } from '../../shared/ui/Toast';
import { useFilterToast } from '../../shared/ui/form/useFilterToast';
import { errorText, quiet } from '../../shared/ui/feedback';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { useRead } from '../../shared/ui/useRead';
import {
  OutOfRangeNotice,
  PageSizeSelect,
  Pagination,
  ResultsToolbar,
} from '../../shared/ui/ListLayout';
import { ItemFilters } from './ItemFilters';
import { ItemTable } from './ItemTable';
import { ExportDialog } from './ExportDialog';

export function ItemListPage({
  api,
  user,
}: {
  api: PublicApiClient;
  user: SessionUser;
}) {
  const { preferences } = usePreferences();
  const search = useUrlSearch(
    '/items',
    parseItemQuery,
    serializeItemQuery,
    preferences.pageSize
  );
  const applied = search.values;
  const filterCount = search.valid
    ? [
        applied.q,
        applied.status,
        applied.categoryId,
        applied.createdFrom || applied.createdTo,
        applied.amountMin || applied.amountMax,
      ].filter(Boolean).length
    : 0;
  const notify = useNotify();
  const { form: filterForm, retry: retryFilters } = useFilterToast(
    search.fields,
    l.itemList.conditionNames
  );
  const heading = useRef<HTMLHeadingElement>(null);
  const paused = useContext(ReadPauseContext);
  useArrivalToast(`/items${search.search}`, heading, paused);
  const mounted = useMountedRef();
  const [reload, setReload] = useState(0);
  const state = useRead<ListResponse<Item, ItemSummary>>(
    api,
    '/items',
    search.requestSearch,
    reload,
    search.valid
  );
  const categories = useRead<ListResponse<Category>>(
    api,
    '/categories',
    '',
    reload
  );
  const canBulk = can(user, 'items.bulkUpdate');
  const bulkDescriptionId = useId();
  const key = `${search.requestSearch}|${reload}|${user.id}|${user.role}|${canBulk}|${paused}`;
  const currentKey = useRef(key);
  currentKey.current = key;
  const [selection, setSelection] = useState<{ key: string; ids: number[] }>({
    key,
    ids: [],
  });
  const selected = selection.key === key ? selection.ids : [];
  const [expansion, setExpansion] = useState<{ key: string; ids: number[] }>({
    key,
    ids: [],
  });
  const expanded = expansion.key === key ? expansion.ids : [];
  const [status, setStatus] = useState<ItemStatus>('active');
  const [bulkRequest, setBulkRequest] = useState<{
    api: PublicApiClient;
    key: string;
    navigationKey: typeof search.navigationKey;
    data: ListResponse<Item, ItemSummary>;
    selection: typeof selection;
    ids: number[];
    status: ItemStatus;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const operation = useRef(0);
  const focusAfterError = useRef(false);
  const currentBulkRequest =
    bulkRequest?.api === api &&
    bulkRequest.key === key &&
    bulkRequest.navigationKey === search.navigationKey &&
    bulkRequest.data === state.data &&
    bulkRequest.selection === selection &&
    bulkRequest.status === status &&
    !state.loading &&
    !busy
      ? bulkRequest
      : null;
  useEffect(() => {
    operation.current += 1;
    pending.current = false;
    setBusy(false);
    setBulkRequest(null);
    setSelection({ key, ids: [] });
    setExpansion({ key, ids: [] });
  }, [key, search.navigationKey]);
  useEffect(() => {
    focusAfterError.current = false;
    notify.clear('item.bulk');
  }, [search.requestSearch, user.id, user.role, paused, notify]);
  useLayoutEffect(() => {
    if (
      focusAfterError.current &&
      !busy &&
      !paused &&
      canBulk &&
      document.activeElement === document.body
    )
      heading.current?.focus();
    if (!busy) focusAfterError.current = false;
  }, [busy, paused, canBulk]);
  const askToUpdateStatus = (trigger: HTMLButtonElement) => {
    const data = state.data;
    if (
      !canBulk ||
      paused ||
      pending.current ||
      state.loading ||
      !data ||
      !selected.length
    )
      return;
    const ids = selected.filter((id) =>
      data.data.some((item) => item.id === id)
    );
    if (!ids.length) return;
    trigger.focus();
    setBulkRequest({
      api,
      key,
      navigationKey: search.navigationKey,
      data,
      selection,
      ids,
      status,
    });
  };
  const updateStatus = async () => {
    if (!currentBulkRequest || pending.current || !mounted.current) return;
    const { ids, status } = currentBulkRequest;
    setBulkRequest(null);
    const requestKey = key;
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      currentKey.current === requestKey &&
      operation.current === request;
    pending.current = true;
    setBusy(true);
    try {
      const result = await api.post<{ data: { updated: number } }>(
        '/items/bulk-status',
        { ids, status }
      );
      if (active()) {
        setSelection({ key, ids: [] });
        setReload((value) => value + 1);
        // Clear the old result before showing the successful change.
        notify.success(
          l.itemList.bulkSuccess(result.data.updated),
          'item.bulk'
        );
      }
    } catch (reason) {
      if (active() && !quiet(reason)) {
        focusAfterError.current = true;
        notify.error(errorText(reason), 'item.bulk');
      }
    } finally {
      if (operation.current === request) {
        pending.current = false;
        if (mounted.current) setBusy(false);
      }
    }
  };
  const data = search.valid ? state.data : undefined;
  const disabled = busy || paused;
  const outOfRange =
    !!data && data.pagination.page > Math.max(1, data.pagination.pages);
  const resetFilters = () => {
    if (search.commit({ ...DEFAULT_ITEM_FILTERS }, 'preferred'))
      setReload((value) => value + 1);
  };
  const createAction = can(user, 'items.create') && (
    <Link
      className="ja-button ja-primary"
      to={`/items/new?from=${encodeURIComponent(`/items${search.search}`)}`}
    >
      {l.catalog.create}
    </Link>
  );
  const sort = (field: string) =>
    search.commit({
      ...search.values,
      page: '1',
      sort: `${field}:${
        search.values.sort === `${field}:asc` ? 'desc' : 'asc'
      }`,
    });
  return (
    <>
      <PageHeading
        title={l.items}
        eyebrow="WORKSPACE"
        headingRef={heading}
        actions={
          <>
            <ExportDialog
              api={api}
              user={user}
              filters={search.values}
              resultCount={data?.pagination.total}
              disabled={disabled || !search.valid || state.loading || !data}
            />
            <button
              type="button"
              disabled={disabled}
              onClick={() => setReload((value) => value + 1)}
            >
              {l.refresh}
            </button>
            {createAction}
          </>
        }
      />
      <section className="ja-card ja-item-filter-card">
        <ItemFilters
          formRef={filterForm}
          values={search.draft}
          setValues={search.setDraft}
          fields={search.fields}
          categories={categories.data?.data ?? []}
          categoriesLoading={categories.loading}
          appliedCount={filterCount}
          submit={(event) => {
            event.preventDefault();
            if (search.commit({ ...search.draft, page: '1' }))
              setReload((value) => value + 1);
            else retryFilters();
          }}
          reset={resetFilters}
        />
        <ReadState
          state={state}
          retry={() => setReload((value) => value + 1)}
        />
        <ReadState
          state={categories}
          retry={() => setReload((value) => value + 1)}
        />
      </section>
      {data && (
        <>
          {data.summary && (
            <StatTiles
              compact
              metrics={[
                {
                  label: l.itemList.all,
                  value: data.summary.total,
                  unit: l.countUnit,
                },
                ...Object.entries(data.summary.byStatus).map(
                  ([key, value]) => ({
                    label: l.status[key as ItemStatus],
                    value,
                    unit: l.countUnit,
                  })
                ),
              ]}
            />
          )}
          <section className="ja-card">
            <ResultsToolbar
              title={`${l.items} ${l.itemList.list}`}
              total={data.pagination.total}
              selection={
                canBulk
                  ? { count: selected.length, id: bulkDescriptionId }
                  : undefined
              }
            >
              {canBulk && (
                <div className="ja-bulk-tools">
                  {!selected.length && (
                    <span id={bulkDescriptionId} hidden>
                      {l.itemList.selectionPrompt}
                    </span>
                  )}
                  <label>
                    <span className="ja-bulk-label">{l.state}</span>
                    <select
                      className="ja-list-select"
                      aria-label={l.itemList.bulkStatus}
                      value={status}
                      disabled={disabled}
                      onChange={(e) => setStatus(e.target.value as ItemStatus)}
                    >
                      {Object.entries(l.status).map(([value, text]) => (
                        <option key={value} value={value}>
                          {text}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    aria-describedby={bulkDescriptionId}
                    onClick={(event) => askToUpdateStatus(event.currentTarget)}
                    disabled={disabled || state.loading || !selected.length}
                  >
                    <span className="ja-bulk-full">
                      {l.itemList.bulkAction}
                    </span>
                    <span className="ja-bulk-short" aria-hidden="true">
                      {l.itemList.bulkActionShort(selected.length)}
                    </span>
                  </button>
                </div>
              )}
            </ResultsToolbar>
            {outOfRange && (
              <OutOfRangeNotice
                pages={data.pagination.pages}
                disabled={disabled}
                onFirstPage={() =>
                  search.commit({ ...search.values, page: '1' })
                }
              />
            )}
            <ItemTable
              rows={data.data}
              emptyRow={
                !data.data.length &&
                !outOfRange && (
                  <EmptyTableRow
                    columns={canBulk ? 11 : 10}
                    kind={filterCount ? 'filtered' : 'unregistered'}
                    onReset={filterCount ? resetFilters : undefined}
                    createAction={!filterCount && createAction}
                    disabled={disabled}
                  />
                )
              }
              categories={categories.data?.data ?? []}
              from={`/items${search.search}`}
              selectable={canBulk}
              selected={selected}
              onSelect={(ids) => setSelection({ key, ids })}
              expanded={expanded}
              onExpand={(ids) => setExpansion({ key, ids })}
              sort={search.values.sort}
              onSort={sort}
              disabled={disabled}
            />
            <Pagination
              pagination={data.pagination}
              pageSize={
                <PageSizeSelect
                  label={l.itemList.perPage}
                  options={PAGE_SIZES}
                  value={search.values.limit}
                  disabled={disabled}
                  onChange={(e) =>
                    search.commit(
                      { ...search.values, limit: e.target.value, page: '1' },
                      'explicit'
                    )
                  }
                />
              }
              disabled={disabled}
              onPage={(page) =>
                search.commit({
                  ...search.values,
                  page: String(page),
                })
              }
            />
          </section>
        </>
      )}
      {currentBulkRequest && (
        <ConfirmDialog
          title={l.itemList.bulkAction}
          confirmLabel={l.itemList.bulkAction}
          onConfirm={() => void updateStatus()}
          onClose={() => setBulkRequest(null)}
        >
          <p>
            {l.itemList.bulkConfirm(
              currentBulkRequest.ids.length,
              l.status[currentBulkRequest.status]
            )}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
