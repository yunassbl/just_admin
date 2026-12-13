import {
  FormEvent,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate, useLocation } from 'react-router';
import { ApiError, PublicApiClient } from '../../api/client';
import type {
  Admin,
  AdminCreateInput,
  DataResponse,
  SessionUser,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import { validateAdminCreate } from '../../shared/admins';
import { UnsavedChangesPrompt } from '../../shared/routing/useUnsavedChangesGuard';
import { PageHeading } from '../../shared/ui/PageHeading';
import { BackToList } from '../../shared/ui/BackToList';
import { DetailsList } from '../../shared/ui/DetailsList';
import { errorText, quiet } from '../../shared/ui/feedback';
import { focusInvalid } from '../../shared/ui/form/focusInvalid';
import { Modal } from '../../shared/ui/Modal';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { useNotify } from '../../shared/ui/Toast';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { AdminFields } from './AdminFields';
import { adminListReturn, createChanged, createDraft } from './adminForm';
import { adminLabels as t } from './adminLabels';
import { TempPasswordModal } from './TempPasswordModal';

const createAdmin = 'create-admin';

export function AdminCreatePage({
  api,
  user,
}: {
  api: PublicApiClient;
  user: SessionUser;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const from = adminListReturn(
    new URLSearchParams(location.search).get('from')
  );
  const paused = useContext(ReadPauseContext);
  const allowed = can(user, 'admins.manage');
  const scope = `${user.id}:${user.role}:${allowed}`;
  const current = useRef({ scope, paused });
  current.current = { scope, paused };
  const mounted = useMountedRef();
  const notify = useNotify();
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusErrors = useRef(false);
  const operation = useRef(0);
  const pending = useRef(false);
  const [draft, setDraft] = useState<AdminCreateInput>(createDraft);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<AdminCreateInput | null>(
    null
  );
  const [result, setResult] = useState<{
    admin: Admin;
    password: string;
    scope: string;
  } | null>(null);
  const [created, setCreated] = useState<{ id: number; scope: string } | null>(
    null
  );
  const hasUnsavedChanges =
    createChanged(draft) && allowed && !paused && !result && !created;
  useEffect(() => {
    focusErrors.current = false;
    operation.current += 1;
    pending.current = false;
    setDraft(createDraft());
    setFields({});
    setBusy(false);
    setConfirmation(null);
    setResult(null);
    setCreated(null);
  }, [paused, scope]);
  useEffect(() => {
    if (created?.scope === scope && !paused && allowed)
      void navigate(`/admins/${created.id}?from=${encodeURIComponent(from)}`, {
        replace: true,
      });
  }, [created, scope, paused, allowed, navigate, from]);
  useLayoutEffect(() => {
    if (
      focusErrors.current &&
      !busy &&
      !confirmation &&
      !result &&
      !created &&
      !paused &&
      allowed
    ) {
      focusErrors.current = false;
      if (
        !focusInvalid(form.current, fields, 'admin-') &&
        document.activeElement === document.body
      )
        heading.current?.focus();
    }
  }, [fields, busy, confirmation, result, created, paused, allowed]);
  const change = (key: string, value: string) => {
    if (pending.current || paused || !allowed) return;
    setDraft((prior) => ({ ...prior, [key]: value }));
    setFields((prior) => ({ ...prior, [key]: '' }));
  };
  const prepare = (event: FormEvent) => {
    event.preventDefault();
    if (pending.current || paused || !allowed) return;
    const checked = validateAdminCreate(draft);
    focusErrors.current = !checked.value;
    setFields(checked.fields);
    if (checked.value) setConfirmation(checked.value);
  };
  const create = async () => {
    if (!confirmation || pending.current || paused || !allowed) return;
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      operation.current === request &&
      current.current.scope === scope &&
      !current.current.paused;
    pending.current = true;
    setBusy(true);
    try {
      const response = await api.post<
        DataResponse<{ admin: Admin; tempPassword: string }>
      >('/admins', confirmation);
      if (active()) {
        notify.clear(createAdmin);
        setConfirmation(null);
        setResult({
          admin: response.data.admin,
          password: response.data.tempPassword,
          scope,
        });
      }
    } catch (reason) {
      if (active() && !quiet(reason)) {
        setConfirmation(null);
        const supplied = reason instanceof ApiError ? reason.fields ?? {} : {};
        const newFields =
          reason instanceof ApiError && reason.code === 'EMAIL_TAKEN'
            ? { ...supplied, email: t.emailTaken }
            : supplied;
        focusErrors.current = true;
        setFields(newFields);
        if (!Object.keys(newFields).length)
          notify.error(errorText(reason), createAdmin);
      }
    } finally {
      if (active()) {
        pending.current = false;
        setBusy(false);
      }
    }
  };
  return (
    <>
      <UnsavedChangesPrompt
        when={hasUnsavedChanges}
        message={l.catalog.unsaved}
      />
      <PageHeading
        title={t.createTitle}
        visibleTitle={l.catalog.create}
        eyebrow={l.admins}
        headingRef={heading}
        actions={<BackToList to={from} />}
      />
      <form ref={form} className="ja-admin-form" onSubmit={prepare} noValidate>
        <AdminFields
          value={draft}
          fields={fields}
          disabled={busy || paused || !allowed || !!result || !!created}
          onChange={change}
        />
        <div className="ja-form-actions">
          <Link className="ja-button" to={from}>
            {l.cancel}
          </Link>
          <button
            className="ja-primary"
            type="submit"
            disabled={busy || paused || !allowed || !!result || !!created}
          >
            {l.save}
          </button>
        </div>
      </form>
      {confirmation && allowed && !paused && (
        <Modal
          title={t.createConfirm}
          busy={busy}
          onClose={() => setConfirmation(null)}
        >
          <p>{t.createHint}</p>
          <DetailsList
            fields={[
              [l.email, confirmation.email],
              [l.name, confirmation.name],
              [l.role, l.roles[confirmation.role]],
            ]}
          />
          <div className="ja-dialog-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmation(null)}
            >
              {l.cancel}
            </button>
            <button
              type="button"
              className="ja-primary"
              disabled={busy}
              onClick={() => void create()}
            >
              {t.create}
            </button>
          </div>
        </Modal>
      )}
      {result?.scope === scope && allowed && !paused && (
        <TempPasswordModal
          password={result.password}
          onClose={() => {
            const id = result.admin.id;
            setResult(null);
            setCreated({ id, scope });
          }}
        />
      )}
    </>
  );
}
