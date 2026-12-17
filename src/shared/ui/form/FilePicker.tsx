import { forwardRef, useEffect, useState } from 'react';
import type { InputHTMLAttributes } from 'react';
import { MOBILE_QUERY, useMediaQuery } from '../../useMediaQuery';

interface Props
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  onFileChange: (file: File) => void;
}

/** Keep the native input responsible for focus, file selection and drops. */
export const FilePicker = forwardRef<HTMLInputElement, Props>(
  function FilePicker({ onFileChange, onClick, disabled, ...props }, ref) {
    const mobile = useMediaQuery(MOBILE_QUERY);
    const [dragging, setDragging] = useState(false);

    useEffect(() => {
      if (mobile) return;
      // Opening a file dropped outside the picker could discard the form.
      function preventStrayFile(event: DragEvent) {
        const { target, dataTransfer } = event;
        if (!dataTransfer?.types.includes('Files')) return;
        if (
          target instanceof HTMLInputElement &&
          target.type === 'file' &&
          target.matches(':enabled')
        )
          return;
        event.preventDefault();
        dataTransfer.dropEffect = 'none';
      }
      window.addEventListener('dragover', preventStrayFile);
      window.addEventListener('drop', preventStrayFile);
      return () => {
        window.removeEventListener('dragover', preventStrayFile);
        window.removeEventListener('drop', preventStrayFile);
      };
    }, [mobile]);

    return (
      <span
        className="ja-file-picker"
        data-dragging={(dragging && !disabled && !mobile) || undefined}
        onDragEnter={(event) => {
          if (
            !disabled &&
            !mobile &&
            event.dataTransfer.types.includes('Files')
          )
            setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={() => setDragging(false)}
      >
        <input
          {...props}
          ref={ref}
          type="file"
          disabled={disabled}
          onClick={(event) => {
            if (disabled) return;
            // A second selection of the same file must still produce a change event.
            event.currentTarget.value = '';
            onClick?.(event);
          }}
          onChange={(event) => {
            if (disabled) return;
            const file = event.currentTarget.files?.[0];
            // Cancelling the OS picker keeps the caller's current selection.
            if (file) onFileChange(file);
          }}
        />
        <span className="ja-file-picker-button" aria-hidden="true">
          파일 선택
          <span className="ja-file-picker-drop">또는 여기에 끌어다 놓기</span>
        </span>
      </span>
    );
  }
);
