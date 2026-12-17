import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { labels as l } from '../../config/labels';
import { useNotify } from './Toast';
import { useIosDialog } from './useIosDialog';

let nextDialogId = 0;

export function Modal({
  title,
  visibleTitle,
  eyebrow,
  description,
  onClose,
  busy = false,
  drawer,
  children,
}: {
  title: string;
  visibleTitle?: string;
  eyebrow?: string;
  description?: ReactNode;
  onClose: () => void;
  busy?: boolean;
  drawer?: { background: RefObject<HTMLElement | null> };
  children: ReactNode;
}) {
  const [titleId] = useState(() => `ja-dialog-${++nextDialogId}`);
  const descriptionId =
    description != null ? `${titleId}-description` : undefined;
  const backdrop = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  const pending = useRef(busy);
  const backgroundRef = drawer?.background;
  const { block } = useNotify();
  close.current = onClose;
  pending.current = busy;
  useLayoutEffect(block, [block]);
  useIosDialog(drawer ? null : backdrop);

  useLayoutEffect(() => {
    const origin = document.activeElement;
    const touch = window.matchMedia?.('(pointer: coarse)').matches;
    const background = backgroundRef?.current;
    const backgroundWasInert = background?.hasAttribute('inert');
    background?.setAttribute('inert', '');
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusable = () =>
      Array.from(
        dialog.current?.querySelectorAll<HTMLElement>(
          'a[href],button,input:not([type="hidden"]),select,textarea,[tabindex]'
        ) ?? []
      ).filter(
        (node) =>
          !node.matches(':disabled') &&
          node.tabIndex >= 0 &&
          !node.closest('[hidden],[inert]')
      );
    const focusFirst = () => {
      const nodes = focusable();
      const firstInput = nodes.find((node) =>
        node.matches('input,select,textarea')
      );
      // Focusing a field on touch would cover the dialog with the keyboard.
      if (firstInput && touch) dialog.current?.focus({ preventScroll: true });
      else (firstInput ?? nodes[0] ?? dialog.current)?.focus();
    };
    focusFirst();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!pending.current) close.current();
      } else if (event.key === 'Tab') {
        const nodes = focusable();
        const current = document.activeElement;
        if (!nodes.length) {
          event.preventDefault();
          dialog.current?.focus();
        } else if (
          event.shiftKey
            ? current === nodes[0] || !dialog.current?.contains(current)
            : current === nodes[nodes.length - 1] ||
              !dialog.current?.contains(current)
        ) {
          event.preventDefault();
          (event.shiftKey ? nodes[nodes.length - 1] : nodes[0]).focus();
        }
      }
    };
    const containFocus = (event: FocusEvent) => {
      if (
        event.target instanceof Node &&
        !dialog.current?.contains(event.target)
      )
        focusFirst();
    };
    document.addEventListener('keydown', keydown, true);
    document.addEventListener('focusin', containFocus);
    return () => {
      document.removeEventListener('keydown', keydown, true);
      document.removeEventListener('focusin', containFocus);
      document.body.style.overflow = previousOverflow;
      if (!backgroundWasInert) background?.removeAttribute('inert');
      if (origin instanceof HTMLElement && origin.isConnected) {
        // iOS can focus the whole table instead of the tapped row button.
        if (touch) origin.focus({ preventScroll: true });
        else origin.focus();
      }
    };
  }, [backgroundRef]);

  const content = (
    <>
      {descriptionId && (
        <div className="ja-dialog-description" id={descriptionId}>
          {description}
        </div>
      )}
      {children}
    </>
  );
  return createPortal(
    <div
      ref={backdrop}
      className={drawer ? 'ja-dialog-backdrop is-drawer' : 'ja-dialog-backdrop'}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <section
        ref={dialog}
        className={drawer ? 'ja-dialog is-drawer' : 'ja-dialog'}
        role="dialog"
        aria-modal="true"
        aria-label={drawer ? title : undefined}
        aria-labelledby={drawer ? undefined : titleId}
        aria-describedby={descriptionId}
        aria-busy={busy || undefined}
        tabIndex={-1}
      >
        {!drawer && (
          <div className="ja-dialog-heading">
            <h2 id={titleId}>
              {eyebrow && (
                <span className="ja-eyebrow ja-eyebrow-menu" aria-hidden="true">
                  {eyebrow}
                </span>
              )}
              {visibleTitle ? (
                <>
                  <span className="ja-sr-only">{title}</span>
                  <span aria-hidden="true">{visibleTitle}</span>
                </>
              ) : (
                title
              )}
            </h2>
            <button
              type="button"
              aria-label={l.close}
              disabled={busy}
              onClick={onClose}
            >
              ×
            </button>
          </div>
        )}
        {drawer ? content : <div className="ja-dialog-body">{content}</div>}
      </section>
    </div>,
    document.body
  );
}
