import { vi } from 'vitest';
import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { FilePicker } from './FilePicker';

test('keeps the native input as the labeled focus target with a Korean visual label', () => {
  const input = createRef<HTMLInputElement>();
  render(
    <>
      <label htmlFor="file">첨부 파일</label>
      <FilePicker
        ref={input}
        id="file"
        accept=".png,.pdf"
        aria-invalid
        aria-describedby="file-error"
        onFileChange={() => undefined}
      />
      <p id="file-error">파일을 확인해 주세요.</p>
    </>
  );
  expect(screen.getByLabelText('첨부 파일')).toBe(input.current);
  expect(input.current?.type).toBe('file');
  expect(input.current?.accept).toBe('.png,.pdf');
  expect(input.current?.getAttribute('aria-describedby')).toBe('file-error');
  expect(screen.getByText('파일 선택').getAttribute('aria-hidden')).toBe(
    'true'
  );
  input.current?.focus();
  expect(document.activeElement).toBe(input.current);
});

test('reopening permits the same file and cancellation does not clear the saved selection', () => {
  const change = vi.fn();
  render(<FilePicker aria-label="첨부 파일" onFileChange={change} />);
  const input = screen.getByLabelText('첨부 파일') as HTMLInputElement;
  const file = new File(['image'], '같은 파일.png', { type: 'image/png' });
  fireEvent.change(input, { target: { files: [file] } });
  Object.defineProperty(input, 'value', {
    configurable: true,
    writable: true,
    value: 'previous-selection',
  });
  fireEvent.click(input);
  expect(input.value).toBe('');
  fireEvent.change(input, { target: { files: [] } });
  expect(change).toHaveBeenCalledTimes(1);
  fireEvent.change(input, { target: { files: [file] } });
  expect(change.mock.calls).toEqual([[file], [file]]);
});

test('disabled prevents picking or forwarding a synthetic change and can be reenabled', () => {
  const change = vi.fn();
  const page = render(
    <FilePicker aria-label="첨부 파일" disabled onFileChange={change} />
  );
  const input = screen.getByLabelText('첨부 파일') as HTMLInputElement;
  const file = new File(['pdf'], 'file.pdf', { type: 'application/pdf' });
  fireEvent.change(input, { target: { files: [file] } });
  expect(input.disabled).toBe(true);
  expect(change).not.toHaveBeenCalled();
  page.rerender(<FilePicker aria-label="첨부 파일" onFileChange={change} />);
  fireEvent.change(input, { target: { files: [file] } });
  expect(change).toHaveBeenCalledWith(file);
});
