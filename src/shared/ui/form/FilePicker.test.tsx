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

test('only highlights file drags over an enabled picker until leave or drop', () => {
  const change = vi.fn();
  const page = render(
    <FilePicker aria-label="첨부 파일" onFileChange={change} />
  );
  const input = screen.getByLabelText('첨부 파일');
  const picker = input.closest('.ja-file-picker')!;
  const file = { dataTransfer: { types: ['Files'] } };
  fireEvent.dragEnter(input, { dataTransfer: { types: ['text/plain'] } });
  expect(picker.hasAttribute('data-dragging')).toBe(false);
  for (const finish of [fireEvent.dragLeave, fireEvent.drop]) {
    fireEvent.dragEnter(input, file);
    expect(picker.hasAttribute('data-dragging')).toBe(true);
    finish(input, file);
    expect(picker.hasAttribute('data-dragging')).toBe(false);
  }
  page.rerender(
    <FilePicker aria-label="첨부 파일" disabled onFileChange={change} />
  );
  fireEvent.dragEnter(input, file);
  expect(picker.hasAttribute('data-dragging')).toBe(false);
  expect(change).not.toHaveBeenCalled();
});

test.each(['dragOver', 'drop'] as const)(
  '%s blocks misplaced files while mounted but preserves native file and text drops',
  (name) => {
    const page = render(
      <FilePicker aria-label="첨부 파일" onFileChange={vi.fn()} />
    );
    const input = screen.getByLabelText('첨부 파일');
    const send = (target: Element, type = 'Files') => {
      const dataTransfer = { types: [type], dropEffect: 'copy' };
      const allowed = fireEvent[name](target, { dataTransfer });
      return [allowed, dataTransfer.dropEffect];
    };
    expect(send(document.body)).toEqual([false, 'none']);
    expect(send(input)).toEqual([true, 'copy']);
    expect(send(document.body, 'text/plain')).toEqual([true, 'copy']);
    page.rerender(
      <FilePicker aria-label="첨부 파일" disabled onFileChange={vi.fn()} />
    );
    expect(send(input)).toEqual([false, 'none']);
    page.unmount();
    expect(send(document.body)).toEqual([true, 'copy']);
  }
);

test('does not intercept drops on mobile', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  try {
    render(<FilePicker aria-label="첨부 파일" onFileChange={vi.fn()} />);
    const file = { dataTransfer: { types: ['Files'] } };
    expect(fireEvent.dragOver(document.body, file)).toBe(true);
    expect(fireEvent.drop(document.body, file)).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});
