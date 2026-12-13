import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { PublicApiClient } from '../../api/client';
import type { Category, ListResponse, SessionUser } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import { PageHeading } from '../../shared/ui/PageHeading';
import { errorText, quiet } from '../../shared/ui/feedback';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ReadState } from '../../shared/ui/ReadState';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { useRead } from '../../shared/ui/useRead';
import { ResultsToolbar, TableRegion } from '../../shared/ui/ListLayout';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import { DeleteTarget } from '../../shared/ui/DeleteTarget';
import { EmptyTableRow } from '../../shared/ui/EmptyTableRow';
import { useNotify } from '../../shared/ui/Toast';
import { CategoryModal } from './CategoryModal';

function CategoryAvailability({ active }: { active: boolean }) {
  return (
    <span className={`ja-badge ${active ? 'is-active' : 'is-inactive'}`}>
      {active ? l.enabled : l.item.categoryInactive}
    </span>
  );
}

export function CategoryPage({
  api,
  user,
}: {
  api: PublicApiClient;
  user: SessionUser;
}) {
  const mounted = useMountedRef();
  const notify = useNotify();
  const paused = useContext(ReadPauseContext);
  const canManage = can(user, 'categories.manage');
  const pausedRef = useRef(paused);
  const canManageRef = useRef(canManage);
  pausedRef.current = paused;
  canManageRef.current = canManage;
  const operation = useRef(0);
  const pending = useRef(false);
  const [reload, setReload] = useState(0);
  const state = useRead<ListResponse<Category>>(api, '/categories', '', reload);
  const [previousRows, setPreviousRows] = useState<Category[]>([]);
  const rows = state.data?.data ?? previousRows;
  const [editor, setEditor] = useState<Category | null | undefined>();
  const [deleteRequest, setDeleteRequest] = useState<{
    api: PublicApiClient;
    scope: string;
    reload: number;
    category: Category;
  } | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const focusAfterError = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const scope = `${user.id}:${user.role}:${user.status}:${user.mustChangePassword}`;
  const categoryToDelete =
    deleteRequest?.api === api &&
    deleteRequest.scope === scope &&
    deleteRequest.reload === reload &&
    !paused &&
    canManage &&
    !state.loading &&
    state.data?.data.includes(deleteRequest.category)
      ? deleteRequest.category
      : null;
  const focusAfterDelete = useRef<{
    scope: string;
    after?: ListResponse<Category>;
  } | null>(null);

  useEffect(() => {
    if (state.data) setPreviousRows(state.data.data);
  }, [state.data]);
  useEffect(() => {
    operation.current += 1;
    focusAfterDelete.current = null;
    pending.current = false;
    setEditor(undefined);
    setDeleteRequest(null);
    setDeletingId(null);
    focusAfterError.current = false;
    notify.clear('category.delete');
  }, [api, paused, canManage, scope, notify]);
  useLayoutEffect(() => {
    const request = focusAfterDelete.current;
    if (!request || request.scope !== scope || paused || !canManage) return;
    if (
      deletingId !== null ||
      state.loading ||
      !state.data ||
      state.data === request.after
    )
      return;
    heading.current?.focus();
    if (document.activeElement === heading.current)
      focusAfterDelete.current = null;
  }, [scope, paused, canManage, deletingId, state.loading, state.data]);
  useLayoutEffect(() => {
    if (!focusAfterError.current || deletingId !== null || paused || !canManage)
      return;
    focusAfterError.current = false;
    if (document.activeElement === document.body) heading.current?.focus();
  }, [deletingId, paused, canManage]);

  const askToRemove = (category: Category, trigger: HTMLButtonElement) => {
    if (
      pausedRef.current ||
      !canManageRef.current ||
      pending.current ||
      state.loading ||
      !state.data?.data.includes(category)
    )
      return;
    trigger.focus();
    setDeleteRequest({ api, scope, reload, category });
  };
  const remove = async () => {
    const category = categoryToDelete;
    if (!category || !mounted.current || pending.current) return;
    setDeleteRequest(null);
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      request === operation.current &&
      !pausedRef.current &&
      canManageRef.current;
    pending.current = true;
    setDeletingId(category.id);
    try {
      await api.delete(`/categories/${category.id}`);
      if (active()) {
        focusAfterDelete.current = { scope, after: state.data };
        setReload((value) => value + 1);
        notify.deleted(l.catalog.deleteSuccess, 'category.delete');
      }
    } catch (reason) {
      if (active() && !quiet(reason)) {
        focusAfterError.current = true;
        notify.error(errorText(reason), 'category.delete');
      }
    } finally {
      if (request === operation.current) pending.current = false;
      if (active()) setDeletingId(null);
    }
  };
  const openEditor = (category: Category | null) => {
    if (pausedRef.current || !canManageRef.current || pending.current) return;
    setEditor(category);
  };
  const saved = () => {
    if (!mounted.current || pausedRef.current || !canManageRef.current) return;
    setEditor(undefined);
    notify.success(l.catalog.saveSuccess);
    setReload((value) => value + 1);
  };
  const createAction = canManage && (
    <button
      type="button"
      className="ja-primary"
      onClick={() => openEditor(null)}
      disabled={paused || deletingId !== null}
    >
      {l.catalog.create}
    </button>
  );

  return (
    <>
      <PageHeading
        title={l.categories}
        eyebrow="WORKSPACE"
        headingRef={heading}
        actions={
          <>
            <button
              type="button"
              onClick={() => setReload((value) => value + 1)}
              disabled={paused}
            >
              {l.refresh}
            </button>
            {createAction}
          </>
        }
      />
      <section className="ja-card">
        <ReadState
          state={state}
          retry={() => setReload((value) => value + 1)}
        />
        {state.data && (
          <ResultsToolbar
            title={`${l.categories} ${l.itemList.list}`}
            total={rows.length}
          />
        )}
        {(rows.length > 0 || state.data) && (
          <TableRegion>
            <table className="ja-data-table ja-category-table">
              <caption className="ja-sr-only">
                {l.categories} {l.itemList.list}
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="ja-cell-center">
                    {l.catalog.sortOrder}
                  </th>
                  <th scope="col" className="ja-cell-center">
                    {l.catalog.code}
                  </th>
                  <th scope="col" className="ja-category-name">
                    {l.catalog.name}
                  </th>
                  <th scope="col" className="ja-cell-center">
                    {l.catalog.isActive}
                  </th>
                  <th scope="col" className="ja-category-description">
                    {l.catalog.description}
                  </th>
                  {canManage && (
                    <th
                      scope="col"
                      className="ja-category-actions ja-table-actions"
                    >
                      {l.catalog.actions}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {!rows.length && (
                  <EmptyTableRow
                    columns={canManage ? 6 : 5}
                    createAction={createAction}
                  />
                )}
                {rows.map((category) => (
                  <tr key={category.id}>
                    <td className="ja-cell-center">{category.sortOrder}</td>
                    <td className="ja-cell-center">{category.code}</td>
                    <td className="ja-category-name">{category.name}</td>
                    <td className="ja-cell-center">
                      <CategoryAvailability active={category.isActive} />
                    </td>
                    <td className="ja-category-description">
                      {category.description || '-'}
                    </td>
                    {canManage && (
                      <td className="ja-category-actions ja-table-actions">
                        <div className="ja-row-actions">
                          <button
                            type="button"
                            aria-label={`${category.code} · ${category.name} ${l.catalog.edit}`}
                            onClick={() => openEditor(category)}
                            disabled={paused || deletingId !== null}
                          >
                            {l.catalog.edit}
                          </button>
                          <button
                            type="button"
                            className="ja-danger"
                            aria-label={`${category.code} · ${category.name} ${l.catalog.remove}`}
                            onClick={(event) =>
                              askToRemove(category, event.currentTarget)
                            }
                            disabled={
                              paused ||
                              deletingId !== null ||
                              state.loading ||
                              !state.data
                            }
                          >
                            {l.catalog.remove}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
      </section>
      {editor !== undefined && canManage && !paused && (
        <CategoryModal
          api={api}
          category={editor}
          onClose={() => setEditor(undefined)}
          onSaved={saved}
        />
      )}
      {categoryToDelete && (
        <ConfirmDialog
          title={`${l.categories} ${l.catalog.remove}`}
          visibleTitle={l.catalog.remove}
          eyebrow={l.categories}
          confirmLabel={l.catalog.remove}
          onConfirm={() => void remove()}
          onClose={() => setDeleteRequest(null)}
          danger
        >
          <DeleteTarget
            fields={[
              [l.catalog.sortOrder, categoryToDelete.sortOrder],
              [l.catalog.code, categoryToDelete.code],
              [l.catalog.name, categoryToDelete.name],
              [
                l.catalog.isActive,
                <CategoryAvailability active={categoryToDelete.isActive} />,
              ],
            ]}
          />
          <p>{l.catalog.deleteConfirm}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
