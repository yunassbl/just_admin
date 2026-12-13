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
  ItemAttachment,
  ListResponse,
  SessionUser,
  Upload,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import { UPLOAD_ACCEPT, validateUpload } from '../../shared/uploads';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import { DeleteTarget } from '../../shared/ui/DeleteTarget';
import { errorText, quiet } from '../../shared/ui/feedback';
import { useDate, formatFileSize } from '../../shared/ui/format';
import { FilePicker } from '../../shared/ui/form/FilePicker';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ReadState } from '../../shared/ui/ReadState';
import { focusPageHeading, useNotify } from '../../shared/ui/Toast';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { useRead } from '../../shared/ui/useRead';
import { attachmentLabels as t } from './attachmentLabels';

interface Props {
  api: PublicApiClient;
  user: SessionUser;
  itemId: number | string;
  /** The host combines all detail drafts into one route/native guard. */
  onDirtyChange: (dirty: boolean) => void;
}

function checkFile(file: File) {
  return validateUpload({
    purpose: 'item-attachment',
    file: {
      name: file.name,
      size: file.size,
      mimeType: file.type,
      arrayBuffer: () => file.arrayBuffer(),
    },
  });
}

export function ItemAttachments(props: Props) {
  const { itemId, user } = props;
  return (
    <AttachmentsContent
      key={`${itemId}:${user.id}:${user.role}:${user.status}:${user.mustChangePassword}`}
      {...props}
    />
  );
}

function AttachmentsContent({ api, user, itemId, onDirtyChange }: Props) {
  const paused = useContext(ReadPauseContext);
  const readable = can(user, 'items.view');
  const writable = can(user, 'items.update');
  const mounted = useMountedRef();
  const date = useDate();
  const notify = useNotify();
  const scope = `${itemId}:${user.id}:${user.role}:${readable}:${writable}`;
  const current = useRef({ api, scope, paused });
  current.current = { api, scope, paused };
  const path = `/items/${itemId}/attachments`;
  const [reload, setReload] = useState(0);
  const state = useRead<ListResponse<ItemAttachment>>(
    api,
    path,
    '',
    reload,
    readable
  );
  const [previousRows, setPreviousRows] = useState<ItemAttachment[]>([]);
  const rows = state.data?.data ?? (state.loading ? previousRows : []);
  const [file, setFile] = useState<File | null>(null);
  const [stagedUpload, setStagedUpload] = useState<Upload | null>(null);
  const [deleting, setDeleting] = useState<ItemAttachment | null>(null);
  const [preview, setPreview] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [busy, setBusy] = useState(false);
  const operation = useRef(0);
  const pending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const focus = useRef<{
    kind: 'file' | 'heading' | 'deleteError';
    after?: typeof state.data;
  } | null>(null);
  const reportDirty = useRef(onDirtyChange);
  reportDirty.current = onDirtyChange;
  const dirty = writable && !paused && file !== null;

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
    setFile(null);
    setStagedUpload(null);
    setDeleting(null);
    setFieldError('');
    notify.clear('attachment.save');
    notify.clear('attachment.delete');
    setPreviousRows([]);
    if (input.current) input.current.value = '';
  }, [api, paused, scope, notify]);
  useEffect(() => {
    setPreview('');
    if (!file || !checkFile(file).value || !file.type.startsWith('image/'))
      return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useLayoutEffect(() => {
    const target = focus.current;
    if (!target || busy || paused || state.loading) return;
    if ('after' in target && (!state.data || state.data === target.after))
      return;
    if (target.kind === 'deleteError') {
      focus.current = null;
      if (document.activeElement === document.body)
        focusPageHeading() || heading.current?.focus();
      return;
    }
    const node = target.kind === 'file' ? input.current : heading.current;
    if (!node || node.matches(':disabled')) return;
    node.focus();
    if (document.activeElement === node) focus.current = null;
  }, [state.data, state.loading, busy, paused, file, fieldError]);

  const disabled = busy || paused || !writable || state.loading;
  const clearFeedback = () => {
    setFieldError('');
  };
  const clearFile = () => {
    if (pending.current || paused || !writable) return;
    setFile(null);
    setStagedUpload(null);
    clearFeedback();
    if (input.current) {
      input.current.value = '';
      input.current.focus();
    }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (disabled || pending.current) return;
    clearFeedback();
    if (!file) {
      setFieldError(t.required);
      input.current?.focus();
      return;
    }
    const checked = checkFile(file);
    if (!checked.value) {
      setFieldError(
        checked.fields.file || checked.fields.purpose || t.required
      );
      input.current?.focus();
      return;
    }
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      operation.current === request &&
      current.current.api === api &&
      current.current.scope === scope &&
      !current.current.paused;
    let attaching = false;
    pending.current = true;
    setBusy(true);
    try {
      let upload = stagedUpload;
      if (!upload) {
        const body = new FormData();
        body.append('file', file);
        body.append('purpose', 'item-attachment');
        const response = await api.post<DataResponse<Upload>>('/uploads', body);
        if (!active()) return;
        upload = response.data;
        setStagedUpload(upload);
      }
      if (!active()) return;
      attaching = true;
      await api.post<DataResponse<ItemAttachment>>(path, {
        uploadId: upload.id,
      });
      if (!active()) return;
      focus.current = { kind: 'file', after: state.data };
      setFile(null);
      setStagedUpload(null);
      if (input.current) input.current.value = '';
      notify.success(t.created, 'attachment.save');
      setReload((value) => value + 1);
    } catch (reason) {
      if (!active() || quiet(reason)) return;
      if (
        attaching &&
        reason instanceof ApiError &&
        (reason.status === 404 || reason.code === 'CONFLICT')
      )
        setStagedUpload(null);
      const supplied = reason instanceof ApiError ? reason.fields ?? {} : {};
      setFieldError(supplied.file || supplied.purpose || '');
      if (supplied.file || supplied.purpose) notify.clear('attachment.save');
      else notify.error(errorText(reason), 'attachment.save');
      focus.current = { kind: 'file' };
    } finally {
      if (active()) {
        pending.current = false;
        setBusy(false);
      }
    }
  };
  const remove = async (attachment: ItemAttachment) => {
    if (disabled || pending.current) return;
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      operation.current === request &&
      current.current.api === api &&
      current.current.scope === scope &&
      !current.current.paused;
    pending.current = true;
    setBusy(true);
    clearFeedback();
    try {
      await api.delete(`${path}/${attachment.id}`);
      if (!active()) return;
      focus.current = { kind: 'heading', after: state.data };
      notify.deleted(t.removed, 'attachment.delete');
      setReload((value) => value + 1);
    } catch (reason) {
      if (active() && !quiet(reason)) {
        focus.current = { kind: 'deleteError' };
        notify.error(errorText(reason), 'attachment.delete');
      }
    } finally {
      if (active()) {
        pending.current = false;
        setBusy(false);
      }
    }
  };

  return (
    <section className="ja-card ja-item-attachments">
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
      {writable && (
        <form className="ja-attachment-form" onSubmit={submit} noValidate>
          <div className="ja-edit-field">
            <label htmlFor="item-attachment-file">{t.file}</label>
            <FilePicker
              ref={input}
              id="item-attachment-file"
              accept={UPLOAD_ACCEPT['item-attachment']}
              disabled={disabled}
              aria-invalid={!!fieldError}
              aria-describedby={[
                fieldError ? 'item-attachment-error' : 'item-attachment-hint',
                file ? 'item-attachment-selection' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onFileChange={(next) => {
                if (pending.current || paused || !writable) return;
                setFile(next);
                setStagedUpload(null);
                clearFeedback();
                if (next) {
                  const result = checkFile(next);
                  setFieldError(
                    result.fields.file || result.fields.purpose || ''
                  );
                }
              }}
            />
            <small id="item-attachment-hint" className="ja-muted">
              {t.hint}
            </small>
            {fieldError && (
              <small
                id="item-attachment-error"
                className="ja-field-error"
                role="alert"
              >
                {fieldError}
              </small>
            )}
          </div>
          {file && (
            <p id="item-attachment-selection" className="ja-attachment-meta">
              {file.name} · {formatFileSize(file.size, true)} ·{' '}
              {file.type || '-'}
            </p>
          )}
          {preview && file && (
            <img
              className="ja-attachment-preview"
              src={preview}
              alt={t.preview(file.name)}
            />
          )}
          <div className="ja-attachment-actions">
            {file && (
              <button type="button" disabled={disabled} onClick={clearFile}>
                {t.cancel}
              </button>
            )}
            <button type="submit" className="ja-primary" disabled={disabled}>
              {t.create}
            </button>
          </div>
        </form>
      )}
      <ul className="ja-attachment-list">
        {rows.map((attachment) => (
          <li key={attachment.id}>
            <article
              className="ja-attachment"
              data-attachment-id={attachment.id}
            >
              <div className="ja-attachment-meta">
                {readable && (
                  <a
                    href={attachment.url}
                    download={attachment.name}
                    aria-label={t.download(attachment.name)}
                  >
                    {attachment.name}
                  </a>
                )}
                <span>{formatFileSize(attachment.size)}</span>
                <span>{attachment.mimeType}</span>
                <span>
                  {t.createdAt}:{' '}
                  <time dateTime={attachment.createdAt}>
                    {date(attachment.createdAt)}
                  </time>
                </span>
              </div>
              {writable && (
                <div className="ja-attachment-actions">
                  <button
                    type="button"
                    className="ja-danger"
                    disabled={disabled}
                    aria-label={t.deleteLabel(attachment.name)}
                    onClick={(event) => {
                      event.currentTarget.focus();
                      setDeleting(attachment);
                    }}
                  >
                    {t.remove}
                  </button>
                </div>
              )}
            </article>
          </li>
        ))}
      </ul>
      {readable && !state.loading && !state.error && !rows.length && (
        <p className="ja-muted">{t.empty}</p>
      )}
      {deleting && !paused && writable && (
        <ConfirmDialog
          title={t.remove}
          visibleTitle={l.catalog.remove}
          eyebrow={l.items}
          confirmLabel={l.catalog.remove}
          danger
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            const attachment = rows.find(({ id }) => id === deleting.id);
            setDeleting(null);
            if (attachment) void remove(attachment);
          }}
        >
          <DeleteTarget
            fields={[
              [t.file, deleting.name],
              [t.size, formatFileSize(deleting.size)],
            ]}
          />
          <p>{t.deleteConfirm}</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
