import { FormEvent, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router';
import { ApiError, PublicApiClient } from '../../api/client';
import type { DemoOptions, ResetControls } from '../../shared/appControls';
import { internalRedirect } from '../../shared/routing/internalRedirect';
import { labels as l } from '../../config/labels';
import { branding } from '../../config/app';
import { quiet, errorText } from '../../shared/ui/feedback';
import { DemoResetButton } from '../../shared/ui/DemoResetButton';
import { PasswordInput } from '../../shared/ui/form/PasswordInput';
import { useMountedRef } from '../../shared/ui/useMountedRef';

type LoginFailure = {
  message: string;
  recovery?: 'storage' | 'role' | 'rejected';
  selectPassword: boolean;
};

type LoginFields = Partial<Record<'email' | 'password', string>>;

export function Login({
  api,
  demo,
  reset,
  resetBusy,
  resetError = '',
  resetCompleted: parentResetCompleted = false,
  dismissResetError,
}: ResetControls & {
  api: PublicApiClient;
  demo?: Pick<DemoOptions, 'accounts' | 'password'>;
  resetError?: string;
  resetCompleted?: boolean;
  dismissResetError?: () => void;
}) {
  const mounted = useMountedRef();
  const [email, setEmail] = useState(demo?.accounts[0]?.email ?? '');
  const [password, setPassword] = useState(demo?.password ?? '');
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<LoginFailure | null>(null);
  const [fields, setFields] = useState<LoginFields>({});
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const invalidInput = useRef<HTMLInputElement | null>(null);
  const [resetCompleted, setResetCompleted] = useState(false);
  const [resetPending, setResetPending] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  useLayoutEffect(() => {
    invalidInput.current?.focus();
    invalidInput.current = null;
  }, [fields]);

  useLayoutEffect(() => {
    const input = passwordInput.current;
    if (!failure || busy || !input || input.disabled) return;
    if (document.activeElement === document.body) input.focus();
    if (failure.selectPassword && document.activeElement === input)
      input.select();
  }, [busy, failure]);

  const login = async (
    selectedEmail: string,
    selectedPassword: string,
    source: 'form' | 'role'
  ) => {
    if (busy || resetBusy) return;
    setBusy(true);
    dismissResetError?.();
    setFailure(null);
    setFields({});
    try {
      const user = await api.signIn(selectedEmail.trim(), selectedPassword);
      void navigate(
        user.mustChangePassword
          ? '/change-password'
          : internalRedirect(
              new URLSearchParams(location.search).get('redirect')
            ),
        { replace: true }
      );
    } catch (reason) {
      if (mounted.current && !quiet(reason)) {
        const code = reason instanceof ApiError ? reason.code : undefined;
        const full = code === 'DEMO_STORAGE_FULL';
        const invalidCredentials = code === 'INVALID_CREDENTIALS';
        const rejected =
          reason instanceof ApiError &&
          reason.status >= 400 &&
          reason.status < 500;
        const rolePasswordMismatch = source === 'role' && invalidCredentials;
        if (rolePasswordMismatch) {
          setEmail(selectedEmail);
          setPassword('');
          setRevealed(false);
        }
        setFailure({
          message:
            full && (resetCompleted || parentResetCompleted)
              ? l.storageFullAfterReset
              : errorText(reason),
          recovery: full
            ? 'storage'
            : rolePasswordMismatch
            ? 'role'
            : rejected
            ? 'rejected'
            : undefined,
          selectPassword: source === 'form' && invalidCredentials,
        });
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || resetBusy) return;
    const errors = {
      email: !email.trim()
        ? l.credentialErrors.emailRequired
        : emailInput.current?.validity.typeMismatch
        ? l.credentialErrors.emailFormat
        : undefined,
      password: password ? undefined : l.credentialErrors.passwordRequired,
    };
    if (errors.email || errors.password) {
      invalidInput.current = errors.email
        ? emailInput.current
        : passwordInput.current;
      dismissResetError?.();
      setFailure(null);
      setFields(errors);
      return;
    }
    void login(email, password, 'form');
  };
  return (
    <main className="ja-login">
      <section className="ja-login-story">
        <Link className="ja-brand" to="/">
          {branding.name}
          <span>{branding.mark}</span>
        </Link>
        <p className="ja-eyebrow">SIMPLE TO START</p>
        <h1>{l.loginTitle}</h1>
        <p>{demo ? l.loginDescription : l.apiLoginDescription}</p>
        <div className="ja-story-grid" aria-hidden="true">
          <div />
          <div />
          <div />
          <div />
        </div>
      </section>
      <section className="ja-login-panel">
        <div className="ja-login-card">
          {demo && <span className="ja-badge ja-badge-latin">DEMO</span>}
          <h2>{l.login}</h2>
          <p className="ja-muted">{demo ? l.demoHint : l.apiLoginHint}</p>
          {demo && (
            <div className="ja-role-buttons">
              {demo.accounts.map((account) => (
                <button
                  key={account.id}
                  disabled={busy || resetBusy}
                  onClick={() =>
                    void login(account.email, demo.password, 'role')
                  }
                >
                  {l.roles[account.role]}
                </button>
              ))}
            </div>
          )}
          <form onSubmit={submit} noValidate>
            <div className="ja-login-field ja-edit-field">
              <label htmlFor="login-email">{l.email}</label>
              <input
                ref={emailInput}
                id="login-email"
                type="email"
                required
                autoComplete="username"
                aria-invalid={Boolean(fields.email)}
                aria-describedby={
                  fields.email ? 'login-email-error' : undefined
                }
                value={email}
                disabled={busy || resetBusy}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (fields.email)
                    setFields((prior) => ({ ...prior, email: undefined }));
                }}
              />
              {fields.email && (
                <small
                  id="login-email-error"
                  className="ja-field-error"
                  role="alert"
                >
                  {fields.email}
                </small>
              )}
            </div>
            <div className="ja-login-field ja-edit-field">
              <label htmlFor="login-password">{l.password}</label>
              <PasswordInput
                ref={passwordInput}
                id="login-password"
                required
                autoComplete="current-password"
                placeholder={l.passwordPlaceholder.login}
                revealed={revealed}
                onToggle={() => setRevealed((value) => !value)}
                aria-invalid={Boolean(fields.password)}
                aria-describedby={
                  fields.password ? 'login-password-error' : undefined
                }
                value={password}
                disabled={busy || resetBusy}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (fields.password)
                    setFields((prior) => ({ ...prior, password: undefined }));
                }}
              />
              {fields.password && (
                <small
                  id="login-password-error"
                  className="ja-field-error"
                  role="alert"
                >
                  {fields.password}
                </small>
              )}
            </div>
            {(resetError || failure) && (
              <p className="ja-error" role="alert">
                {resetError || failure?.message}
                {!resetError && failure?.recovery === 'role' && (
                  <>
                    <br />
                    {l.demoRolePasswordHint}
                  </>
                )}
              </p>
            )}
            {demo &&
              reset &&
              (failure?.recovery || resetError || resetPending) && (
                <DemoResetButton
                  reset={async () => {
                    // Keep the dialog mounted when the app clears its reset error during a retry.
                    setResetPending(true);
                    const succeeded = await reset();
                    if (!succeeded) setResetPending(false);
                    return succeeded;
                  }}
                  busy={resetBusy}
                  disabled={busy}
                  className="ja-reset-link"
                  onSuccess={() => {
                    setResetPending(false);
                    setResetCompleted(true);
                    setFailure(null);
                    setFields({});
                    setRevealed(false);
                    emailInput.current?.focus();
                  }}
                />
              )}
            {demo && failure?.recovery === 'storage' && (
              <p className="ja-muted">{l.storageRecoveryHint}</p>
            )}
            <button
              className="ja-primary"
              type="submit"
              disabled={busy || resetBusy}
            >
              {busy ? l.signingIn : l.login}
            </button>
          </form>
          {demo && (
            <small className="ja-muted">
              {demo.accounts[0]?.email} · {demo.password}
            </small>
          )}
        </div>
      </section>
    </main>
  );
}
