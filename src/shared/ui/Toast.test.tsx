import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { toastAnnouncer } from '../../test/toastAnnouncer';
import { Modal } from './Modal';
import { ToastProvider, useNotify } from './Toast';

function Actions() {
  const notify = useNotify();
  const [dialog, setDialog] = useState(false);
  return (
    <main>
      <h1 tabIndex={-1}>항목</h1>
      <button onClick={() => notify.success('저장했습니다.', 'save')}>
        저장
      </button>
      <button onClick={() => notify.error('저장에 실패했습니다.', 'save')}>
        저장 실패
      </button>
      <button onClick={() => notify.error('삭제에 실패했습니다.', 'delete')}>
        삭제 실패
      </button>
      <button onClick={() => notify.deleted('삭제했습니다.', 'delete')}>
        삭제
      </button>
      <button onClick={() => notify.success('등록했습니다.')}>등록</button>
      <button onClick={() => setDialog(true)}>확인창 열기</button>
      {dialog && (
        <Modal title="확인" onClose={() => setDialog(false)}>
          <button onClick={() => notify.success('확인했습니다.')}>확인</button>
        </Modal>
      )}
    </main>
  );
}

function fixture(route = '/items', scope = 'account') {
  return (
    <ToastProvider route={route} scope={scope}>
      <Actions />
    </ToastProvider>
  );
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

function advance(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}

describe('toast notifications', () => {
  it('announces a deletion as success across routes and expires it after five seconds', () => {
    vi.useFakeTimers();
    try {
      const view = render(fixture());
      click('삭제 실패');
      click('삭제');
      expect(screen.getByRole('alert').textContent).toBe('');
      view.rerender(fixture('/categories'));
      expect(toastAnnouncer('success').getByText('삭제했습니다.')).toBeTruthy();
      expect(
        document.querySelector('.ja-toast')?.getAttribute('data-kind')
      ).toBe('deleted');
      advance(5000);
      expect(screen.getByRole('status').textContent).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('deduplicates repeated messages, re-announces them and renews their duration', () => {
    vi.useFakeTimers();
    try {
      render(fixture());
      const live = screen.getByRole('status');
      expect(live.textContent).toBe('');
      expect(screen.getByRole('alert').textContent).toBe('');

      click('등록');
      const first = toastAnnouncer('success').getByText('등록했습니다.');
      advance(4900);
      click('등록');
      const updated = toastAnnouncer('success').getByText('등록했습니다.');
      expect(screen.getByRole('status')).toBe(live);
      expect(updated).not.toBe(first);
      expect(screen.getAllByRole('button', { name: '알림 닫기' })).toHaveLength(
        1
      );
      advance(4999);
      expect(toastAnnouncer('success').getByText('등록했습니다.')).toBe(
        updated
      );
      advance(1);
      expect(live.textContent).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('pauses a success toast while hovered or focused and restores heading focus on dismissal', async () => {
    vi.useFakeTimers();
    try {
      render(fixture());
      const save = screen.getByRole('button', { name: '저장' });
      save.focus();
      click('저장');
      expect(document.activeElement).toBe(save);
      const close = screen.getByRole('button', { name: '알림 닫기' });
      const card = close.closest('.ja-toast')!;

      advance(3000);
      fireEvent.mouseEnter(card);
      advance(5000);
      act(() => close.focus());
      fireEvent.mouseLeave(card);
      advance(5000);
      expect(toastAnnouncer('success').getByText('저장했습니다.')).toBeTruthy();
      await act(async () => {
        fireEvent.click(close);
        vi.runAllTicks();
      });
      expect(screen.getByRole('status').textContent).toBe('');
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: '항목' })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps errors until a successful retry or navigation and retains success across pages', () => {
    vi.useFakeTimers();
    try {
      const view = render(fixture());
      click('저장 실패');
      click('삭제 실패');
      advance(6000);
      expect(
        toastAnnouncer('error').getByText('저장에 실패했습니다.')
      ).toBeTruthy();
      expect(
        toastAnnouncer('error').getByText('삭제에 실패했습니다.')
      ).toBeTruthy();
      click('저장');
      expect(
        toastAnnouncer('error').queryByText('저장에 실패했습니다.')
      ).toBeNull();
      expect(
        toastAnnouncer('error').getByText('삭제에 실패했습니다.')
      ).toBeTruthy();
      view.rerender(fixture('/categories'));
      expect(screen.getByRole('alert').textContent).toBe('');
      expect(toastAnnouncer('success').getByText('저장했습니다.')).toBeTruthy();
      view.rerender(fixture('/categories', 'different-account'));
      expect(screen.getByRole('status').textContent).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps three cards and defers new announcements while a dialog is open', () => {
    vi.useFakeTimers();
    try {
      render(fixture());
      click('저장');
      click('등록');
      click('삭제 실패');
      click('저장 실패');
      expect(screen.getAllByRole('button', { name: '알림 닫기' })).toHaveLength(
        3
      );
      expect(toastAnnouncer('success').queryByText('저장했습니다.')).toBeNull();
      const error = toastAnnouncer('error').getByText('저장에 실패했습니다.');

      const trigger = screen.getByRole('button', { name: '확인창 열기' });
      trigger.focus();
      click('확인창 열기');
      expect(
        document.querySelector('.ja-toast-stack')?.hasAttribute('inert')
      ).toBe(true);
      expect(toastAnnouncer('error').getByText('저장에 실패했습니다.')).toBe(
        error
      );
      click('확인');
      advance(6000);
      expect(toastAnnouncer('success').queryByText('확인했습니다.')).toBeNull();

      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(toastAnnouncer('error').getByText('저장에 실패했습니다.')).toBe(
        error
      );
      expect(toastAnnouncer('success').getByText('확인했습니다.')).toBeTruthy();
      expect(
        screen.getByRole('button', {
          name: '알림 닫기',
          description: '확인했습니다.',
        })
      ).toBeTruthy();
      expect(document.activeElement).toBe(trigger);
    } finally {
      vi.useRealTimers();
    }
  });
});
