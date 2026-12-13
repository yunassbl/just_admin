import { vi } from 'vitest';
import type { Mock, MockInstance } from 'vitest';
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
import type { ItemAttachment, SessionUser, Upload } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { messages } from '../../config/messages';
import { UnsavedChangesPrompt } from '../../shared/routing/useUnsavedChangesGuard';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ItemAttachments } from './ItemAttachments';
import { attachmentLabels as t } from './attachmentLabels';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '최고관리자 예시',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
const attachment: ItemAttachment = {
  id: 1,
  itemId: 1,
  uploadId: 1,
  name: '기존 문서.pdf',
  size: 1_200,
  mimeType: 'application/pdf',
  url: 'data:application/pdf;base64,JVBERi0=',
  createdAt: '2026-11-13T00:00:00.000Z',
};
interface Request {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  body?: unknown;
}
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function Host({
  api,
  account = user,
  itemId = 1,
  paused = false,
}: {
  api: PublicApiClient;
  account?: SessionUser;
  itemId?: number;
  paused?: boolean;
}) {
  const [itemDirty, setItemDirty] = useState(false);
  const [notesDirty, setNotesDirty] = useState(false);
  const [attachmentsDirty, setAttachmentsDirty] = useState(false);
  const dirty = !paused && (itemDirty || notesDirty || attachmentsDirty);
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
                <input
                  aria-label="메모 변경"
                  value={notesDirty ? '변경' : ''}
                  onChange={(event) => setNotesDirty(!!event.target.value)}
                />
                <ItemAttachments
                  api={api}
                  user={account}
                  itemId={itemId}
                  onDirtyChange={setAttachmentsDirty}
                />
                <output data-testid="dirty">{String(attachmentsDirty)}</output>
              </>
            }
          />
        </Routes>
      </ReadPauseContext.Provider>
    </TestRouter>
  );
}
function fixture(
  override?: (request: Request, next: () => unknown) => unknown
) {
  let rows = [{ ...attachment }];
  let nextId = 2;
  const uploads = new Map<number, Upload>();
  const requests: Request[] = [];
  const execute = async (
    method: Request['method'],
    path: string,
    body?: unknown
  ) => {
    const request = { method, path, body };
    requests.push(request);
    const next = () => {
      if (method === 'GET') {
        const data = rows
          .filter((row) => row.itemId === Number(path.split('/')[2]))
          .map((row) => ({ ...row }));
        return {
          data,
          pagination: {
            page: 1,
            limit: data.length,
            total: data.length,
            pages: 1,
          },
        };
      }
      if (path === '/uploads') {
        const form = body as FormData;
        const file = form.get('file') as File;
        const upload: Upload = {
          id: nextId++,
          url: `data:${file.type};base64,ZXhhbXBsZQ==`,
          name: file.name,
          size: file.size,
          mimeType: file.type,
          purpose: 'item-attachment',
          ownerId: user.id,
          createdAt: attachment.createdAt,
        };
        uploads.set(upload.id, upload);
        return { data: upload };
      }
      if (method === 'POST') {
        const upload = uploads.get((body as { uploadId: number }).uploadId)!;
        const added: ItemAttachment = {
          id: nextId++,
          itemId: Number(path.split('/')[2]),
          uploadId: upload.id,
          name: upload.name,
          size: upload.size,
          mimeType: upload.mimeType,
          url: upload.url,
          createdAt: upload.createdAt,
        };
        rows = [added, ...rows];
        return { data: { ...added } };
      }
      rows = rows.filter((row) => row.id !== Number(path.split('/')[4]));
      return undefined;
    };
    return override?.(request, next) ?? next();
  };
  const api = {
    get: vi.fn((path: string) => execute('GET', path)),
    post: vi.fn((path: string, body?: unknown) => execute('POST', path, body)),
    delete: vi.fn((path: string) => execute('DELETE', path)),
  } as unknown as PublicApiClient;
  const view = (
    props: {
      account?: SessionUser;
      itemId?: number;
      paused?: boolean;
      api?: PublicApiClient;
    } = {}
  ) => <Host api={api} {...props} />;
  const mutations = () =>
    requests.filter((request) => request.method !== 'GET');
  return { api, view, requests, mutations, rows: () => rows };
}
function select(file: File) {
  fireEvent.change(screen.getByLabelText(t.file), {
    target: { files: [file] },
  });
}
function file(name = '새 이미지.png', type = 'image/png', size = 100) {
  return new File([new Uint8Array(size)], name, { type });
}
function add() {
  fireEvent.click(screen.getByRole('button', { name: t.create }));
}
async function ready() {
  await waitFor(() =>
    expect((screen.getByLabelText(t.file) as HTMLInputElement).disabled).toBe(
      false
    )
  );
}
function unload() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
let createUrl: Mock;
let revokeUrl: Mock;
let errors: MockInstance;
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
beforeEach(() => {
  createUrl = vi.fn(() => `blob:preview-${createUrl.mock.calls.length}`);
  revokeUrl = vi.fn();
  URL.createObjectURL = createUrl;
  URL.revokeObjectURL = revokeUrl;
  errors = vi.spyOn(console, 'error');
});
afterEach(() => {
  try {
    expect(errors).not.toHaveBeenCalled();
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    vi.restoreAllMocks();
  }
});

test('read-only managers can download but cannot add or delete attachments', async () => {
  const page = fixture();
  render(page.view({ account: { ...user, role: 'manager' } }));
  const link = await screen.findByRole('link', {
    name: t.download(attachment.name),
  });
  expect(link.getAttribute('href')).toBe(attachment.url);
  expect(link.getAttribute('download')).toBe(attachment.name);
  expect(screen.getByText('1.2 KB')).toBeTruthy();
  expect(screen.queryByLabelText(t.file)).toBeNull();
  expect(
    screen.queryByRole('button', { name: t.deleteLabel(attachment.name) })
  ).toBeNull();
  expect(page.mutations()).toEqual([]);
});

test.each(['super', 'admin'] as const)(
  '%s can manage every attachment',
  async (role) => {
    const page = fixture();
    render(page.view({ account: { ...user, role } }));
    await ready();
    expect(
      screen.getByRole('button', { name: t.deleteLabel(attachment.name) })
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: t.create })).toBeTruthy();
  }
);

test.each([
  { ...user, status: 'inactive' as const },
  { ...user, mustChangePassword: true },
])(
  'does not read or expose controls when the account lacks view permission',
  async (account) => {
    const page = fixture();
    render(page.view({ account }));
    expect(screen.getByText(l.forbidden)).toBeTruthy();
    expect(
      screen.queryByRole('link', { name: t.download(attachment.name) })
    ).toBeNull();
    expect(screen.queryByLabelText(t.file)).toBeNull();
    expect(page.requests).toEqual([]);
  }
);

test('missing, unsupported and over-limit selections are field errors without API writes', async () => {
  const page = fixture();
  render(page.view());
  await ready();
  add();
  const fieldError = () => document.getElementById('item-attachment-error');
  expect(fieldError()?.textContent).toBe(t.required);
  expect(fieldError()?.getAttribute('role')).toBe('alert');
  expect(document.activeElement).toBe(screen.getByLabelText(t.file));
  select(file('file.webp', 'image/webp'));
  add();
  expect(fieldError()?.textContent).toBe('지원하지 않는 파일 형식입니다.');
  select(file('large.png', 'image/png', 1_000_001));
  add();
  expect(fieldError()?.textContent).toBe('파일의 허용 크기를 초과했습니다.');
  expect(screen.getByLabelText(t.file).getAttribute('aria-invalid')).toBe(
    'true'
  );
  expect(screen.getByLabelText(t.file).getAttribute('aria-describedby')).toBe(
    'item-attachment-error item-attachment-selection'
  );
  expect(screen.getByText(/1 MB \(1,000,001 B\)/)).toBeTruthy();
  expect(page.mutations()).toEqual([]);
  expect(createUrl).not.toHaveBeenCalled();
});

test('cancelling the picker preserves the draft and clearing permits the same file again', async () => {
  const page = fixture();
  render(page.view());
  await ready();
  const selected = file();
  const input = screen.getByLabelText(t.file) as HTMLInputElement;
  select(selected);
  expect(screen.getByRole('img').getAttribute('src')).toBe('blob:preview-1');
  fireEvent.click(input);
  fireEvent.change(input, { target: { files: [] } });
  expect(screen.getByTestId('dirty').textContent).toBe('true');
  expect(screen.getByRole('img').getAttribute('src')).toBe('blob:preview-1');
  expect(createUrl).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: t.cancel }));
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByTestId('dirty').textContent).toBe('false');
  expect(document.activeElement).toBe(input);
  select(selected);
  expect(createUrl).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId('dirty').textContent).toBe('true');
  expect(page.mutations()).toEqual([]);
});

test.each([
  ['image.png', 'image/png', 1_000_000],
  ['image.jpg', 'image/jpeg', 100],
  ['document.pdf', 'application/pdf', 100],
] as const)(
  'uploads %s as multipart and attaches only its returned id',
  async (name, type, size) => {
    const page = fixture();
    render(page.view());
    await ready();
    const selected = file(name, type, size);
    select(selected);
    expect(screen.getByTestId('dirty').textContent).toBe('true');
    add();
    await screen.findByRole('link', { name: t.download(name) });
    expect(page.mutations().map(({ path }) => path)).toEqual([
      '/uploads',
      '/items/1/attachments',
    ]);
    const form = page.mutations()[0].body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('file')).toBe(selected);
    expect(form.get('purpose')).toBe('item-attachment');
    expect(Array.from(form.keys())).toEqual(['file', 'purpose']);
    expect(page.mutations()[1].body).toEqual({ uploadId: 2 });
    expect(toastAnnouncer('success').getByText(t.created)).toBeTruthy();
    expect(screen.getByTestId('dirty').textContent).toBe('false');
    expect((screen.getByLabelText(t.file) as HTMLInputElement).value).toBe('');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText(t.file))
    );
    if (type.startsWith('image/')) {
      expect(createUrl).toHaveBeenCalledTimes(1);
      expect(revokeUrl).toHaveBeenCalledWith('blob:preview-1');
    } else expect(createUrl).not.toHaveBeenCalled();
  }
);

test('preview survives parent changes and list refresh, and is revoked on replacement, cancel and unmount', async () => {
  const page = fixture();
  const rendered = render(page.view());
  await ready();
  select(file());
  expect(screen.getByRole('img').getAttribute('src')).toBe('blob:preview-1');
  fireEvent.change(screen.getByLabelText('항목 변경'), {
    target: { value: '변경' },
  });
  fireEvent.click(screen.getByRole('button', { name: t.refresh }));
  await ready();
  expect(createUrl).toHaveBeenCalledTimes(1);
  expect(revokeUrl).not.toHaveBeenCalled();
  select(file('second.jpg', 'image/jpeg'));
  expect(revokeUrl).toHaveBeenCalledWith('blob:preview-1');
  expect(screen.getByRole('img').getAttribute('src')).toBe('blob:preview-2');
  fireEvent.click(screen.getByRole('button', { name: t.cancel }));
  expect(revokeUrl).toHaveBeenCalledWith('blob:preview-2');
  expect(screen.queryByRole('img')).toBeNull();
  select(file('third.png'));
  rendered.unmount();
  expect(revokeUrl).toHaveBeenCalledWith('blob:preview-3');
});

test('upload 507 preserves the selected file and preview and retries the upload without false success', async () => {
  let full = true;
  const page = fixture((request) => {
    if (full && request.path === '/uploads')
      return Promise.reject(new ApiError(507, 'DEMO_STORAGE_FULL', 'full'));
  });
  render(page.view());
  await ready();
  const selected = file();
  select(selected);
  add();
  await toastAnnouncer('error').findByText(messages.DEMO_STORAGE_FULL);
  expect(toastAnnouncer('success').queryByText(t.created)).toBeNull();
  expect(screen.getByTestId('dirty').textContent).toBe('true');
  expect(screen.getByRole('img').getAttribute('src')).toBe('blob:preview-1');
  expect(page.mutations().map(({ path }) => path)).toEqual(['/uploads']);
  full = false;
  add();
  await toastAnnouncer('success').findByText(t.created);
  expect(
    toastAnnouncer('error').queryByText(messages.DEMO_STORAGE_FULL)
  ).toBeNull();
  expect((page.mutations()[1].body as FormData).get('file')).toBe(selected);
  expect(page.mutations().map(({ path }) => path)).toEqual([
    '/uploads',
    '/uploads',
    '/items/1/attachments',
  ]);
});

test('attachment 507 preserves the uploaded id and retries only the attachment step', async () => {
  let full = true;
  const page = fixture((request) => {
    if (full && request.method === 'POST' && request.path !== '/uploads')
      return Promise.reject(new ApiError(507, 'DEMO_STORAGE_FULL', 'full'));
  });
  render(page.view());
  await ready();
  select(file());
  add();
  await toastAnnouncer('error').findByText(messages.DEMO_STORAGE_FULL);
  expect(page.rows()).toHaveLength(1);
  expect(toastAnnouncer('success').queryByText(t.created)).toBeNull();
  expect(screen.getByTestId('dirty').textContent).toBe('true');
  expect(revokeUrl).not.toHaveBeenCalled();
  full = false;
  add();
  await toastAnnouncer('success').findByText(t.created);
  expect(page.mutations().map(({ path }) => path)).toEqual([
    '/uploads',
    '/items/1/attachments',
    '/items/1/attachments',
  ]);
  expect(page.mutations()[2].body).toEqual(page.mutations()[1].body);
});

test.each([
  [404, 'NOT_FOUND'],
  [409, 'CONFLICT'],
] as const)(
  'a missing or stale staged upload (%s) is uploaded again on the next attempt',
  async (status, code) => {
    let missing = true;
    const page = fixture((request) => {
      if (missing && request.method === 'POST' && request.path !== '/uploads')
        return Promise.reject(new ApiError(status, code, 'stale'));
    });
    render(page.view());
    await ready();
    select(file());
    add();
    await toastAnnouncer('error').findByText(messages[code]);
    expect(screen.getByTestId('dirty').textContent).toBe('true');
    missing = false;
    add();
    await toastAnnouncer('success').findByText(t.created);
    expect(page.mutations().map(({ path }) => path)).toEqual([
      '/uploads',
      '/items/1/attachments',
      '/uploads',
      '/items/1/attachments',
    ]);
    expect(page.mutations()[3].body).toEqual({ uploadId: 3 });
  }
);

test('replacing a file after attachment failure discards the old staged upload', async () => {
  let full = true;
  const page = fixture((request) => {
    if (full && request.method === 'POST' && request.path !== '/uploads')
      return Promise.reject(new ApiError(507, 'DEMO_STORAGE_FULL', 'full'));
  });
  render(page.view());
  await ready();
  select(file());
  add();
  await toastAnnouncer('error').findByText(messages.DEMO_STORAGE_FULL);
  select(file('replacement.pdf', 'application/pdf'));
  full = false;
  add();
  await screen.findByRole('link', { name: t.download('replacement.pdf') });
  expect(
    page.mutations().filter(({ path }) => path === '/uploads')
  ).toHaveLength(2);
  expect(page.mutations()[3].body).toEqual({ uploadId: 3 });
  expect(screen.queryByRole('img')).toBeNull();
});

test('one pending operation prevents duplicate upload clicks and displays server field errors after reenabling', async () => {
  const waiting = deferred();
  const page = fixture((request) =>
    request.path === '/uploads' ? waiting.promise : undefined
  );
  render(page.view());
  await ready();
  select(file());
  add();
  add();
  expect(page.mutations()).toHaveLength(1);
  await act(async () =>
    waiting.resolve(
      Promise.reject(
        new ApiError(422, 'VALIDATION_FAILED', 'invalid', {
          file: '파일을 다시 선택해 주세요.',
        })
      )
    )
  );
  await screen.findByText('파일을 다시 선택해 주세요.');
  expect(document.activeElement).toBe(screen.getByLabelText(t.file));
  expect(screen.getByTestId('dirty').textContent).toBe('true');
});

test('deletion asks with the file name and focuses the section after the refreshed row disappears', async () => {
  const page = fixture();
  render(page.view());
  await ready();
  const opener = screen.getByRole('button', {
    name: t.deleteLabel(attachment.name),
  });
  const dialog = () => screen.getByRole('dialog', { name: t.remove });
  fireEvent.click(opener);
  expect(within(dialog()).getByText(attachment.name)).toBeTruthy();
  expect(within(dialog()).getByText(t.size)).toBeTruthy();
  expect(within(dialog()).getByText(t.deleteConfirm)).toBeTruthy();
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  expect(document.activeElement).toBe(opener);
  expect(page.mutations()).toEqual([]);
  fireEvent.click(opener);
  fireEvent.click(
    within(dialog()).getByRole('button', { name: l.catalog.remove })
  );
  await toastAnnouncer('success').findByText(t.removed);
  await waitFor(() =>
    expect(
      screen.queryByRole('link', { name: t.download(attachment.name) })
    ).toBeNull()
  );
  expect(page.mutations()[0].path).toBe('/items/1/attachments/1');
  expect(document.activeElement).toBe(
    screen.getByRole('heading', { name: `${t.title} · ${t.subtitle}` })
  );
});

test.each([false, true])(
  'delete 507 keeps the original row and selected file and recovers focus only when needed (moved: %s)',
  async (moved) => {
    const attempt = deferred();
    const page = fixture((request) =>
      request.method === 'DELETE'
        ? attempt.promise.then(() => {
            throw new ApiError(507, 'DEMO_STORAGE_FULL', 'full');
          })
        : undefined
    );
    render(page.view());
    await ready();
    select(file());
    const opener = screen.getByRole('button', {
      name: t.deleteLabel(attachment.name),
    });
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
    await act(async () => attempt.resolve(undefined));
    await toastAnnouncer('error').findByText(messages.DEMO_STORAGE_FULL);
    expect(
      screen.getByRole('link', { name: t.download(attachment.name) })
    ).toBeTruthy();
    expect(screen.getByRole('img')).toBeTruthy();
    expect(screen.getByTestId('dirty').textContent).toBe('true');
    expect(page.rows()).toHaveLength(1);
    expect(toastAnnouncer('success').queryByText(t.removed)).toBeNull();
    expect((screen.getByLabelText(t.file) as HTMLInputElement).disabled).toBe(
      false
    );
    expect(document.activeElement).toBe(
      moved
        ? otherInput
        : screen.getByRole('heading', { level: 1, name: '항목 상세' })
    );
  }
);

test('the parent guards simultaneous item, note and attachment drafts with one Prompt', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = fixture();
  render(page.view());
  await ready();
  fireEvent.change(screen.getByLabelText('항목 변경'), {
    target: { value: '변경' },
  });
  fireEvent.change(screen.getByLabelText('메모 변경'), {
    target: { value: '변경' },
  });
  select(file());
  fireEvent.click(screen.getByText('다른 화면으로'));
  expect(screen.queryByRole('heading', { name: '다른 화면' })).toBeNull();
  expect(unload()).toBe(true);
  expect(screen.getByRole('img')).toBeTruthy();
  add();
  await toastAnnouncer('success').findByText(t.created);
  expect(screen.getByTestId('dirty').textContent).toBe('false');
  expect(unload()).toBe(true);
  fireEvent.change(screen.getByLabelText('항목 변경'), {
    target: { value: '' },
  });
  expect(unload()).toBe(true);
  fireEvent.change(screen.getByLabelText('메모 변경'), {
    target: { value: '' },
  });
  expect(unload()).toBe(false);
});

test('reset clears and revokes the file and ignores a late upload before attachment creation', async () => {
  const waiting = deferred();
  let finish!: () => unknown;
  const page = fixture((request, next) => {
    if (request.path === '/uploads') {
      finish = next;
      return waiting.promise;
    }
  });
  const rendered = render(page.view());
  await ready();
  select(file());
  add();
  rendered.rerender(page.view({ paused: true }));
  expect(screen.getByTestId('dirty').textContent).toBe('false');
  expect(revokeUrl).toHaveBeenCalledWith('blob:preview-1');
  await act(async () => waiting.resolve(finish()));
  expect(page.mutations().map(({ path }) => path)).toEqual(['/uploads']);
  rendered.rerender(page.view());
  await ready();
  expect(screen.queryByRole('img')).toBeNull();
  expect(toastAnnouncer('success').queryByText(t.created)).toBeNull();
});

test.each(['item', 'account', 'api'] as const)(
  'a late upload cannot attach after the %s changes',
  async (change) => {
    const waiting = deferred();
    let finish!: () => unknown;
    const page = fixture((request, next) => {
      if (request.path === '/uploads') {
        finish = next;
        return waiting.promise;
      }
    });
    const other = fixture();
    const rendered = render(page.view());
    await ready();
    select(file());
    add();
    rendered.rerender(
      page.view(
        change === 'item'
          ? { itemId: 2 }
          : change === 'account'
          ? { account: { ...user, id: 2 } }
          : { api: other.api }
      )
    );
    await ready();
    await act(async () => waiting.resolve(finish()));
    expect(page.mutations().map(({ path }) => path)).toEqual(['/uploads']);
    expect(other.mutations()).toEqual([]);
    expect(screen.getByTestId('dirty').textContent).toBe('false');
    expect(screen.queryByRole('img')).toBeNull();
    expect(toastAnnouncer('success').queryByText(t.created)).toBeNull();
    expect(revokeUrl).toHaveBeenCalledWith('blob:preview-1');
  }
);

test('a late attachment completion cannot show success after reset', async () => {
  const waiting = deferred();
  const page = fixture((request) =>
    request.method === 'POST' && request.path !== '/uploads'
      ? waiting.promise
      : undefined
  );
  const rendered = render(page.view());
  await ready();
  select(file());
  add();
  await waitFor(() => expect(page.mutations()).toHaveLength(2));
  rendered.rerender(page.view({ paused: true }));
  await act(async () => waiting.resolve({ data: attachment }));
  expect(toastAnnouncer('success').queryByText(t.created)).toBeNull();
  expect(screen.getByTestId('dirty').textContent).toBe('false');
  expect(revokeUrl).toHaveBeenCalledWith('blob:preview-1');
});

test('unmount releases the preview and dirty owner and ignores the late upload', async () => {
  const waiting = deferred();
  let finish!: () => unknown;
  const page = fixture((request, next) => {
    if (request.path === '/uploads') {
      finish = next;
      return waiting.promise;
    }
  });
  const rendered = render(page.view());
  await ready();
  select(file());
  add();
  expect(unload()).toBe(true);
  rendered.unmount();
  expect(unload()).toBe(false);
  await act(async () => waiting.resolve(finish()));
  expect(page.mutations().map(({ path }) => path)).toEqual(['/uploads']);
  expect(revokeUrl).toHaveBeenCalledWith('blob:preview-1');
});
