import type { ReactNode } from 'react';
import { labels as l } from '../../config/labels';
import { Modal } from './Modal';

export function ConfirmDialog({
  title,
  visibleTitle,
  eyebrow,
  children,
  confirmLabel,
  onConfirm,
  onClose,
  danger = false,
}: {
  title: string;
  visibleTitle?: string;
  eyebrow?: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  danger?: boolean;
}) {
  return (
    <Modal
      title={title}
      visibleTitle={visibleTitle}
      eyebrow={eyebrow}
      description={children}
      onClose={onClose}
    >
      <div className="ja-dialog-actions">
        <button type="button" onClick={onClose}>
          {l.cancel}
        </button>
        <button
          type="button"
          className={danger ? 'ja-danger' : 'ja-primary'}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
