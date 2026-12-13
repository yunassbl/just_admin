import { useContext, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ApiError, PublicApiClient } from '../../api/client';
import type {
  ListResponse,
  Post,
  PostState,
  SessionUser,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import {
  FilterActions,
  FilterInput,
  FilterRange,
} from '../../shared/ui/FilterForm';
import { PageHeading } from '../../shared/ui/PageHeading';
import { DeleteTarget } from '../../shared/ui/DeleteTarget';
import {
  DEFAULT_POST_FILTERS,
  parsePostQuery,
  POST_ACTIONS,
  POST_STATES,
  postState,
  serializePostQuery,
} from '../../shared/posts';
import { useUrlSearch } from '../../shared/routing/useUrlSearch';
import { useArrivalToast } from '../../shared/routing/NavigationNotice';
import { isValidHttpsUrl } from '../../shared/validation';
import { errorText, quiet } from '../../shared/ui/feedback';
import { useFilterToast } from '../../shared/ui/form/useFilterToast';
import { useDate } from '../../shared/ui/format';
import {
  OutOfRangeNotice,
  Pagination,
  ResultsToolbar,
  TableRegion,
} from '../../shared/ui/ListLayout';
import { Modal } from '../../shared/ui/Modal';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ReadState } from '../../shared/ui/ReadState';
import { EmptyTableRow } from '../../shared/ui/EmptyTableRow';
import { useNotify } from '../../shared/ui/Toast';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { useRead } from '../../shared/ui/useRead';
import { postLabels as p } from './postLabels';

const labels = l.postList;
const stateFilterHint = {
  id: 'post-filter-state-hint',
  text: labels.automatic,
};

type Props = { api: PublicApiClient; user: SessionUser };
type Action = 'pause' | 'delete';
type Confirmation = { key: string; post: Post; action: Action };

export function PostListPage({ api, user }: Props) {
  const paused = useContext(ReadPauseContext);
  // Reset and account changes discard dialogs and invalidate their async work.
  const scope = `${user.id}|${user.role}|${user.status}|${user.mustChangePassword}|${paused}`;
  return <PostListContent key={scope} api={api} user={user} />;
}

function PostListContent({ api, user }: Props) {
  const search = useUrlSearch('/posts', parsePostQuery, serializePostQuery);
  const applied = search.values;
  const filterCount = search.valid
    ? [applied.q, applied.state, applied.from || applied.to].filter(Boolean)
        .length
    : 0;
  const date = useDate();
  const notify = useNotify();
  const paused = useContext(ReadPauseContext);
  const mounted = useMountedRef();
  const canManage = can(user, 'posts.manage');
  const [reload, setReload] = useState(0);
  const state = useRead<ListResponse<Post>>(
    api,
    '/posts',
    search.search,
    reload,
    search.valid
  );
  const previous = useRef<{ key: string; data: ListResponse<Post> }>(undefined);
  if (state.data) previous.current = { key: search.search, data: state.data };
  const data = search.valid
    ? state.data ??
      (previous.current?.key === search.search
        ? previous.current.data
        : undefined)
    : undefined;
  const from = `/posts${search.search}`;
  const key = `${search.search}|${search.navigationKey.key ?? ''}`;
  const current = useRef({ key, api });
  current.current = { key, api };
  const pending = useRef(false);
  const operation = useRef(0);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const dialog = confirmation?.key === key ? confirmation : undefined;
  const [dialogError, setDialogError] = useState('');
  const errorElement = useRef<HTMLParagraphElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { form, retry } = useFilterToast(search.fields, labels.conditions);
  const table = useRef<HTMLTableElement>(null);
  const focusAfterRead = useRef<{ key: string; postId?: number }>(undefined);
  const [clock, setClock] = useState(Date.now);

  useArrivalToast(from, heading, paused);

  useEffect(() => {
    operation.current += 1;
    pending.current = false;
    setBusy(false);
    setConfirmation(undefined);
    setDialogError('');
    focusAfterRead.current = undefined;
  }, [key, api]);
  useEffect(() => {
    if (dialogError) errorElement.current?.focus();
  }, [dialogError]);
  useEffect(() => {
    if (state.data) setClock(Date.now());
  }, [state.data]);
  useEffect(() => {
    const target = focusAfterRead.current;
    if (!target || target.key !== key || state.loading) return;
    focusAfterRead.current = undefined;
    const rowAction =
      target.postId === undefined
        ? null
        : table.current?.querySelector<HTMLElement>(
            `[data-post-id="${target.postId}"] [data-post-action="edit"]`
          );
    (rowAction ?? heading.current)?.focus();
  }, [key, state.data, state.loading]);
  useEffect(() => {
    if (!data || paused) return;
    const now = Date.now();
    let wait = 30_000;
    data.data.forEach((post) => {
      const boundaries = [Date.parse(post.endAt)];
      if (post.isActive) boundaries.push(Date.parse(post.startAt));
      boundaries.forEach((time) => {
        if (time > now) wait = Math.min(wait, time - now + 1);
      });
    });
    const timer = window.setTimeout(() => {
      const now = Date.now();
      setClock(now);
      if (
        !pending.current &&
        (search.values.state ||
          data.data.some((post) => postState(post, now) !== post.state))
      )
        setReload((value) => value + 1);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [data, paused, clock, search.values.state]);

  const disabled = paused || busy;
  const actionDisabled = disabled || state.loading || !!state.error;
  const outOfRange =
    !!data && data.pagination.page > Math.max(1, data.pagination.pages);
  const resetFilters = () => {
    if (search.commit({ ...DEFAULT_POST_FILTERS }))
      setReload((value) => value + 1);
  };
  const createAction = canManage && (
    <Link
      className="ja-button ja-primary"
      to={`/posts/new?from=${encodeURIComponent(from)}`}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : undefined}
      onClick={(event) => {
        if (disabled) event.preventDefault();
      }}
    >
      {l.catalog.create}
    </Link>
  );
  const closeDialog = () => {
    if (pending.current) return;
    setConfirmation(undefined);
    setDialogError('');
  };
  const openDialog = (
    post: Post,
    action: Action,
    origin: HTMLButtonElement
  ) => {
    if (!canManage || actionDisabled || pending.current) return;
    origin.focus();
    const state = postState(post, Date.now());
    if (action === 'delete' && state === 'live') {
      notify.error(labels.liveDeleteHint, 'post.delete');
      return;
    }
    if (!POST_ACTIONS[state][action]) return;
    setDialogError('');
    setConfirmation({ key, post, action });
  };
  const confirm = async () => {
    if (!dialog || !canManage || actionDisabled || pending.current) return;
    const latest = state.data?.data.find((post) => post.id === dialog.post.id);
    if (
      !latest ||
      !POST_ACTIONS[postState(latest, Date.now())][dialog.action]
    ) {
      setConfirmation(undefined);
      notify.error(labels.changed, `post.${dialog.action}`);
      focusAfterRead.current = { key };
      setReload((value) => value + 1);
      return;
    }
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      operation.current === request &&
      current.current.key === key &&
      current.current.api === api;
    pending.current = true;
    setBusy(true);
    setDialogError('');
    try {
      if (dialog.action === 'pause')
        await api.post(`/posts/${dialog.post.id}/pause`);
      else await api.delete(`/posts/${dialog.post.id}`);
      if (!active()) return;
      setConfirmation(undefined);
      if (dialog.action === 'pause')
        notify.success(labels.paused, 'post.pause');
      else notify.deleted(labels.deleted, 'post.delete');
      focusAfterRead.current = {
        key,
        postId: dialog.action === 'pause' ? dialog.post.id : undefined,
      };
      setReload((value) => value + 1);
    } catch (reason) {
      if (!active()) return;
      if (quiet(reason)) setConfirmation(undefined);
      else if (
        reason instanceof ApiError &&
        (reason.status === 409 || reason.status === 404)
      ) {
        setConfirmation(undefined);
        notify.error(errorText(reason), `post.${dialog.action}`);
        focusAfterRead.current = { key };
        setReload((value) => value + 1);
      } else setDialogError(errorText(reason));
    } finally {
      if (operation.current === request) {
        pending.current = false;
        if (mounted.current) setBusy(false);
      }
    }
  };
  const submit = () => {
    const values = { ...search.draft, page: '1' };
    if (search.commit(values)) setReload((value) => value + 1);
    else retry();
  };
  const input = (name: 'q' | 'from' | 'to', title: string) => (
    <FilterInput
      id={`post-filter-${name}`}
      label={title}
      type={name === 'q' ? 'text' : 'date'}
      inRange={name !== 'q'}
      placeholder={name === 'q' ? l.filter.titlePlaceholder : undefined}
      value={search.draft[name]}
      disabled={disabled}
      error={search.fields[name]}
      onChange={(event) =>
        search.setDraft({ ...search.draft, [name]: event.target.value })
      }
    />
  );

  return (
    <>
      <PageHeading
        title={l.posts}
        eyebrow="WORKSPACE"
        headingRef={heading}
        actions={
          <>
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
      <section className="ja-card">
        <form
          ref={form}
          className="ja-item-filters ja-post-filters"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {input('q', labels.keyword)}
          <label className="ja-edit-field">
            <span>{labels.state}</span>
            <select
              id="post-filter-state"
              aria-label={labels.state}
              value={search.draft.state}
              disabled={disabled}
              aria-invalid={!!search.fields.state}
              aria-describedby={
                search.fields.state
                  ? `${stateFilterHint.id} post-filter-state-error`
                  : stateFilterHint.id
              }
              onChange={(event) =>
                search.setDraft({ ...search.draft, state: event.target.value })
              }
            >
              <option value="">{l.itemList.all}</option>
              {search.draft.state &&
                !POST_STATES.includes(search.draft.state as PostState) && (
                  <option value={search.draft.state}>
                    {l.adminList.unknownValue(search.draft.state)}
                  </option>
                )}
              {POST_STATES.map((value) => (
                <option value={value} key={value}>
                  {p.states[value]}
                </option>
              ))}
            </select>
            {search.fields.state && (
              <small id="post-filter-state-error" className="ja-field-error">
                {search.fields.state}
              </small>
            )}
          </label>
          <FilterRange
            title={labels.period}
            start={input('from', labels.from)}
            end={input('to', labels.to)}
          />
          <FilterActions
            count={filterCount}
            disabled={disabled}
            hint={stateFilterHint}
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
            title={`${l.posts} ${l.itemList.list}`}
            total={data.pagination.total}
          />
          {outOfRange && (
            <OutOfRangeNotice
              pages={data.pagination.pages}
              disabled={disabled}
              onFirstPage={() => search.commit({ ...search.values, page: '1' })}
            />
          )}
          <TableRegion>
            <table ref={table} className="ja-data-table ja-post-table">
              <caption className="ja-sr-only">
                {l.posts} {l.itemList.list}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{p.title}</th>
                  <th scope="col" className="ja-cell-center">
                    {p.type}
                  </th>
                  <th scope="col">{labels.content}</th>
                  <th scope="col" className="ja-cell-center">
                    {labels.periodColumn}
                  </th>
                  <th scope="col">{p.linkUrl}</th>
                  <th scope="col" className="ja-cell-center">
                    {l.state}
                  </th>
                  <th scope="col">{labels.author}</th>
                  {canManage && (
                    <th scope="col" className="ja-table-actions">
                      {l.catalog.actions}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {!data.data.length &&
                  !outOfRange &&
                  !state.error &&
                  !state.loading && (
                    <EmptyTableRow
                      columns={canManage ? 8 : 7}
                      kind={filterCount ? 'filtered' : 'unregistered'}
                      onReset={filterCount ? resetFilters : undefined}
                      createAction={!filterCount && createAction}
                      disabled={disabled}
                    />
                  )}
                {data.data.map((post) => {
                  const state = postState(post, clock);
                  const actions = POST_ACTIONS[state];
                  return (
                    <tr key={post.id} data-post-id={post.id}>
                      <th scope="row" className="ja-post-title">
                        <span>{post.title}</span>
                      </th>
                      <td className="ja-cell-center">{p.types[post.type]}</td>
                      <td className="ja-post-body">
                        {post.type === 'image' && post.imageUrl ? (
                          <img
                            className="ja-post-image"
                            src={post.imageUrl}
                            alt={labels.imagePreview(post.title)}
                            loading="lazy"
                          />
                        ) : (
                          <span title={post.body || undefined}>
                            {post.body || '-'}
                          </span>
                        )}
                      </td>
                      <td className="ja-post-period ja-cell-center">
                        <time dateTime={post.startAt}>
                          {date(post.startAt)}
                        </time>
                        <span> ~ </span>
                        <time dateTime={post.endAt}>{date(post.endAt)}</time>
                      </td>
                      <td className="ja-post-link">
                        {post.linkUrl && isValidHttpsUrl(post.linkUrl) ? (
                          <a
                            href={post.linkUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <span>{post.linkUrl}</span>
                          </a>
                        ) : (
                          <span>{post.linkUrl || '-'}</span>
                        )}
                      </td>
                      <td className="ja-cell-center">
                        <span className={`ja-badge is-${state}`}>
                          {p.states[state]}
                        </span>
                      </td>
                      <td className="ja-post-author">
                        <span>{post.createdBy.name}</span>
                        <small>{date(post.createdAt)}</small>
                      </td>
                      {canManage && (
                        <td className="ja-table-actions">
                          <div className="ja-row-actions">
                            {actions.edit && (
                              <Link
                                className="ja-button"
                                data-post-action="edit"
                                to={`/posts/${
                                  post.id
                                }/edit?from=${encodeURIComponent(from)}`}
                                aria-label={labels.editLabel(post.title)}
                                aria-disabled={actionDisabled || undefined}
                                tabIndex={actionDisabled ? -1 : undefined}
                                onClick={(event) => {
                                  if (actionDisabled) event.preventDefault();
                                }}
                              >
                                {l.catalog.edit}
                              </Link>
                            )}
                            <button
                              type="button"
                              aria-label={labels.pauseLabel(post.title)}
                              disabled={actionDisabled || !actions.pause}
                              onClick={(event) =>
                                openDialog(post, 'pause', event.currentTarget)
                              }
                            >
                              {labels.pause}
                            </button>
                            <button
                              type="button"
                              className="ja-danger"
                              aria-label={labels.deleteLabel(post.title)}
                              aria-describedby={
                                state === 'live'
                                  ? 'post-live-delete-hint'
                                  : undefined
                              }
                              disabled={actionDisabled}
                              onClick={(event) =>
                                openDialog(post, 'delete', event.currentTarget)
                              }
                            >
                              {l.catalog.remove}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableRegion>
          <span id="post-live-delete-hint" hidden>
            {labels.liveDeleteHint}
          </span>
          <Pagination
            pagination={data.pagination}
            disabled={disabled || state.loading}
            onPage={(page) =>
              search.commit({ ...search.values, page: String(page) })
            }
          />
        </section>
      )}
      {dialog && canManage && !paused && (
        <Modal
          title={
            dialog.action === 'pause' ? labels.pauseTitle : labels.deleteTitle
          }
          visibleTitle={
            dialog.action === 'delete' ? l.catalog.remove : undefined
          }
          eyebrow={dialog.action === 'delete' ? l.posts : undefined}
          onClose={closeDialog}
          busy={busy}
        >
          {dialog.action === 'delete' ? (
            <DeleteTarget
              fields={[
                [p.title, dialog.post.title],
                [p.type, p.types[dialog.post.type]],
                [
                  labels.periodColumn,
                  `${date(dialog.post.startAt)} ~ ${date(dialog.post.endAt)}`,
                ],
                [l.state, p.states[postState(dialog.post, clock)]],
              ]}
            />
          ) : (
            <p className="ja-post-title">{dialog.post.title}</p>
          )}
          <p>
            {dialog.action === 'pause'
              ? labels.pauseConfirm
              : labels.deleteConfirm}
          </p>
          {dialogError && (
            <p
              ref={errorElement}
              role="alert"
              className="ja-error"
              tabIndex={-1}
            >
              {dialogError}
            </p>
          )}
          <div className="ja-dialog-actions">
            <button type="button" disabled={busy} onClick={closeDialog}>
              {l.cancel}
            </button>
            <button
              type="button"
              className={
                dialog.action === 'delete' ? 'ja-danger' : 'ja-primary'
              }
              disabled={busy || state.loading}
              onClick={() => void confirm()}
            >
              {busy
                ? l.loading
                : dialog.action === 'pause'
                ? labels.pause
                : l.catalog.remove}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
