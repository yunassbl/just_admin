import { useLayoutEffect, useRef, useState } from 'react';
import { labels as l } from '../../config/labels';
import { Modal } from './Modal';

export function DemoResetButton({
  reset,
  busy,
  disabled,
  className,
  onSuccess,
}: {
  reset: () => Promise<boolean>;
  busy: boolean;
  disabled?: boolean;
  className: string;
  onSuccess: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const result = useRef<boolean | null>(null);

  useLayoutEffect(() => {
    if (open || busy || result.current === null) return;
    const succeeded = result.current;
    result.current = null;
    // The app can keep the background inert until the reset finishes.
    trigger.current?.focus();
    if (succeeded) onSuccess();
  }, [open, busy, onSuccess]);

  const close = () => setOpen(false);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={className}
        disabled={busy || disabled}
        onClick={(event) => {
          event.currentTarget.focus();
          setOpen(true);
        }}
      >
        {l.reset}
      </button>
      {open && (
        <Modal
          title={l.demoReset.title}
          description={<p>{l.demoReset.warning}</p>}
          onClose={close}
          busy={busy}
        >
          <div className="ja-dialog-actions">
            <button type="button" disabled={busy} onClick={close}>
              {l.cancel}
            </button>
            <button
              type="button"
              className="ja-danger"
              disabled={busy}
              onClick={() => {
                void reset().then((succeeded) => {
                  result.current = succeeded;
                  close();
                });
              }}
            >
              {l.demoReset.action}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
