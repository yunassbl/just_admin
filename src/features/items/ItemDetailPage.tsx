import {
  FormEvent,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useNavigate, useLocation, useParams } from 'react-router';
import { ApiError, PublicApiClient } from '../../api/client';
import type {
  Category,
  DataResponse,
  Item,
  ListResponse,
  SessionUser,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import { validateItem } from '../../shared/items';
import { useNavigationNotice } from '../../shared/routing/NavigationNotice';
import { UnsavedChangesPrompt } from '../../shared/routing/useUnsavedChangesGuard';
import { PageHeading } from '../../shared/ui/PageHeading';
import { BackToList } from '../../shared/ui/BackToList';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import { DeleteTarget } from '../../shared/ui/DeleteTarget';
import { DetailsList } from '../../shared/ui/DetailsList';
import { errorText, quiet } from '../../shared/ui/feedback';
import { useDate, number } from '../../shared/ui/format';
import { Modal } from '../../shared/ui/Modal';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ReadState } from '../../shared/ui/ReadState';
import { useNotify } from '../../shared/ui/Toast';
import { focusInvalid } from '../../shared/ui/form/focusInvalid';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { useRead } from '../../shared/ui/useRead';
import { ItemNotes } from './ItemNotes';
import { ItemAttachments } from './ItemAttachments';
import { ItemFields } from './ItemFields';
import { ItemStatusBadge } from './ItemStatusBadge';
import {
  draftChanged,
  draftInput,
  itemDraft,
  itemListReturn,
} from './itemForm';
import type { ItemDraft } from './itemForm';
import { itemLabels as t } from './itemLabels';

export function ItemDetail(props: { api: PublicApiClient; user: SessionUser }) {
  const { id } = useParams<'id'>();
  if (id === undefined) return null;
  // A new route id owns a separate read, draft, and pending mutation lifetime.
  return <ItemDetailContent key={id} id={encodeURIComponent(id)} {...props} />;
}

function ItemDetailContent({
  api,
  user,
  id,
}: {
  api: PublicApiClient;
  user: SessionUser;
  id: string;
}) {
  const navigate = useNavigate();
  const { publish } = useNavigationNotice();
  const date = useDate();
  const notify = useNotify();
  const location = useLocation();
  const from = itemListReturn(
    new URLSearchParams(location.search).get('from') ?? location.state?.from
  );
  const paused = useContext(ReadPauseContext);
  const editable = can(user, 'items.update');
  const removable = can(user, 'items.delete');
  const scope = `${user.id}:${user.role}:${editable}:${removable}`;
  const current = useRef({ paused, scope });
  current.current = { paused, scope };
  const mounted = useMountedRef();
  const [reload, setReload] = useState(0);
  const state = useRead<DataResponse<Item>>(api, `/items/${id}`, '', reload);
  const categoryState = useRead<ListResponse<Category>>(
    api,
    '/categories',
    '',
    reload
  );
  const item = state.data?.data;
  const itemWasLoaded = useRef(false);
  if (item) itemWasLoaded.current = true;
  const [notesDirty, setNotesDirty] = useState(false);
  const [attachmentsDirty, setAttachmentsDirty] = useState(false);
  const [draft, setDraft] = useState<ItemDraft | null>(null);
  const [discardDraft, setDiscardDraft] = useState<ItemDraft | null>(null);
  const original = useRef<ItemDraft | null>(null);
  const operation = useRef(0);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const focusAfterError = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteName, setDeleteName] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleted, setDeleted] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusedHeading = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const wasEditing = useRef(false);
  const focusAfterSave = useRef<DataResponse<Item> | null>(null);
  const dirty =
    !!draft && !!original.current && draftChanged(draft, original.current);
  const hasUnsavedChanges =
    (dirty || notesDirty || attachmentsDirty) &&
    editable &&
    !paused &&
    !deleted;

  useLayoutEffect(() => {
    if (!item || state.loading || paused || focusedHeading.current) return;
    heading.current?.focus();
    if (document.activeElement === heading.current)
      focusedHeading.current = true;
  }, [item, state.loading, paused]);

  useEffect(() => {
    operation.current += 1;
    pending.current = false;
    original.current = null;
    focusAfterSave.current = null;
    setBusy(false);
    setDraft(null);
    setDiscardDraft(null);
    setNotesDirty(false);
    setAttachmentsDirty(false);
    setFields({});
    focusAfterError.current = false;
    notify.clear('item.save');
    setDeleting(false);
    setDeleteName('');
    setDeleteError('');
    setDeleted(null);
  }, [api, paused, scope, notify]);
  useLayoutEffect(() => {
    if (!focusAfterError.current || busy || paused || !editable) return;
    focusAfterError.current = false;
    if (
      !focusInvalid(form.current, fields, 'item-') &&
      document.activeElement === document.body
    )
      heading.current?.focus();
  }, [busy, paused, editable, fields]);
  useLayoutEffect(() => {
    if (draft && !wasEditing.current)
      form.current?.querySelector<HTMLElement>('input:not(:disabled)')?.focus();
    else if (!draft && wasEditing.current) editButton.current?.focus();
    wasEditing.current = !!draft;
  }, [draft]);
  useEffect(() => {
    if (deleted === scope && !paused && removable) {
      publish(from, t.deleted, 'deleted');
      void navigate(from, { replace: true });
    }
  }, [deleted, scope, paused, removable, navigate, from, publish]);

  useLayoutEffect(() => {
    if (
      focusAfterSave.current &&
      state.data &&
      state.data !== focusAfterSave.current &&
      !state.loading &&
      categoryState.data &&
      !categoryState.loading &&
      !draft &&
      !paused &&
      editable &&
      editButton.current &&
      !editButton.current.disabled
    ) {
      editButton.current.focus();
      focusAfterSave.current = null;
    }
  }, [
    state.data,
    state.loading,
    categoryState.data,
    categoryState.loading,
    draft,
    paused,
    editable,
  ]);

  const change = <K extends keyof ItemDraft>(key: K, value: ItemDraft[K]) => {
    if (!draft || pending.current || paused || !editable) return;
    setDraft((previous) =>
      previous ? { ...previous, [key]: value } : previous
    );
    setFields((previous) => ({ ...previous, [key]: '' }));
  };
  const cancel = () => {
    if (!draft || pending.current || paused || !editable) return;
    original.current = null;
    setDraft(null);
    setFields({});
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || !item || pending.current || paused || !editable) return;
    const validation = validateItem(draftInput(draft));
    setFields(validation.fields);
    if (!validation.value) {
      focusAfterError.current = true;
      return;
    }
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      operation.current === request &&
      !current.current.paused &&
      current.current.scope === scope;
    pending.current = true;
    setBusy(true);
    try {
      await api.patch<DataResponse<Item>>(`/items/${id}`, validation.value);
      if (active()) {
        focusAfterSave.current = state.data ?? null;
        original.current = null;
        setDraft(null);
        notify.success(t.saved, 'item.save');
        setReload((value) => value + 1);
      }
    } catch (reason) {
      if (!active()) return;
      if (quiet(reason)) {
        setDraft(null);
        return;
      }
      const serverFields =
        reason instanceof ApiError ? reason.fields ?? {} : {};
      setFields(serverFields);
      if (Object.keys(serverFields).some((key) => key in draft))
        notify.clear('item.save');
      else notify.error(errorText(reason), 'item.save');
      focusAfterError.current = true;
    } finally {
      if (active()) {
        pending.current = false;
        setBusy(false);
      }
    }
  };
  const remove = async (event: FormEvent) => {
    event.preventDefault();
    if (!item || pending.current || paused || !removable) return;
    if (deleteName !== item.name) {
      setDeleteError(t.deleteMismatch);
      return;
    }
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      operation.current === request &&
      !current.current.paused &&
      current.current.scope === scope;
    pending.current = true;
    setBusy(true);
    setDeleteError('');
    try {
      await api.delete(`/items/${id}`, { name: deleteName });
      if (active()) {
        setDeleting(false);
        setDeleted(scope);
      }
    } catch (reason) {
      if (active() && !quiet(reason)) setDeleteError(errorText(reason));
    } finally {
      if (active()) {
        pending.current = false;
        setBusy(false);
      }
    }
  };
  const category = categoryState.data?.data.find(
    (value) => value.id === item?.categoryId
  );
  return (
    <>
      <UnsavedChangesPrompt
        when={hasUnsavedChanges}
        message={l.catalog.unsaved}
      />
      <PageHeading
        title={item?.name ?? l.items}
        eyebrow={l.items}
        headingRef={heading}
        actions={
          <>
            <BackToList to={from} />
            {item && !draft && editable && (
              <button
                ref={editButton}
                type="button"
                disabled={paused || busy || !categoryState.data}
                onClick={() => {
                  if (pending.current || paused || !editable) return;
                  original.current = itemDraft(item);
                  setDraft(itemDraft(item));
                  setFields({});
                }}
              >
                {l.catalog.edit}
              </button>
            )}
            {item && !draft && removable && (
              <button
                type="button"
                className="ja-danger"
                disabled={paused || busy}
                onClick={() => {
                  setDeleteName('');
                  setDeleteError('');
                  setDeleting(true);
                }}
              >
                {l.catalog.remove}
              </button>
            )}
          </>
        }
      />
      <ReadState
        state={state}
        retry={
          state.errorStatus === 404
            ? undefined
            : () => setReload((value) => value + 1)
        }
      />
      {item &&
        (draft ? (
          <form ref={form} className="ja-item-form" onSubmit={save} noValidate>
            <p className="ja-muted">
              {l.code}: {item.code}
            </p>
            <ItemFields
              draft={draft}
              categories={categoryState.data?.data ?? []}
              originalCategoryId={item.categoryId}
              fields={fields}
              disabled={busy || paused || !editable}
              onChange={change}
            />
            <div className="ja-form-actions">
              <button
                type="button"
                disabled={busy || paused || !editable}
                onClick={(event) => {
                  if (pending.current || paused || !editable) return;
                  if (dirty) {
                    event.currentTarget.focus();
                    setDiscardDraft(draft);
                  } else cancel();
                }}
              >
                {l.cancel}
              </button>
              <button
                type="submit"
                className="ja-primary"
                disabled={busy || paused || !dirty}
              >
                {l.save}
              </button>
            </div>
          </form>
        ) : (
          <div className="ja-item-form">
            <section className="ja-card">
              <h2>{l.sectionOne}</h2>
              <DetailsList
                fields={[
                  [l.code, item.code],
                  [
                    t.category,
                    category
                      ? `${category.name}${
                          !category.isActive ? ` (${t.categoryInactive})` : ''
                        }`
                      : String(item.categoryId),
                  ],
                  [l.state, <ItemStatusBadge status={item.status} />],
                  [t.startDate, item.startDate],
                  [t.createdAt, date(item.createdAt)],
                  [t.updatedAt, date(item.updatedAt)],
                ]}
              />
            </section>
            <section className="ja-card">
              <h2>{l.sectionTwo}</h2>
              <DetailsList
                fields={[
                  [t.ownerName, item.ownerName],
                  [t.ownerEmail, item.ownerEmail],
                  [t.ownerPhone, item.ownerPhone],
                ]}
              />
            </section>
            <section className="ja-card">
              <h2>{t.sectionThree}</h2>
              <DetailsList
                fields={[
                  [t.amount, `${number.format(item.amount)}${l.moneyUnit}`],
                  [t.usage, number.format(item.usage)],
                  [t.limit, number.format(item.limit)],
                  [l.memo, item.memo],
                ]}
              />
            </section>
            {editable && (
              <ReadState
                state={categoryState}
                retry={() => setReload((value) => value + 1)}
              />
            )}
          </div>
        ))}
      {itemWasLoaded.current && state.errorStatus !== 404 && !deleted && (
        <>
          <ItemNotes
            api={api}
            user={user}
            itemId={Number(id)}
            onDirtyChange={setNotesDirty}
          />
          <ItemAttachments
            api={api}
            user={user}
            itemId={Number(id)}
            onDirtyChange={setAttachmentsDirty}
          />
        </>
      )}
      {discardDraft &&
        discardDraft === draft &&
        dirty &&
        !busy &&
        !paused &&
        editable && (
          <ConfirmDialog
            title={l.catalog.discard}
            confirmLabel={l.catalog.discard}
            danger
            onClose={() => setDiscardDraft(null)}
            onConfirm={() => {
              setDiscardDraft(null);
              cancel();
            }}
          >
            <p>{l.catalog.unsaved}</p>
          </ConfirmDialog>
        )}
      {deleting && item && removable && !paused && (
        <Modal
          title={t.deleteTitle}
          visibleTitle={l.catalog.remove}
          eyebrow={l.items}
          busy={busy}
          onClose={() => {
            if (!pending.current) setDeleting(false);
          }}
        >
          <form onSubmit={remove} noValidate>
            <DeleteTarget
              fields={[
                [l.code, item.code],
                [l.itemName, item.name],
                [t.category, category?.name || '-'],
                [l.state, l.status[item.status]],
              ]}
            />
            <p>{l.catalog.deleteConfirm}</p>
            <p>{t.deleteHint}</p>
            <div className="ja-edit-field">
              <label htmlFor="item-delete-name">{t.deleteName}</label>
              <input
                id="item-delete-name"
                value={deleteName}
                disabled={busy}
                onChange={(event) => {
                  setDeleteName(event.target.value);
                  setDeleteError('');
                }}
                aria-invalid={!!deleteError}
                aria-describedby={deleteError ? 'item-delete-error' : undefined}
              />
              {deleteError && (
                <p id="item-delete-error" className="ja-error" role="alert">
                  {deleteError}
                </p>
              )}
            </div>
            <div className="ja-dialog-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleting(false)}
              >
                {l.cancel}
              </button>
              <button
                type="submit"
                className="ja-danger"
                disabled={busy || deleteName !== item.name}
              >
                {l.catalog.remove}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
