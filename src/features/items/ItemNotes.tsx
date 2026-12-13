import {
  FormEvent,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ApiError, PublicApiClient } from '../../api/client';
import type {
  DataResponse,
  ItemNote,
  ListResponse,
  SessionUser,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import { NOTE_MAX_LENGTH, validateNote } from '../../shared/notes';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import { DeleteTarget } from '../../shared/ui/DeleteTarget';
import { errorText, quiet } from '../../shared/ui/feedback';
import { useDate } from '../../shared/ui/format';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ReadState } from '../../shared/ui/ReadState';
import { focusPageHeading, useNotify } from '../../shared/ui/Toast';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { useRead } from '../../shared/ui/useRead';
import { notesLabels as t } from './notesLabels';

interface Props {
  api: PublicApiClient;
  user: SessionUser;
  itemId: number | string;
  /** The host aggregates item and note drafts into a single route Prompt. */
  onDirtyChange: (dirty: boolean) => void;
}
interface Editor {
  note: ItemNote;
  content: string;
}
type FocusTarget =
  | { kind: 'new' | 'editor' | 'heading' | 'deleteError' }
  | { kind: 'row'; id: number };
type Confirmation =
  | { kind: 'edit' | 'delete'; id: number }
  | { kind: 'cancel' };

export function ItemNotes(props: Props) {
  const { itemId, user } = props;
  return (
    <NotesContent
      key={`${itemId}:${user.id}:${user.role}:${user.status}:${user.mustChangePassword}`}
      {...props}
    />
  );
}

function NotesContent({ api, user, itemId, onDirtyChange }: Props) {
  const paused = useContext(ReadPauseContext);
  const readable = can(user, 'items.view');
  const writable = can(user, 'items.update');
  const mounted = useMountedRef();
  const date = useDate();
  const notify = useNotify();
  const scope = `${itemId}:${user.id}:${user.role}:${readable}:${writable}`;
  const current = useRef({ scope, paused, api });
  current.current = { scope, paused, api };
  const path = `/items/${itemId}/notes`;
  const [reload, setReload] = useState(0);
  const state = useRead<ListResponse<ItemNote>>(
    api,
    path,
    '',
    reload,
    readable
  );
  const [previousRows, setPreviousRows] = useState<ItemNote[]>([]);
  const rows = state.data?.data ?? (state.loading ? previousRows : []);
  const [content, setContent] = useState('');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const operation = useRef(0);
  const pending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const newInput = useRef<HTMLTextAreaElement>(null);
  const editInput = useRef<HTMLTextAreaElement>(null);
  const editButtons = useRef(new Map<number, HTMLButtonElement>());
  const focus = useRef<{
    target: FocusTarget;
    after?: typeof state.data;
  } | null>(null);
  const reportDirty = useRef(onDirtyChange);
  reportDirty.current = onDirtyChange;
  const dirty =
    writable &&
    !paused &&
    (editor ? editor.content !== editor.note.content : content !== '');
  // The parent is the only route/native guard owner: history supports one Prompt.
  useLayoutEffect(() => {
    reportDirty.current(dirty);
  }, [dirty]);
  useLayoutEffect(
    () => () => {
      reportDirty.current(false);
    },
    []
  );

  useEffect(() => {
    if (state.data) setPreviousRows(state.data.data);
  }, [state.data]);
  useEffect(() => {
    operation.current += 1;
    pending.current = false;
    focus.current = null;
    setBusy(false);
    setContent('');
    setEditor(null);
    setConfirmation(null);
    setFields({});
    notify.clear('note.save');
    notify.clear('note.delete');
    setPreviousRows([]);
  }, [api, paused, scope, notify]);
  useLayoutEffect(() => {
    const request = focus.current;
    if (!request || busy || paused || state.loading) return;
    if ('after' in request && (!state.data || state.data === request.after))
      return;
    const target = request.target;
    if (target.kind === 'deleteError') {
      focus.current = null;
      if (document.activeElement === document.body)
        focusPageHeading() || heading.current?.focus();
      return;
    }
    const node =
      target.kind === 'new'
        ? newInput.current
        : target.kind === 'editor'
        ? editInput.current
        : target.kind === 'row'
        ? editButtons.current.get(target.id) ?? heading.current
        : heading.current;
    if (!node || node.matches(':disabled')) return;
    node.focus();
    if (document.activeElement === node) focus.current = null;
  }, [state.data, state.loading, busy, paused, editor, content, fields]);

  const disabled = busy || paused || !writable || state.loading;
  const clearFeedback = () => {
    setFields({});
  };
  const startEdit = (note: ItemNote) => {
    if (disabled || pending.current || note.authorId !== user.id) return;
    focus.current = { target: { kind: 'editor' } };
    setContent('');
    setEditor({ note, content: note.content });
    clearFeedback();
  };
  const cancel = () => {
    if (!editor || disabled || pending.current) return;
    focus.current = { target: { kind: 'row', id: editor.note.id } };
    setEditor(null);
    clearFeedback();
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (disabled || pending.current) return;
    const raw = editor ? editor.content : content;
    const checked = validateNote({ content: raw });
    setFields(checked.fields);
    if (!checked.value) {
      focus.current = { target: { kind: editor ? 'editor' : 'new' } };
      (editor ? editInput.current : newInput.current)?.focus();
      return;
    }
    if (editor && editor.note.authorId !== user.id) return;
    const editing = editor;
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      operation.current === request &&
      current.current.scope === scope &&
      !current.current.paused &&
      current.current.api === api;
    pending.current = true;
    setBusy(true);
    try {
      if (editing)
        await api.patch<DataResponse<ItemNote>>(
          `${path}/${editing.note.id}`,
          checked.value
        );
      else await api.post<DataResponse<ItemNote>>(path, checked.value);
      if (!active()) return;
      focus.current = {
        target: editing
          ? { kind: 'row', id: editing.note.id }
          : { kind: 'new' },
        after: state.data,
      };
      if (editing) setEditor(null);
      else setContent('');
      setFields({});
      notify.success(editing ? t.saved : t.created, 'note.save');
      setReload((value) => value + 1);
    } catch (reason) {
      if (!active() || quiet(reason)) return;
      const supplied = reason instanceof ApiError ? reason.fields ?? {} : {};
      setFields(supplied);
      if (supplied.content) notify.clear('note.save');
      else notify.error(errorText(reason), 'note.save');
      focus.current = { target: { kind: editing ? 'editor' : 'new' } };
    } finally {
      if (active()) {
        pending.current = false;
        setBusy(false);
      }
    }
  };
  const remove = async (note: ItemNote) => {
    if (disabled || pending.current || note.authorId !== user.id) return;
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      operation.current === request &&
      current.current.scope === scope &&
      !current.current.paused &&
      current.current.api === api;
    pending.current = true;
    setBusy(true);
    clearFeedback();
    try {
      await api.delete(`${path}/${note.id}`);
      if (!active()) return;
      focus.current = { target: { kind: 'heading' }, after: state.data };
      notify.deleted(t.removed, 'note.delete');
      setReload((value) => value + 1);
    } catch (reason) {
      if (active() && !quiet(reason)) {
        focus.current = { target: { kind: 'deleteError' } };
        notify.error(errorText(reason), 'note.delete');
      }
    } finally {
      if (active()) {
        pending.current = false;
        setBusy(false);
      }
    }
  };
  const confirm = () => {
    setConfirmation(null);
    if (!confirmation) return;
    if (confirmation.kind === 'cancel') {
      cancel();
      return;
    }
    const note = rows.find(({ id }) => id === confirmation.id);
    if (!note) return;
    if (confirmation.kind === 'edit') startEdit(note);
    else void remove(note);
  };
  const input = (editing: boolean) => {
    const id =
      editing && editor ? `item-note-edit-${editor.note.id}` : 'item-note-new';
    return (
      <div className="ja-edit-field">
        <label htmlFor={id}>{editing ? t.editContent : t.newContent}</label>
        <textarea
          id={id}
          placeholder={l.formPlaceholder.memo}
          ref={editing ? editInput : newInput}
          value={editing ? editor?.content ?? '' : content}
          rows={4}
          maxLength={NOTE_MAX_LENGTH}
          disabled={disabled}
          aria-invalid={!!fields.content}
          aria-describedby={fields.content ? `${id}-error` : `${id}-hint`}
          onChange={(event) => {
            if (pending.current || paused || !writable) return;
            const value = event.target.value;
            if (editing)
              setEditor((prior) =>
                prior ? { ...prior, content: value } : prior
              );
            else setContent(value);
            setFields({});
          }}
        />
        <small id={`${id}-hint`} className="ja-muted">
          {t.limit(NOTE_MAX_LENGTH)}
        </small>
        {fields.content && (
          <small id={`${id}-error`} className="ja-field-error" role="alert">
            {fields.content}
          </small>
        )}
      </div>
    );
  };
  const visibleRows =
    editor && !rows.some((note) => note.id === editor.note.id)
      ? [...rows, editor.note]
      : rows;
  const noteToDelete =
    confirmation?.kind === 'delete'
      ? rows.find(({ id }) => id === confirmation.id)
      : undefined;
  return (
    <section className="ja-card ja-item-notes">
      <div className="ja-card-heading">
        <h2 ref={heading} tabIndex={-1}>
          {t.title} · {t.subtitle}
        </h2>
        <button
          type="button"
          disabled={busy || paused}
          onClick={() => setReload((value) => value + 1)}
        >
          {t.refresh}
        </button>
      </div>
      <ReadState state={state} retry={() => setReload((value) => value + 1)} />
      {!readable && (
        <p className="ja-error" role="alert">
          {l.forbidden}
        </p>
      )}
      {writable && !editor && (
        <form className="ja-note-form" onSubmit={submit} noValidate>
          {input(false)}
          <div className="ja-note-actions">
            <button type="submit" className="ja-primary" disabled={disabled}>
              {t.create}
            </button>
          </div>
        </form>
      )}
      <ol className="ja-note-list">
        {visibleRows.map((note) => (
          <li key={note.id}>
            <article className="ja-note" data-note-id={note.id}>
              <div className="ja-note-meta">
                <strong>
                  {t.author}: {note.authorName}
                </strong>
                <span>
                  {t.createdAt}:{' '}
                  <time dateTime={note.createdAt}>{date(note.createdAt)}</time>
                </span>
                {note.updatedAt !== note.createdAt && (
                  <span>
                    {t.updatedAt}:{' '}
                    <time dateTime={note.updatedAt}>
                      {date(note.updatedAt)}
                    </time>
                  </span>
                )}
              </div>
              {editor?.note.id === note.id ? (
                <form className="ja-note-form" onSubmit={submit} noValidate>
                  {!state.loading &&
                    !state.error &&
                    !rows.some((row) => row.id === note.id) && (
                      <p className="ja-error" role="alert">
                        {t.staleEdit}
                      </p>
                    )}
                  {input(true)}
                  <div className="ja-note-actions">
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={(event) => {
                        if (!dirty) cancel();
                        else {
                          event.currentTarget.focus();
                          setConfirmation({ kind: 'cancel' });
                        }
                      }}
                    >
                      {t.cancel}
                    </button>
                    <button
                      type="submit"
                      className="ja-primary"
                      disabled={
                        disabled || editor.content === editor.note.content
                      }
                    >
                      {t.save}
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <p className="ja-note-content">{note.content}</p>
                  {writable && note.authorId === user.id && (
                    <div className="ja-note-actions">
                      <button
                        type="button"
                        ref={(node) => {
                          if (node) editButtons.current.set(note.id, node);
                          else editButtons.current.delete(note.id);
                        }}
                        aria-label={t.editLabel(note, date)}
                        disabled={disabled}
                        onClick={(event) => {
                          if (!dirty) startEdit(note);
                          else {
                            event.currentTarget.focus();
                            setConfirmation({ kind: 'edit', id: note.id });
                          }
                        }}
                      >
                        {t.edit}
                      </button>
                      <button
                        type="button"
                        className="ja-danger"
                        aria-label={t.deleteLabel(note, date)}
                        disabled={disabled}
                        onClick={(event) => {
                          event.currentTarget.focus();
                          setConfirmation({ kind: 'delete', id: note.id });
                        }}
                      >
                        {t.remove}
                      </button>
                    </div>
                  )}
                </>
              )}
            </article>
          </li>
        ))}
      </ol>
      {!state.loading && !state.error && !visibleRows.length && (
        <p className="ja-muted">{t.empty}</p>
      )}
      {confirmation && !paused && writable && (
        <ConfirmDialog
          title={confirmation.kind === 'delete' ? t.remove : l.catalog.discard}
          visibleTitle={
            confirmation.kind === 'delete' ? l.catalog.remove : undefined
          }
          eyebrow={confirmation.kind === 'delete' ? l.items : undefined}
          confirmLabel={
            confirmation.kind === 'delete'
              ? l.catalog.remove
              : l.catalog.discard
          }
          danger
          onConfirm={confirm}
          onClose={() => setConfirmation(null)}
        >
          {noteToDelete && (
            <DeleteTarget
              fields={[
                [t.author, noteToDelete.authorName],
                [t.createdAt, date(noteToDelete.createdAt)],
              ]}
            />
          )}
          <p>
            {confirmation.kind === 'delete'
              ? t.deleteConfirm
              : l.catalog.unsaved}
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}
