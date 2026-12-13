import { vi } from 'vitest';
import { useContext } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { Link, Route, Routes } from 'react-router';
import { TestRouter } from '../../test/TestRouter';
import { ReadPauseContext } from '../ui/ReadPauseContext';
import { installUnsavedChangesGuard } from './unsavedChanges';
import {
  UnsavedChangesPrompt,
  useUnsavedChangesGuard,
} from './useUnsavedChangesGuard';

function browserExit() {
  const event = new Event('beforeunload', { cancelable: true });
  return { event, allowed: window.dispatchEvent(event) };
}

function Editor({ dirty, message }: { dirty: boolean; message: string }) {
  const paused = useContext(ReadPauseContext);
  return (
    <>
      <UnsavedChangesPrompt when={dirty && !paused} message={message} />
      <Link to="/elsewhere">다른 화면</Link>
    </>
  );
}

function NativeOwner({ dirty }: { dirty: boolean }) {
  useUnsavedChangesGuard(dirty);
  return null;
}

beforeEach(() => {
  installUnsavedChangesGuard(window);
});

afterEach(() => vi.restoreAllMocks());

test('dirty state controls both native exit and the supplied route prompt, using the current message', () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const view = (dirty: boolean, message: string) => (
    <TestRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Editor dirty={dirty} message={message} />} />
        <Route path="/elsewhere" element="이동 완료" />
      </Routes>
    </TestRouter>
  );
  const page = render(view(false, '처음 안내'));
  expect(browserExit().allowed).toBe(true);

  page.rerender(view(true, '현재 변경사항을 버릴까요?'));
  expect(browserExit().allowed).toBe(false);
  fireEvent.click(screen.getByRole('link', { name: '다른 화면' }));
  expect(confirm).toHaveBeenCalledWith('현재 변경사항을 버릴까요?');
  expect(screen.queryByText('이동 완료')).toBeNull();

  page.rerender(view(false, '현재 변경사항을 버릴까요?'));
  expect(browserExit().allowed).toBe(true);
  fireEvent.click(screen.getByRole('link', { name: '다른 화면' }));
  expect(screen.getByText('이동 완료')).toBeTruthy();
  expect(confirm).toHaveBeenCalledTimes(1);
});

test('dirty owners survive another owner unmount and release on final cleanup', () => {
  const view = (first: boolean, second: boolean) => (
    <>
      {first && <NativeOwner key="first" dirty />}
      {second && <NativeOwner key="second" dirty />}
    </>
  );
  const page = render(view(true, true));
  expect(browserExit().allowed).toBe(false);
  page.rerender(view(false, true));
  expect(browserExit().allowed).toBe(false);
  page.unmount();
  expect(browserExit().allowed).toBe(true);
});

test('a reset pause releases both guards, then resume or unmount restores the right state', () => {
  const view = (paused: boolean) => (
    <TestRouter>
      <ReadPauseContext.Provider value={paused}>
        <Editor dirty message="저장 전 확인" />
      </ReadPauseContext.Provider>
    </TestRouter>
  );
  const page = render(view(false));
  expect(browserExit().allowed).toBe(false);
  page.rerender(view(true));
  expect(browserExit().allowed).toBe(true);
  page.rerender(view(false));
  expect(browserExit().allowed).toBe(false);
  page.unmount();
  expect(browserExit().allowed).toBe(true);
});

test('rerenders and dirty toggles do not register a later replacement window listener', () => {
  const add = vi.spyOn(window, 'addEventListener');
  try {
    const page = render(<NativeOwner dirty={false} />);
    page.rerender(<NativeOwner dirty />);
    page.rerender(<NativeOwner dirty={false} />);
    page.rerender(<NativeOwner dirty />);
    expect(
      add.mock.calls.filter(([type]) => type === 'beforeunload')
    ).toHaveLength(0);
    page.unmount();
    expect(browserExit().allowed).toBe(true);
  } finally {
    add.mockRestore();
  }
});
