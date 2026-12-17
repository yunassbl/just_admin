import { vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { Modal } from './Modal';

function Harness({ busy = false }: { busy?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>편집 열기</button>
      <button>모달 밖</button>
      {open && (
        <Modal title="항목 편집" busy={busy} onClose={() => setOpen(false)}>
          <input aria-label="사용 불가 입력" disabled />
          <input aria-label="첫 입력" />
          <input aria-label="숨긴 입력" type="hidden" />
          <button>마지막 작업</button>
          <button disabled>사용 불가 작업</button>
        </Modal>
      )}
    </>
  );
}

function openModal() {
  const trigger = screen.getByRole('button', { name: '편집 열기' });
  trigger.focus();
  fireEvent.click(trigger);
  return {
    trigger,
    dialog: screen.getByRole('dialog', { name: '항목 편집' }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each(['coarse', 'fine'])(
  'a %s pointer gets the appropriate initial focus and closes without scrolling the page',
  (pointer) => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === `(pointer: ${pointer})`,
    }));
    render(<Harness />);
    const { dialog, trigger } = openModal();
    const input = within(dialog).getByLabelText('첫 입력');
    expect(document.activeElement).toBe(pointer === 'coarse' ? dialog : input);
    const restore = vi.spyOn(trigger, 'focus');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    if (pointer === 'coarse')
      expect(restore).toHaveBeenCalledWith({ preventScroll: true });
    else expect(restore).toHaveBeenCalledWith();
    expect(document.activeElement).toBe(trigger);
  }
);

test('announces the dialog, focuses the first enabled input, and traps keyboard and external focus', () => {
  render(<Harness />);
  const { dialog } = openModal();
  const firstInput = within(dialog).getByRole('textbox', { name: '첫 입력' });
  const closeButton = dialog.querySelector('.ja-dialog-heading button');
  const lastButton = within(dialog).getByRole('button', {
    name: '마지막 작업',
  });
  if (!(closeButton instanceof HTMLElement))
    throw new Error('The dialog close control is missing.');

  expect(dialog.getAttribute('aria-modal')).toBe('true');
  expect(document.activeElement).toBe(firstInput);
  expect(document.body.style.overflow).toBe('hidden');

  lastButton.focus();
  const forward = new KeyboardEvent('keydown', {
    key: 'Tab',
    bubbles: true,
    cancelable: true,
  });
  fireEvent(lastButton, forward);
  expect(forward.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(closeButton);

  const backward = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  fireEvent(closeButton, backward);
  expect(backward.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(lastButton);

  screen.getByRole('button', { name: '모달 밖' }).focus();
  expect(document.activeElement).toBe(firstInput);
});

test.each(['escape', 'backdrop', 'close control'])(
  '%s closes the dialog and restores its trigger and prior body scrolling',
  (action) => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'scroll';
    try {
      render(<Harness />);
      const { dialog, trigger } = openModal();
      fireEvent.mouseDown(within(dialog).getByLabelText('첫 입력'));
      expect(screen.getByRole('dialog')).toBe(dialog);
      if (action === 'escape') fireEvent.keyDown(dialog, { key: 'Escape' });
      else if (action === 'backdrop') {
        if (!dialog.parentElement) throw new Error('Backdrop is missing.');
        fireEvent.mouseDown(dialog.parentElement);
      } else {
        const closeButton = dialog.querySelector('.ja-dialog-heading button');
        if (!closeButton) throw new Error('Close control is missing.');
        fireEvent.click(closeButton);
      }
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(trigger);
      expect(document.body.style.overflow).toBe('scroll');
      const outside = screen.getByRole('button', { name: '모달 밖' });
      outside.focus();
      expect(document.activeElement).toBe(outside);
    } finally {
      document.body.style.overflow = previousOverflow;
    }
  }
);

test('busy dialogs reject dismissal and use the latest close handler when ready', () => {
  const original = vi.fn();
  const updated = vi.fn();
  const { rerender } = render(
    <Modal title="저장 중" busy onClose={original}>
      <input aria-label="입력" disabled />
    </Modal>
  );
  const dialog = screen.getByRole('dialog');
  const closeButton = dialog.querySelector('button');
  if (!closeButton || !dialog.parentElement)
    throw new Error('Dismissal controls are missing.');
  expect(dialog.getAttribute('aria-busy')).toBe('true');
  expect(closeButton.disabled).toBe(true);
  expect(document.activeElement).toBe(dialog);
  fireEvent.keyDown(dialog, { key: 'Escape' });
  fireEvent.mouseDown(dialog.parentElement);
  fireEvent.click(closeButton);
  expect(original).not.toHaveBeenCalled();
  fireEvent.keyDown(dialog, { key: 'Tab' });
  expect(document.activeElement).toBe(dialog);

  rerender(
    <Modal title="저장 완료" onClose={updated}>
      <input aria-label="입력" />
    </Modal>
  );
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(original).not.toHaveBeenCalled();
  expect(updated).toHaveBeenCalledTimes(1);
});

test('unmount removes the focus trap and restores body scrolling', () => {
  const previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'auto';
  try {
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();
    const { unmount } = render(
      <Modal title="내용" onClose={() => undefined}>
        <input aria-label="입력" />
      </Modal>
    );
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('auto');
    expect(document.activeElement).toBe(outside);
    outside.focus();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  } finally {
    document.body.style.overflow = previousOverflow;
  }
});
