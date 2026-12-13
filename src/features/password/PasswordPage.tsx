import { FormEvent, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError } from '../../api/client';
import type { PublicApiClient } from '../../api/client';
import type { SessionUser } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { branding } from '../../config/app';
import { quiet, errorText } from '../../shared/ui/feedback';
import { focusInvalid } from '../../shared/ui/form/focusInvalid';
import { PasswordInput } from '../../shared/ui/form/PasswordInput';
import { useNotify } from '../../shared/ui/Toast';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { isValidPassword } from '../../shared/validation';

const passwordChange = 'password-change';

type PasswordField = 'currentPassword' | 'newPassword' | 'confirmation';

export function PasswordPage({
  api,
  user,
  embedded = false,
}: {
  api: PublicApiClient;
  user: SessionUser;
  embedded?: boolean;
}) {
  const mounted = useMountedRef();
  const notify = useNotify();
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusResult = useRef(false);
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [visibility, setVisibility] = useState<
    Partial<Record<PasswordField, boolean>>
  >({});
  const [fields, setFields] = useState<Partial<Record<PasswordField, string>>>(
    {}
  );
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  useLayoutEffect(() => {
    if (busy || !focusResult.current) return;
    focusResult.current = false;
    if (
      !focusInvalid(form.current, fields, 'password-') &&
      document.activeElement === document.body
    )
      heading.current?.focus();
  }, [busy, fields]);

  const reportFields = (errors: typeof fields) => {
    focusResult.current = true;
    setFields(errors);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const errors = {
      currentPassword:
        !user.mustChangePassword && !currentPassword
          ? l.credentialErrors.currentPasswordRequired
          : undefined,
      newPassword: !newPassword
        ? l.credentialErrors.newPasswordRequired
        : !isValidPassword(newPassword)
        ? l.passwordRule
        : undefined,
      confirmation: !confirmation
        ? l.credentialErrors.confirmationRequired
        : newPassword !== confirmation
        ? l.passwordMismatch
        : undefined,
    };
    if (Object.values(errors).some(Boolean)) {
      reportFields(errors);
      return;
    }
    setBusy(true);
    setFields({});
    try {
      await api.put('/me/password', {
        ...(user.mustChangePassword ? {} : { currentPassword }),
        newPassword,
      });
      await api.loadMe();
      if (mounted.current) {
        setCurrent('');
        setNew('');
        setConfirmation('');
        setVisibility({});
        focusResult.current = true;
        notify.success(l.passwordChanged, passwordChange);
      }
      if (user.mustChangePassword)
        void navigate('/dashboard', { replace: true });
    } catch (reason) {
      if (mounted.current && !quiet(reason)) {
        const current =
          !user.mustChangePassword && reason instanceof ApiError
            ? reason.fields?.currentPassword
            : undefined;
        const next =
          reason instanceof ApiError
            ? reason.fields?.newPassword ??
              (reason.code === 'SAME_PASSWORD' ? errorText(reason) : undefined)
            : undefined;
        if (current || next)
          reportFields({
            currentPassword: current || undefined,
            newPassword: next,
          });
        else {
          focusResult.current = true;
          notify.error(errorText(reason), passwordChange);
        }
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const passwordField = (
    key: PasswordField,
    label: string,
    value: string,
    change: (value: string) => void
  ) => {
    const id = `password-${key}`;
    const error = fields[key];
    return (
      <div
        className={
          key === 'currentPassword' ? 'ja-edit-field is-wide' : 'ja-edit-field'
        }
      >
        <label htmlFor={id}>{label}</label>
        <PasswordInput
          id={id}
          autoComplete={
            key === 'currentPassword' ? 'current-password' : 'new-password'
          }
          placeholder={l.passwordPlaceholder[key]}
          revealed={visibility[key] ?? false}
          onToggle={() =>
            setVisibility((prior) => ({ ...prior, [key]: !prior[key] }))
          }
          required
          minLength={key === 'newPassword' ? 8 : undefined}
          maxLength={key === 'newPassword' ? 20 : undefined}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          value={value}
          onChange={(event) => {
            change(event.target.value);
            if (error) setFields((prior) => ({ ...prior, [key]: undefined }));
          }}
        />
        {error && (
          <small id={`${id}-error`} className="ja-field-error" role="alert">
            {error}
          </small>
        )}
      </div>
    );
  };
  const inputs = (
    <>
      <p className="ja-muted">
        {user.mustChangePassword ? l.passwordRequired : l.passwordRule}
      </p>
      <div className={embedded ? 'ja-form-grid' : undefined}>
        {!user.mustChangePassword &&
          passwordField(
            'currentPassword',
            l.currentPassword,
            currentPassword,
            setCurrent
          )}
        {passwordField('newPassword', l.newPassword, newPassword, setNew)}
        {passwordField(
          'confirmation',
          l.confirmPassword,
          confirmation,
          setConfirmation
        )}
      </div>
    </>
  );
  const content = (
    <form
      ref={form}
      className={embedded ? 'ja-account-password' : 'ja-card'}
      onSubmit={submit}
      noValidate
    >
      {embedded ? (
        <section className="ja-card">
          <h2 ref={heading} tabIndex={-1}>
            {l.passwordTitle}
          </h2>
          {inputs}
        </section>
      ) : (
        <>
          <span className="ja-badge">{branding.name}</span>
          <h1 ref={heading} tabIndex={-1}>
            {l.passwordTitle}
          </h1>
          {inputs}
        </>
      )}
      <div className="ja-form-actions">
        {!embedded && (
          <button
            type="button"
            onClick={() => {
              void api.signOut();
              void navigate('/login', { replace: true });
            }}
          >
            {l.logout}
          </button>
        )}
        <button type="submit" className="ja-primary" disabled={busy}>
          {l.save}
        </button>
      </div>
    </form>
  );
  return embedded ? (
    content
  ) : (
    <section className="ja-password" aria-label={l.passwordTitle}>
      {content}
    </section>
  );
}
