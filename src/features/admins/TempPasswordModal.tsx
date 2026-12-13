import { useRef, useState } from 'react';
import { Modal } from '../../shared/ui/Modal';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { adminLabels as t } from './adminLabels';

/** A credential is displayed only while this modal is mounted. */
export function TempPasswordModal({
  password,
  self = false,
  onClose,
}: {
  password: string;
  self?: boolean;
  onClose: () => void;
}) {
  const mounted = useMountedRef();
  const pending = useRef(false);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const copy = async () => {
    if (pending.current) return;
    pending.current = true;
    setCopying(true);
    setError('');
    setCopied(false);
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(password);
      if (mounted.current) setCopied(true);
    } catch {
      if (mounted.current) setError(t.copyFailed);
    } finally {
      pending.current = false;
      if (mounted.current) setCopying(false);
    }
  };
  return (
    <Modal title={t.secretTitle} onClose={onClose}>
      <p>{t.secretHint}</p>
      {self && <p>{t.selfResetHint}</p>}
      <div className="ja-edit-field ja-admin-secret">
        <label htmlFor="admin-temp-password">{t.secret}</label>
        <input
          id="admin-temp-password"
          type="text"
          readOnly
          autoComplete="off"
          value={password}
          onFocus={(event) => event.target.select()}
        />
      </div>
      {copied && <p role="status">{t.copied}</p>}
      {error && (
        <p role="alert" className="ja-error">
          {error}
        </p>
      )}
      <div className="ja-dialog-actions">
        <button type="button" disabled={copying} onClick={() => void copy()}>
          {t.copy}
        </button>
        <button type="button" className="ja-primary" onClick={onClose}>
          {t.acknowledge}
        </button>
      </div>
    </Modal>
  );
}
