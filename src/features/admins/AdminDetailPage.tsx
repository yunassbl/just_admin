import {
  FormEvent,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate, useLocation, useParams } from 'react-router';
import { ApiError, PublicApiClient } from '../../api/client';
import type {
  Admin,
  AdminUpdateInput,
  DataResponse,
  SessionUser,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import { validateAdminUpdate } from '../../shared/admins';
import { UnsavedChangesPrompt } from '../../shared/routing/useUnsavedChangesGuard';
import { PageHeading } from '../../shared/ui/PageHeading';
import { BackToList } from '../../shared/ui/BackToList';
import { DetailsList } from '../../shared/ui/DetailsList';
import { errorText, quiet } from '../../shared/ui/feedback';
import { useDate } from '../../shared/ui/format';
import { focusInvalid } from '../../shared/ui/form/focusInvalid';
import { Modal } from '../../shared/ui/Modal';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { useNotify } from '../../shared/ui/Toast';
import { ReadState } from '../../shared/ui/ReadState';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { useRead } from '../../shared/ui/useRead';
import { AdminFields } from './AdminFields';
import { AdminStatusBadge } from './AdminStatusBadge';
import { adminListReturn, editChanged, editDraft } from './adminForm';
import { adminLabels as t } from './adminLabels';
import { TempPasswordModal } from './TempPasswordModal';

const saveAdmin = 'save-admin';

export function AdminDetailPage({
  api,
  user,
  edit = false,
}: {
  api: PublicApiClient;
  user: SessionUser;
  edit?: boolean;
}) {
  const { id } = useParams<'id'>();
  const allowed =
    can(user, 'admins.view') &&
    (user.role === 'super' || String(user.id) === id) &&
    (!edit || can(user, 'admins.manage'));
  if (id === undefined || !allowed)
    return (
      <section className="ja-card">
        <h1>403</h1>
        <p>{l.forbidden}</p>
      </section>
    );
  return (
    <AdminDetailContent
      key={`${id}:${user.id}:${user.role}`}
      api={api}
      user={user}
      id={encodeURIComponent(id)}
      edit={edit}
    />
  );
}
function AdminDetailContent({
  api,
  user,
  id,
  edit,
}: {
  api: PublicApiClient;
  user: SessionUser;
  id: string;
  edit: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const from = adminListReturn(
    new URLSearchParams(location.search).get('from')
  );
  const detailPath = `/admins/${id}?from=${encodeURIComponent(from)}`;
  const editPath = `/admins/${id}/edit?from=${encodeURIComponent(from)}`;
  const paused = useContext(ReadPauseContext);
  const allowed = can(user, 'admins.manage');
  const self = String(user.id) === id;
  const identity = `${user.id}:${user.role}:${allowed}:${id}`;
  const scope = `${identity}:${edit}`;
  const current = useRef({ scope, paused });
  current.current = { scope, paused };
  const mounted = useMountedRef();
  const date = useDate();
  const notify = useNotify();
  const operation = useRef(0);
  const pending = useRef(false);
  const started = useRef(false);
  const [reload, setReload] = useState(0);
  const state = useRead<DataResponse<Admin>>(api, `/admins/${id}`, '', reload);
  const admin = state.data?.data;
  const staleAtPause = useRef<typeof state.data>(undefined);
  if (paused) staleAtPause.current = state.data;
  const [draft, setDraft] = useState<AdminUpdateInput | null>(null);
  const original = useRef<Admin | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [resetError, setResetError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [secret, setSecret] = useState<{
    password: string;
    scope: string;
  } | null>(null);
  const [completed, setCompleted] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const resetButton = useRef<HTMLButtonElement>(null);
  const editLink = useRef<HTMLAnchorElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const initialFocus = useRef(true);
  const focusErrors = useRef(false);
  const focusAfterRead = useRef<{
    target: 'edit' | 'reset';
    previous: typeof state.data;
    identity: string;
  } | null>(null);
  const hasUnsavedChanges =
    !!draft &&
    !!original.current &&
    editChanged(draft, original.current) &&
    edit &&
    allowed &&
    !paused &&
    !completed;
  useEffect(() => {
    focusErrors.current = false;
    if (
      paused ||
      (focusAfterRead.current && focusAfterRead.current.identity !== identity)
    )
      focusAfterRead.current = null;
    operation.current += 1;
    pending.current = false;
    started.current = false;
    original.current = null;
    setDraft(null);
    setFields({});
    setResetError('');
    setBusy(false);
    setResetConfirm(false);
    setSecret(null);
    setCompleted(null);
  }, [paused, scope, edit, identity]);
  useEffect(() => {
    if (
      edit &&
      allowed &&
      !paused &&
      !state.loading &&
      admin &&
      state.data !== staleAtPause.current &&
      !started.current &&
      !completed
    ) {
      started.current = true;
      original.current = admin;
      setDraft(editDraft(admin));
    }
  }, [edit, allowed, paused, state.loading, state.data, admin, completed]);
  const editingDraft = !!draft;
  useLayoutEffect(() => {
    if (editingDraft)
      form.current?.querySelector<HTMLElement>('input:not(:disabled)')?.focus();
  }, [editingDraft]);
  useEffect(() => {
    if (completed === scope && !paused && allowed)
      void navigate(detailPath, { replace: true });
  }, [completed, scope, paused, allowed, navigate, detailPath]);
  useLayoutEffect(() => {
    if (focusErrors.current && !busy && edit && !paused && allowed) {
      focusErrors.current = false;
      if (
        !focusInvalid(form.current, fields, 'admin-') &&
        document.activeElement === document.body
      )
        heading.current?.focus();
    }
    const intent = focusAfterRead.current;
    if (
      intent &&
      intent.identity === identity &&
      !edit &&
      !paused &&
      !busy &&
      !secret &&
      !resetConfirm &&
      !state.loading &&
      state.data &&
      state.data !== intent.previous
    ) {
      const target =
        intent.target === 'reset' ? resetButton.current : editLink.current;
      if (target && !target.matches(':disabled')) {
        target.focus();
        focusAfterRead.current = null;
        initialFocus.current = false;
      }
    }
    if (
      !focusAfterRead.current &&
      initialFocus.current &&
      !edit &&
      !paused &&
      !state.loading &&
      state.data &&
      !secret &&
      !resetConfirm &&
      heading.current
    ) {
      heading.current.focus();
      initialFocus.current = false;
    }
  }, [
    fields,
    busy,
    edit,
    paused,
    allowed,
    identity,
    secret,
    resetConfirm,
    state.loading,
    state.data,
  ]);
  const change = (key: string, value: string) => {
    if (!draft || pending.current || paused || !allowed) return;
    setDraft((prior) => (prior ? { ...prior, [key]: value } : prior));
    setFields((prior) => ({ ...prior, [key]: '' }));
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || !admin || !edit || !allowed || paused || pending.current)
      return;
    const checked = validateAdminUpdate(draft);
    focusErrors.current = !checked.value;
    setFields(checked.fields);
    if (!checked.value) {
      return;
    }
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      operation.current === request &&
      current.current.scope === scope &&
      !current.current.paused;
    pending.current = true;
    setBusy(true);
    try {
      await api.patch<DataResponse<Admin>>(
        `/admins/${id}`,
        self ? { name: checked.value.name } : checked.value
      );
      if (!active()) return;
      if (self) {
        await api.loadMe();
        if (!active()) return;
      }
      focusAfterRead.current = {
        target: 'edit',
        previous: state.data,
        identity,
      };
      original.current = null;
      setDraft(null);
      notify.success(t.saved, saveAdmin);
      setCompleted(scope);
      setReload((value) => value + 1);
    } catch (reason) {
      if (active() && !quiet(reason)) {
        const newFields = reason instanceof ApiError ? reason.fields ?? {} : {};
        focusErrors.current = true;
        setFields(newFields);
        if (!Object.keys(newFields).length)
          notify.error(errorText(reason), saveAdmin);
      }
    } finally {
      if (active()) {
        pending.current = false;
        setBusy(false);
      }
    }
  };
  const resetPassword = async () => {
    if (!admin || !allowed || paused || pending.current) return;
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      operation.current === request &&
      current.current.scope === scope &&
      !current.current.paused;
    pending.current = true;
    setBusy(true);
    setResetError('');
    try {
      const response = await api.post<DataResponse<{ tempPassword: string }>>(
        `/admins/${id}/reset-password`
      );
      if (active()) {
        setResetConfirm(false);
        setSecret({ password: response.data.tempPassword, scope });
      }
    } catch (reason) {
      if (active() && !quiet(reason)) setResetError(errorText(reason));
    } finally {
      if (active()) {
        pending.current = false;
        setBusy(false);
      }
    }
  };
  const closeSecret = () => {
    setSecret(null);
    if (self) {
      void api.signOut();
      void navigate('/login', { replace: true });
    } else {
      focusAfterRead.current = {
        target: 'reset',
        previous: state.data,
        identity,
      };
      setReload((value) => value + 1);
    }
  };
  return (
    <>
      <UnsavedChangesPrompt
        when={hasUnsavedChanges}
        message={l.catalog.unsaved}
      />
      <PageHeading
        title={edit ? t.editTitle : admin?.name ?? t.detailTitle}
        visibleTitle={edit ? l.catalog.edit : undefined}
        eyebrow={l.admins}
        headingRef={heading}
        actions={
          <>
            <BackToList to={from} />
            {admin && !edit && allowed && (
              <>
                <Link ref={editLink} className="ja-button" to={editPath}>
                  {t.edit}
                </Link>
                <button
                  ref={resetButton}
                  type="button"
                  disabled={busy || paused}
                  onClick={() => {
                    setResetError('');
                    setResetConfirm(true);
                  }}
                >
                  {t.reset}
                </button>
              </>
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
      {admin &&
        (edit ? (
          <form ref={form} className="ja-admin-form" onSubmit={save} noValidate>
            <p className="ja-muted">
              {l.email}: {admin.email}
            </p>
            {draft && (
              <AdminFields
                value={draft}
                fields={fields}
                disabled={busy || paused || !allowed || !!completed}
                self={self}
                onChange={change}
              />
            )}
            <div className="ja-form-actions">
              <Link className="ja-button" to={detailPath}>
                {l.cancel}
              </Link>
              <button
                type="submit"
                className="ja-primary"
                disabled={
                  busy ||
                  paused ||
                  !draft ||
                  !original.current ||
                  !editChanged(draft, original.current) ||
                  !!completed
                }
              >
                {l.save}
              </button>
            </div>
          </form>
        ) : (
          <section className="ja-card">
            <DetailsList
              fields={[
                [l.email, admin.email],
                [l.name, admin.name],
                [l.role, l.roles[admin.role]],
                [l.state, <AdminStatusBadge status={admin.status} />],
                [t.createdAt, date(admin.createdAt)],
                [l.lastLogin, date(admin.lastLoginAt)],
                [t.passwordChangedAt, date(admin.passwordChangedAt)],
              ]}
            />
          </section>
        ))}
      {resetConfirm && allowed && !paused && admin && (
        <Modal
          title={t.resetConfirm}
          busy={busy}
          onClose={() => setResetConfirm(false)}
        >
          <p>
            {admin.name} · {admin.email}
          </p>
          <p>{t.resetHint}</p>
          {resetError && (
            <p role="alert" className="ja-error">
              {resetError}
            </p>
          )}
          <div className="ja-dialog-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => setResetConfirm(false)}
            >
              {l.cancel}
            </button>
            <button
              type="button"
              disabled={busy}
              className="ja-primary"
              onClick={() => void resetPassword()}
            >
              {t.resetAction}
            </button>
          </div>
        </Modal>
      )}
      {secret?.scope === scope && allowed && !paused && (
        <TempPasswordModal
          password={secret.password}
          self={self}
          onClose={closeSecret}
        />
      )}
    </>
  );
}
