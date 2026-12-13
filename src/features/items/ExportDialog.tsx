import {
  FormEvent,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useLocation } from 'react-router';
import type { PublicApiClient } from '../../api/client';
import type { SessionUser } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import type { ItemFilters } from '../../shared/items';
import { focusInvalid } from '../../shared/ui/form/focusInvalid';
import { number } from '../../shared/ui/format';
import { Modal } from '../../shared/ui/Modal';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { exportLabels as t } from './exportLabels';
import { useExportJob } from './useExportJob';

const reasonLimit = 30;

export function ExportDialog({
  api,
  user,
  filters,
  resultCount,
  disabled = false,
}: {
  api: PublicApiClient;
  user: SessionUser;
  filters: ItemFilters;
  resultCount?: number;
  disabled?: boolean;
}) {
  const paused = useContext(ReadPauseContext);
  const location = useLocation();
  const allowed = can(user, 'items.export');
  const scope = `${location.pathname}${location.search}|${location.key ?? ''}|${
    user.id
  }:${user.role}:${user.status}:${user.mustChangePassword}|${JSON.stringify(
    filters
  )}`;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const job = useExportJob({
    api,
    filters,
    scope,
    enabled: open && allowed && !paused,
    onInvalidated: () => setOpen(false),
  });
  const close = () => {
    job.cancel();
    setOpen(false);
  };
  useEffect(() => {
    setOpen(false);
    setReason('');
    setReasonError('');
  }, [api, scope, paused]);
  const fields = {
    ...job.fields,
    ...(reasonError ? { reason: reasonError } : {}),
  };
  const reasonField = fields.reason;
  useLayoutEffect(() => {
    if (!open || job.working) return;
    if (reasonField)
      focusInvalid(form.current, { reason: reasonField }, 'export-');
    else if (job.error) alert.current?.focus();
  }, [open, job.working, job.error, reasonField]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (job.working || paused || !allowed) return;
    if (job.retry === 'poll' || job.retry === 'download') {
      job.retryJob();
      return;
    }
    if (!reason.trim() || reason.trim().length > reasonLimit) {
      setReasonError(t.reasonHint);
      return;
    }
    setReasonError('');
    job.start(reason);
  };
  if (!allowed) return null;
  const status =
    job.phase === 'creating'
      ? t.creating
      : job.phase === 'polling'
      ? t.preparing
      : job.phase === 'downloading'
      ? t.downloading
      : job.phase === 'complete'
      ? t.complete
      : '';
  return (
    <>
      <button
        type="button"
        disabled={disabled || paused}
        onClick={(event) => {
          event.currentTarget.focus();
          setReason('');
          setReasonError('');
          setOpen(true);
        }}
      >
        {t.action}
      </button>
      {open && !paused && (
        <Modal title={t.title} onClose={close}>
          <div className="ja-export-summary">
            <svg
              width="18"
              height="18"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              aria-hidden="true"
              focusable="false"
            >
              <circle cx="10" cy="10" r="8" />
              <path d="M10 9.5v4.25" />
              <circle
                cx="10"
                cy="6.75"
                r=".75"
                fill="currentColor"
                stroke="none"
              />
            </svg>
            <div>
              <p>
                {t.resultsPrefix}{' '}
                {resultCount == null ? (
                  <>{t.allResults}를</>
                ) : (
                  <>
                    <strong>
                      {number.format(resultCount)}
                      {l.countUnit}
                    </strong>
                    을
                  </>
                )}{' '}
                {t.exportHint}
              </p>
              <p>{t.scopeHint}</p>
            </div>
          </div>
          <form
            ref={form}
            onSubmit={submit}
            noValidate
            aria-busy={job.working || undefined}
          >
            <div className="ja-edit-field">
              <label htmlFor="export-reason">
                {t.reason} <span aria-hidden="true">*</span>
              </label>
              <input
                id="export-reason"
                value={reason}
                maxLength={reasonLimit}
                placeholder={t.reasonPlaceholder}
                required
                disabled={
                  job.working ||
                  job.retry === 'poll' ||
                  job.retry === 'download' ||
                  job.phase === 'complete'
                }
                aria-invalid={!!fields.reason}
                aria-describedby={
                  fields.reason ? 'export-reason-error' : 'export-reason-hint'
                }
                onChange={(event) => {
                  setReason(event.target.value);
                  setReasonError('');
                  job.clearError();
                }}
              />
              <div className="ja-export-reason-meta">
                {fields.reason ? (
                  <small
                    id="export-reason-error"
                    className="ja-field-error"
                    role="alert"
                  >
                    {fields.reason}
                  </small>
                ) : (
                  <small id="export-reason-hint" className="ja-muted">
                    {t.reasonHint}
                  </small>
                )}
                <span aria-hidden="true" className="ja-muted">
                  {reason.length}/{reasonLimit}
                </span>
              </div>
            </div>
            {status && <p role="status">{status}</p>}
            {job.error && (
              <p ref={alert} tabIndex={-1} className="ja-error" role="alert">
                {job.error}
              </p>
            )}
            <div className="ja-dialog-actions">
              <button type="button" onClick={close}>
                {l.close}
              </button>
              {job.phase !== 'complete' && (
                <button
                  className="ja-primary"
                  type="submit"
                  disabled={job.working}
                >
                  {job.retry === 'poll'
                    ? t.retryStatus
                    : job.retry === 'download'
                    ? t.retryDownload
                    : job.retry === 'create'
                    ? t.retry
                    : t.create}
                </button>
              )}
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
