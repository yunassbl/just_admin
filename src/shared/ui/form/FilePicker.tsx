import { forwardRef } from 'react';
import type { InputHTMLAttributes } from 'react';

interface Props
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  onFileChange: (file: File) => void;
}

/** Keep the native picker keyboard/focus behavior while localizing its visual label. */
export const FilePicker = forwardRef<HTMLInputElement, Props>(
  function FilePicker({ onFileChange, onClick, disabled, ...props }, ref) {
    return (
      <span className="ja-file-picker">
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
        </span>
      </span>
    );
  }
);
