import { vi } from 'vitest';
import type { MockInstance } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { useState } from 'react';
import { Link, Route, Routes } from 'react-router';
import { TestRouter } from '../../test/TestRouter';
import { toastAnnouncer } from '../../test/toastAnnouncer';
import { ApiError, PublicApiClient } from '../../api/client';
import type { ItemNote, SessionUser } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { messages } from '../../config/messages';
import { UnsavedChangesPrompt } from '../../shared/routing/useUnsavedChangesGuard';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ItemNotes } from './ItemNotes';
import { notesLabels as t } from './notesLabels';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '작성자 예시',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
const own: ItemNote = {
  id: 1,
  itemId: 1,
  content: '내 메모\n두 번째 줄',
  authorId: 1,
  authorName: '작성자 예시',
  createdAt: '2026-11-11T00:00:00.000Z',
  updatedAt: '2026-11-11T00:00:00.000Z',
};
const other: ItemNote = {
  ...own,
  id: 2,
  content: '다른 작성자의 메모',
  authorId: 2,
  authorName: '다른 작성자',
};
const third: ItemNote = {
  ...own,
  id: 3,
  content: '두 번째 내 메모',
  createdAt: '2026-11-11T00:01:00.000Z',
  updatedAt: '2026-11-11T00:01:00.000Z',
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
interface Request {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
}
function Host({
  api,
  account,
  itemId = 1,
  paused = false,
}: {
  api: PublicApiClient;
  account: SessionUser;
  itemId?: number;
  paused?: boolean;
}) {
  const [itemDirty, setItemDirty] = useState(false);
  const [notesDirty, setNotesDirty] = useState(false);
  const dirty = !paused && (itemDirty || notesDirty);
  return (
    <TestRouter initialEntries={['/items/1']} toasts>
      <ReadPauseContext.Provider value={paused}>
        <UnsavedChangesPrompt when={dirty} message={l.catalog.unsaved} />
        <Routes>
          <Route path="/away/*" element={<h1>다른 화면</h1>} />
          <Route
            path="*"
            element={
              <>
                <h1>항목 상세</h1>
                <Link to="/away">다른 화면으로</Link>
                <input
                  aria-label="항목 변경"
                  value={itemDirty ? '변경' : ''}
                  onChange={(event) => setItemDirty(!!event.target.value)}
                />
                <ItemNotes
                  api={api}
                  user={account}
                  itemId={itemId}
                  onDirtyChange={setNotesDirty}
                />
                <output data-testid="dirty">{String(notesDirty)}</output>
              </>
            }
          />
        </Routes>
      </ReadPauseContext.Provider>
    </TestRouter>
  );
}
function fixture(
  override?: (
    request: Request,
    next: () => unknown
  ) => Promise<unknown> | undefined
) {
  let notes = [own, other, third].map((note) => ({ ...note }));
  let nextId = 4;
  const requests: Request[] = [];
  const execute = async (
    method: Request['method'],
    path: string,
    body?: unknown
  ) => {
    const request = { method, path, body };
    requests.push(request);
    const next = () => {
      const itemId = Number(path.split('/')[2]);
      const id = Number(path.split('/')[4]);
      if (method === 'GET') {
        const rows = notes
          .filter((note) => note.itemId === itemId)
          .map((note) => ({ ...note }))
          .sort((a, b) => b.id - a.id);
        return {
          data: rows,
          pagination: {
            page: 1,
            limit: rows.length,
            total: rows.length,
            pages: rows.length ? 1 : 0,
          },
        };
      }
      if (method === 'POST') {
        const note = {
          ...own,
          id: nextId++,
          itemId,
          content: (body as { content: string }).content,
        };
        notes.push(note);
        return { data: { ...note } };
      }
      if (method === 'PATCH') {
        notes = notes.map((note) =>
          note.id === id
            ? {
                ...note,
                content: (body as { content: string }).content,
                updatedAt: '2026-11-13T00:00:00.000Z',
              }
            : note
        );
        return { data: { ...notes.find((note) => note.id === id)! } };
      }
      notes = notes.filter((note) => note.id !== id);
      return undefined;
    };
    return override?.(request, next) ?? next();
  };
  const api = {
    get: vi.fn((path: string) => execute('GET', path)),
    post: vi.fn((path: string, body?: unknown) => execute('POST', path, body)),
    patch: vi.fn((path: string, body?: unknown) =>
      execute('PATCH', path, body)
    ),
    delete: vi.fn((path: string) => execute('DELETE', path)),
  } as unknown as PublicApiClient;
  const view = (
    props: { account?: SessionUser; itemId?: number; paused?: boolean } = {}
  ) => (
    <Host
      api={api}
      account={props.account ?? user}
      itemId={props.itemId}
      paused={props.paused}
    />
  );
  const mutations = () =>
    requests.filter((request) => request.method !== 'GET');
  return { api, requests, view, mutations, rows: () => notes };
}
function newContent(value: string) {
  fireEvent.change(screen.getByLabelText(t.newContent), { target: { value } });
}
function editContent(value: string) {
  fireEvent.change(screen.getByLabelText(t.editContent), { target: { value } });
}
function unload() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
async function ready() {
  await screen.findByText(other.content);
  await waitFor(() =>
    expect(
      (screen.getByLabelText(t.newContent) as HTMLTextAreaElement).disabled
    ).toBe(false)
  );
}
let errors: MockInstance;
beforeEach(() => {
  errors = vi.spyOn(console, 'error');
});
afterEach(() => {
  try {
    expect(errors).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});

test('shows author/time metadata and exposes edit/delete only for the current author even for super', async () => {
  const page = fixture();
  render(page.view());
  await ready();
  expect(screen.getByText(`작성자: ${other.authorName}`)).toBeTruthy();
  expect(screen.queryByRole('button', { name: t.editLabel(other) })).toBeNull();
  expect(
    screen.queryByRole('button', { name: t.deleteLabel(other) })
  ).toBeNull();
  expect(screen.getByRole('button', { name: t.editLabel(own) })).toBeTruthy();
  const article = screen.getByText(other.content).closest('article')!;
  expect(article.querySelectorAll('time')).toHaveLength(1);
  expect(article.textContent).not.toContain(t.updatedAt);
  expect(
    screen
      .getByRole('button', { name: t.editLabel(own) })
      .getAttribute('aria-label')
  ).toContain(own.authorName);
});

test('operators can read notes but have no composer or mutation actions', async () => {
  const page = fixture();
  render(page.view({ account: { ...user, role: 'manager' } }));
  await screen.findByText(other.content);
  expect(screen.queryByLabelText(t.newContent)).toBeNull();
  expect(screen.queryByRole('button', { name: t.create })).toBeNull();
  expect(screen.queryByRole('button', { name: t.editLabel(own) })).toBeNull();
  expect(page.mutations()).toHaveLength(0);
});

test('note HTML is rendered as text rather than an element', async () => {
  const page = fixture((request) =>
    request.method === 'GET'
      ? Promise.resolve({
          data: [{ ...own, content: '<img src=x onerror=alert(1)>' }],
          pagination: { page: 1, limit: 1, total: 1, pages: 1 },
        })
      : undefined
  );
  const result = render(page.view());
  await screen.findByText('<img src=x onerror=alert(1)>');
  expect(result.container.querySelector('img')).toBeNull();
});

test.each(['', '   ', 'x'.repeat(1001)])(
  'rejects an invalid new note locally and focuses its field (%j)',
  async (value) => {
    const page = fixture();
    render(page.view());
    await ready();
    newContent(value);
    fireEvent.click(screen.getByRole('button', { name: t.create }));
    expect(page.mutations()).toHaveLength(0);
    expect(document.activeElement).toBe(screen.getByLabelText(t.newContent));
    const input = screen.getByLabelText(t.newContent);
    const error = document.getElementById(
      input.getAttribute('aria-describedby') ?? ''
    );
    expect(error?.getAttribute('role')).toBe('alert');
  }
);

test('creates a single note with trimmed content, rereads, clears dirty state, and returns focus to the composer', async () => {
  const page = fixture();
  render(page.view());
  await ready();
  newContent('  새 메모\n내부 줄바꿈  ');
  expect(unload()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: t.create }));
  await screen.findByText('새 메모\n내부 줄바꿈', {
    normalizer: (value) => value,
  });
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByLabelText(t.newContent))
  );
  expect(page.mutations()).toEqual([
    {
      method: 'POST',
      path: '/items/1/notes',
      body: { content: '새 메모\n내부 줄바꿈' },
    },
  ]);
  expect(
    (screen.getByLabelText(t.newContent) as HTMLTextAreaElement).value
  ).toBe('');
  expect(screen.getByTestId('dirty').textContent).toBe('false');
  expect(unload()).toBe(false);
});

test.each([422, 507])(
  'preserves a new note after server failure and focuses its available field (%i)',
  async (status) => {
    const failure = new ApiError(
      status,
      status === 422 ? 'VALIDATION_FAILED' : 'DEMO_STORAGE_FULL',
      'failed',
      status === 422 ? { content: '내용 확인' } : undefined
    );
    const page = fixture((request) =>
      request.method === 'POST' ? Promise.reject(failure) : undefined
    );
    render(page.view());
    await ready();
    newContent('남길 내용');
    fireEvent.click(screen.getByRole('button', { name: t.create }));
    if (status === 422) {
      const error = await screen.findByText('내용 확인');
      expect(error.getAttribute('role')).toBe('alert');
      expect(toastAnnouncer('error').queryByText('내용 확인')).toBeNull();
    } else {
      await toastAnnouncer('error').findByText(messages.DEMO_STORAGE_FULL);
    }
    expect(
      (screen.getByLabelText(t.newContent) as HTMLTextAreaElement).value
    ).toBe('남길 내용');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText(t.newContent))
    );
    expect(unload()).toBe(true);
  }
);

test('edits one own note without sending author or identity fields, then focuses its row action', async () => {
  const page = fixture();
  render(page.view());
  await ready();
  fireEvent.click(screen.getByRole('button', { name: t.editLabel(own) }));
  expect(document.activeElement).toBe(screen.getByLabelText(t.editContent));
  expect(
    (screen.getByRole('button', { name: t.save }) as HTMLButtonElement).disabled
  ).toBe(true);
  editContent(' 바꾼 메모 ');
  fireEvent.click(screen.getByRole('button', { name: t.save }));
  const updatedContent = await screen.findByText('바꾼 메모', {
    selector: 'p',
  });
  const updatedArticle = updatedContent.closest('article')!;
  expect(updatedArticle.querySelectorAll('time')).toHaveLength(2);
  expect(updatedArticle.textContent).toContain(t.updatedAt);
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: t.editLabel(own) })
    )
  );
  expect(page.mutations()).toEqual([
    {
      method: 'PATCH',
      path: '/items/1/notes/1',
      body: { content: '바꾼 메모' },
    },
  ]);
  expect(page.rows().find((note) => note.id === own.id)?.authorName).toBe(
    own.authorName
  );
  expect(unload()).toBe(false);
});

test('action names distinguish notes from the same author by their visible creation time', async () => {
  const page = fixture((request) =>
    request.method === 'GET'
      ? Promise.resolve({
          data: [own, third],
          pagination: { page: 1, limit: 2, total: 2, pages: 1 },
        })
      : undefined
  );
  render(page.view());
  await screen.findByText(third.content);
  const first = screen.getByRole('button', { name: t.editLabel(own) });
  const second = screen.getByRole('button', { name: t.editLabel(third) });
  expect(first).not.toBe(second);
  expect(first.getAttribute('aria-label')).not.toBe(`메모 ${own.id} 수정`);
  expect(first.getAttribute('aria-label')).toContain(own.authorName);
  expect(second.getAttribute('aria-label')).toContain(third.authorName);
});

test('cancelled dirty edit preserves content; accepting discard returns focus without writing', async () => {
  const page = fixture();
  render(page.view());
  await ready();
  fireEvent.click(screen.getByRole('button', { name: t.editLabel(own) }));
  editContent('아직 저장 안함');
  const opener = screen.getByRole('button', { name: t.cancel });
  fireEvent.click(opener);
  const dialog = () => screen.getByRole('dialog', { name: l.catalog.discard });
  expect(within(dialog()).getByText(l.catalog.unsaved)).toBeTruthy();
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  expect(document.activeElement).toBe(opener);
  expect(
    (screen.getByLabelText(t.editContent) as HTMLTextAreaElement).value
  ).toBe('아직 저장 안함');
  fireEvent.click(opener);
  fireEvent.click(
    within(dialog()).getByRole('button', { name: l.catalog.discard })
  );
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: t.editLabel(own) })
    )
  );
  expect(page.mutations()).toHaveLength(0);
  expect(unload()).toBe(false);
});

test('switching dirty note editors requires confirmation and does not replace another note silently', async () => {
  const page = fixture();
  render(page.view());
  await ready();
  fireEvent.click(screen.getByRole('button', { name: t.editLabel(own) }));
  editContent('임시 내용');
  fireEvent.click(screen.getByRole('button', { name: t.editLabel(third) }));
  const dialog = () => screen.getByRole('dialog', { name: l.catalog.discard });
  fireEvent.click(within(dialog()).getByRole('button', { name: l.cancel }));
  expect(
    (screen.getByLabelText(t.editContent) as HTMLTextAreaElement).value
  ).toBe('임시 내용');
  fireEvent.click(screen.getByRole('button', { name: t.editLabel(third) }));
  fireEvent.click(
    within(dialog()).getByRole('button', { name: l.catalog.discard })
  );
  expect(
    (screen.getByLabelText(t.editContent) as HTMLTextAreaElement).value
  ).toBe(third.content);
  expect(page.mutations()).toHaveLength(0);
});

test('deletion cancellation sends nothing; confirmed deletion refreshes and focuses the section', async () => {
  const page = fixture();
  render(page.view());
  await ready();
  const opener = screen.getByRole('button', { name: t.deleteLabel(own) });
  const dialog = () => screen.getByRole('dialog', { name: t.remove });
  fireEvent.click(opener);
  fireEvent.click(within(dialog()).getByRole('button', { name: l.cancel }));
  expect(document.activeElement).toBe(opener);
  expect(page.mutations()).toHaveLength(0);
  fireEvent.click(opener);
  expect(within(dialog()).getByText(own.authorName)).toBeTruthy();
  expect(within(dialog()).getByText(t.createdAt)).toBeTruthy();
  fireEvent.click(
    within(dialog()).getByRole('button', { name: l.catalog.remove })
  );
  await toastAnnouncer('success').findByText(t.removed);
  await waitFor(() =>
    expect(
      screen.queryByText(own.content, { normalizer: (value) => value })
    ).toBeNull()
  );
  expect(page.mutations()).toEqual([
    { method: 'DELETE', path: '/items/1/notes/1', body: undefined },
  ]);
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: `${t.title} · ${t.subtitle}` })
    )
  );
});

test.each([false, true])(
  'a failed delete keeps the note and recovers focus only when needed (moved: %s)',
  async (moved) => {
    const attempt = deferred<void>();
    const page = fixture((request) =>
      request.method === 'DELETE'
        ? attempt.promise.then(() => {
            throw new ApiError(507, 'DEMO_STORAGE_FULL', 'failed');
          })
        : undefined
    );
    render(page.view());
    await ready();
    const opener = screen.getByRole('button', { name: t.deleteLabel(own) });
    fireEvent.click(opener);
    fireEvent.click(
      within(screen.getByRole('dialog', { name: t.remove })).getByRole(
        'button',
        {
          name: l.catalog.remove,
        }
      )
    );
    const otherInput = screen.getByLabelText('항목 변경');
    otherInput.focus();
    if (!moved) otherInput.blur(); // jsdom can retain focus on a disabled opener.
    expect(document.activeElement).toBe(moved ? otherInput : document.body);
    await act(async () => attempt.resolve());
    await toastAnnouncer('error').findByText(messages.DEMO_STORAGE_FULL);
    expect(document.activeElement).toBe(
      moved
        ? otherInput
        : screen.getByRole('heading', { level: 1, name: '항목 상세' })
    );
    expect(
      screen.getByText(own.content, { normalizer: (value) => value })
    ).toBeTruthy();
  }
);

test('the one host guard retains item changes after a note saves and protects app navigation without Prompt conflicts', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = fixture();
  render(page.view());
  await ready();
  fireEvent.change(screen.getByLabelText('항목 변경'), {
    target: { value: 'changed' },
  });
  newContent('저장할 메모');
  fireEvent.click(screen.getByRole('button', { name: t.create }));
  await screen.findByText('저장할 메모');
  expect(unload()).toBe(true);
  fireEvent.change(screen.getByLabelText('항목 변경'), {
    target: { value: '' },
  });
  expect(unload()).toBe(false);
  newContent('새 임시 메모');
  fireEvent.click(screen.getByRole('link', { name: '다른 화면으로' }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('heading', { name: '다른 화면' })).toBeNull();
  expect(
    (screen.getByLabelText(t.newContent) as HTMLTextAreaElement).value
  ).toBe('새 임시 메모');
  expect(unload()).toBe(true);
});

test.each(['POST', 'PATCH'] as const)(
  'reset invalidates a pending %s result and clears the draft/guard',
  async (method) => {
    const gate = deferred<unknown>();
    const page = fixture((request) =>
      request.method === method ? gate.promise : undefined
    );
    const view = render(page.view());
    await ready();
    if (method === 'PATCH') {
      fireEvent.click(screen.getByRole('button', { name: t.editLabel(own) }));
      editContent('폐기될 변경');
      fireEvent.click(screen.getByRole('button', { name: t.save }));
    } else {
      newContent('폐기될 작성');
      fireEvent.click(screen.getByRole('button', { name: t.create }));
    }
    view.rerender(page.view({ paused: true }));
    expect(unload()).toBe(false);
    view.rerender(page.view());
    await ready();
    await act(async () => {
      gate.resolve({ data: { ...own, content: '오래된 완료' } });
      await gate.promise;
    });
    expect(screen.queryByText('오래된 완료')).toBeNull();
    expect(
      toastAnnouncer('success').queryByText(
        method === 'POST' ? t.created : t.saved
      )
    ).toBeNull();
    expect(
      (screen.getByLabelText(t.newContent) as HTMLTextAreaElement).value
    ).toBe('');
  }
);

test('an account change discards pending note completion rather than exposing an old account draft', async () => {
  const gate = deferred<unknown>();
  const page = fixture((request) =>
    request.method === 'POST' ? gate.promise : undefined
  );
  const view = render(page.view());
  await ready();
  newContent('이전 계정 내용');
  fireEvent.click(screen.getByRole('button', { name: t.create }));
  view.rerender(
    page.view({ account: { ...user, id: 2, name: '다른 계정', role: 'admin' } })
  );
  await screen.findByText(other.content);
  await act(async () => {
    gate.resolve({ data: { ...own, content: '이전 응답' } });
    await gate.promise;
  });
  expect(toastAnnouncer('success').queryByText(t.created)).toBeNull();
  expect(
    (screen.getByLabelText(t.newContent) as HTMLTextAreaElement).value
  ).toBe('');
});

test('an item change ignores a pending edit result for the previous item', async () => {
  const gate = deferred<unknown>();
  const page = fixture((request) =>
    request.method === 'PATCH' ? gate.promise : undefined
  );
  const view = render(page.view());
  await ready();
  fireEvent.click(screen.getByRole('button', { name: t.editLabel(own) }));
  editContent('이전 항목 변경');
  fireEvent.click(screen.getByRole('button', { name: t.save }));
  view.rerender(page.view({ itemId: 2 }));
  await screen.findByText(t.empty);
  await act(async () => {
    gate.resolve({ data: { ...own, content: '이전 항목 응답' } });
    await gate.promise;
  });
  expect(toastAnnouncer('success').queryByText(t.saved)).toBeNull();
  expect(
    screen.queryByText(own.content, { normalizer: (value) => value })
  ).toBeNull();
  expect(
    (screen.getByLabelText(t.newContent) as HTMLTextAreaElement).value
  ).toBe('');
});

test('late note reads from a previous item cannot replace the current list', async () => {
  const gate = deferred<unknown>();
  const page = fixture((request) =>
    request.path === '/items/1/notes' && request.method === 'GET'
      ? gate.promise
      : undefined
  );
  const view = render(page.view());
  view.rerender(page.view({ itemId: 2 }));
  await screen.findByText(t.empty);
  await act(async () => {
    gate.resolve({
      data: [own],
      pagination: { page: 1, limit: 1, total: 1, pages: 1 },
    });
    await gate.promise;
  });
  expect(
    screen.queryByText(own.content, { normalizer: (value) => value })
  ).toBeNull();
});

test('a failed edit retains its unsaved text and restores textarea focus after enabling it', async () => {
  const page = fixture((request) =>
    request.method === 'PATCH'
      ? Promise.reject(new ApiError(507, 'DEMO_STORAGE_FULL', 'failed'))
      : undefined
  );
  render(page.view());
  await ready();
  fireEvent.click(screen.getByRole('button', { name: t.editLabel(own) }));
  editContent('남겨야 하는 수정 내용');
  fireEvent.click(screen.getByRole('button', { name: t.save }));
  await toastAnnouncer('error').findByText(messages.DEMO_STORAGE_FULL);
  expect(
    (screen.getByLabelText(t.editContent) as HTMLTextAreaElement).value
  ).toBe('남겨야 하는 수정 내용');
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByLabelText(t.editContent))
  );
  expect(unload()).toBe(true);
  expect(page.rows().find((note) => note.id === own.id)?.content).toBe(
    own.content
  );
});

test('a failed note read has a retry action and does not masquerade as an empty list', async () => {
  let attempts = 0;
  const page = fixture((request) =>
    request.method === 'GET' && ++attempts === 1
      ? Promise.reject(new ApiError(500, 'UNKNOWN', 'failed'))
      : undefined
  );
  render(page.view());
  const error = await screen.findByText(messages.fallback);
  expect(error.getAttribute('role')).toBe('alert');
  expect(toastAnnouncer('error').queryByText(messages.fallback)).toBeNull();
  expect(screen.queryByText(t.empty)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: l.retry }));
  await ready();
  expect(attempts).toBe(2);
});
