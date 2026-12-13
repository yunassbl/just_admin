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
import { Link, Route, Routes, useLocation } from 'react-router';
import { TestRouter } from '../../test/TestRouter';
import { ApiError, PublicApiClient } from '../../api/client';
import type { Post, PostInput, SessionUser, Upload } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { messages } from '../../config/messages';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { toastAnnouncer } from '../../test/toastAnnouncer';
import { PostEditorPage } from './PostEditorPage';
import {
  localDateTime,
  localDateTimeToIso,
  postListReturn,
  validatePostDraft,
  postDraft,
} from './postForm';
import { postLabels as t } from './postLabels';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '최고관리자 예시',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};
const existing: Post = {
  id: 1,
  title: '기존 게시물',
  type: 'text',
  body: '기존 본문',
  imageUploadId: null,
  imageUrl: null,
  linkUrl: 'https://example.com/old',
  startAt: '2026-11-01T00:00:00.000Z',
  endAt: '2026-12-01T00:00:00.000Z',
  isActive: true,
  state: 'live',
  createdBy: { id: 1, name: user.name },
  createdAt: '2026-11-01T00:00:00.000Z',
};
const imagePost: Post = {
  ...existing,
  type: 'image',
  body: '',
  imageUploadId: 10,
  imageUrl: 'data:image/png;base64,aW1hZ2U=',
};
interface Request {
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  body?: unknown;
}
function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<unknown>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function Location() {
  const location = useLocation();
  return (
    <output data-testid="location">
      {location.pathname + location.search}
    </output>
  );
}
function Host({
  api,
  edit = false,
  account = user,
  paused = false,
  path,
}: {
  api: PublicApiClient;
  edit?: boolean;
  account?: SessionUser;
  paused?: boolean;
  path?: string;
}) {
  return (
    <TestRouter
      initialEntries={[path ?? (edit ? '/posts/1/edit' : '/posts/new')]}
      toasts
    >
      <ReadPauseContext.Provider value={paused}>
        <Location />
        <Link to="/away">다른 화면으로</Link>
        <Routes>
          <Route
            path="/posts/new/*"
            element={<PostEditorPage api={api} user={account} />}
          />
          <Route
            path="/posts/:id/edit/*"
            element={<PostEditorPage api={api} user={account} edit />}
          />
          <Route path="/posts/*" element={<h1>게시물 목록 결과</h1>} />
          <Route path="*" element={<h1>다른 화면</h1>} />
        </Routes>
      </ReadPauseContext.Provider>
    </TestRouter>
  );
}
function fixture(
  initial = existing,
  override?: (request: Request, next: () => unknown) => unknown
) {
  let post = { ...initial };
  let nextId = 20;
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
      if (method === 'GET') return { data: { ...post } };
      if (path === '/uploads') {
        const form = body as FormData;
        const file = form.get('file') as File;
        const upload: Upload = {
          id: nextId++,
          name: file.name,
          mimeType: file.type,
          size: file.size,
          purpose: 'post-image',
          ownerId: user.id,
          url: `data:${file.type};base64,bmV3`,
          createdAt: existing.createdAt,
        };
        uploads.set(upload.id, upload);
        return { data: upload };
      }
      const values = body as PostInput;
      const upload = values.imageUploadId && uploads.get(values.imageUploadId);
      post = {
        ...post,
        ...values,
        imageUrl: upload ? upload.url : post.imageUrl,
      };
      return { data: { ...post } };
    };
    return override?.(request, next) ?? next();
  };
  const api = {
    get: vi.fn((path: string) => execute('GET', path)),
    post: vi.fn((path: string, body?: unknown) => execute('POST', path, body)),
    patch: vi.fn((path: string, body?: unknown) =>
      execute('PATCH', path, body)
    ),
  } as unknown as PublicApiClient;
  const view = (
    props: Omit<Parameters<typeof Host>[0], 'api'> & {
      api?: PublicApiClient;
    } = {}
  ) => <Host api={api} {...props} />;
  return {
    api,
    view,
    requests,
    post: () => post,
    mutations: () => requests.filter(({ method }) => method !== 'GET'),
  };
}
function field(label: string) {
  return screen.getByLabelText(new RegExp(`^${label}`)) as HTMLInputElement;
}
function change(label: string, value: string) {
  fireEvent.change(field(label), { target: { value } });
}
function fill() {
  change(t.title, '새 게시물');
  change(t.body, '새 본문');
  change(t.startAt, '2026-11-15T09:00');
  change(t.endAt, '2026-11-16T18:30');
}
function select(name = '새 이미지.png', type = 'image/png', size = 100) {
  const file = new File([new Uint8Array(size)], name, { type });
  fireEvent.change(field(t.image), { target: { files: [file] } });
  return file;
}
function save() {
  fireEvent.click(screen.getByRole('button', { name: l.save }));
}
async function ready() {
  await waitFor(() => expect(field(t.title).disabled).toBe(false));
}
function unload() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
let createUrl: Mock, revokeUrl: Mock, errors: MockInstance;
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
beforeEach(() => {
  createUrl = vi.fn(() => `blob:post-preview-${createUrl.mock.calls.length}`);
  revokeUrl = vi.fn();
  URL.createObjectURL = createUrl;
  URL.revokeObjectURL = revokeUrl;
  vi.spyOn(window, 'confirm').mockReturnValue(false);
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

test.each([false, true])(
  'manager cannot read or use the editor (edit=%s)',
  (edit) => {
    const page = fixture();
    render(page.view({ edit, account: { ...user, role: 'manager' } }));
    expect(screen.getByText(l.forbidden).getAttribute('role')).toBe('alert');
    expect(screen.queryByRole('button', { name: l.save })).toBeNull();
    expect(page.requests).toEqual([]);
  }
);

test('validates fields in visible order and rejects unsafe links before writes', () => {
  const page = fixture();
  render(page.view());
  save();
  expect(document.activeElement).toBe(field(t.title));
  fill();
  change(t.endAt, '2026-11-15T09:00');
  save();
  expect(document.activeElement).toBe(field(t.endAt));
  change(t.endAt, '2026-11-16T18:30');
  // eslint-disable-next-line no-script-url -- Intentional rejected-input regression fixture.
  change(t.linkUrl, 'javascript:alert(1)');
  save();
  expect(screen.getByText('https 주소를 입력해 주세요.')).toBeTruthy();
  expect(document.activeElement).toBe(field(t.linkUrl));
  expect(field(t.linkUrl).getAttribute('aria-invalid')).toBe('true');
  expect(page.mutations()).toEqual([]);
});

test('local date display uses minutes while decoding preserves explicit fractional precision', () => {
  const local = new Date(2026, 10, 15, 9, 31, 12, 345);
  expect(localDateTime(local.toISOString())).toBe('2026-11-15T09:31');
  expect(localDateTimeToIso('2026-11-15T09:31:12.345')).toBe(
    local.toISOString()
  );
  expect(localDateTimeToIso('2026-02-30T09:00')).toBeNull();
  expect(localDateTimeToIso('2026-02-29T09:00')).toBeNull();
  expect(localDateTimeToIso('2028-02-29T09:00')).toBe(
    new Date(2028, 1, 29, 9).toISOString()
  );
  expect(localDateTimeToIso('2026-11-15T24:00')).toBeNull();
  expect(localDateTimeToIso('2026-11-15')).toBeNull();
  const draft = { ...postDraft(), title: '제목', body: 'x'.repeat(501) };
  expect(validatePostDraft(draft, null).fields.body).toBeTruthy();
});

test('minute-only editing preserves untouched stored seconds and milliseconds', () => {
  const record = {
    ...existing,
    startAt: '2026-11-15T03:31:12.345Z',
    endAt: '2026-11-15T04:32:45.678Z',
  };
  const draft = postDraft(record);
  expect(draft.startAt).toMatch(/T\d{2}:\d{2}$/);
  expect(draft.endAt).toMatch(/T\d{2}:\d{2}$/);
  const checked = validatePostDraft(
    { ...draft, title: '제목만 변경' },
    null,
    record
  );
  expect(checked.value?.startAt).toBe(record.startAt);
  expect(checked.value?.endAt).toBe(record.endAt);
});

test('creates text with UTC times and returns to the filtered list after releasing its guard', async () => {
  const page = fixture();
  render(
    page.view({ path: '/posts/new?from=%2Fposts%3Fstate%3Dpaused%26page%3D2' })
  );
  const publish = screen.getByRole('group', {
    name: t.isActive,
    description: t.publishHint,
  });
  expect(
    within(publish).getByRole('radio', { name: t.publish, checked: true })
  ).toBeTruthy();
  fill();
  change(t.linkUrl, 'https://example.com/new');
  expect(unload()).toBe(true);
  fireEvent.click(screen.getByText('다른 화면으로'));
  expect(window.confirm).toHaveBeenCalledTimes(1);
  save();
  await screen.findByRole('heading', { name: '게시물 목록 결과' });
  expect(screen.getByTestId('location').textContent).toBe(
    '/posts?state=paused&page=2'
  );
  expect(page.mutations()).toHaveLength(1);
  expect(page.mutations()[0].body).toEqual({
    title: '새 게시물',
    type: 'text',
    body: '새 본문',
    imageUploadId: null,
    linkUrl: 'https://example.com/new',
    startAt: new Date(2026, 10, 15, 9).toISOString(),
    endAt: new Date(2026, 10, 16, 18, 30).toISOString(),
    isActive: true,
  });
  expect(window.confirm).toHaveBeenCalledTimes(1);
  expect(unload()).toBe(false);
});

test.each([
  ['image.png', 'image/png', 500_000],
  ['image.jpg', 'image/jpeg', 100],
  ['image.webp', 'image/webp', 100],
] as const)(
  'creates %s through one multipart upload and only its returned id',
  async (name, type, size) => {
    const page = fixture();
    render(page.view());
    fill();
    change(t.type, 'image');
    const file = select(name, type, size);
    save();
    await screen.findByRole('heading', { name: '게시물 목록 결과' });
    const mutations = page.mutations();
    expect(mutations.map(({ path }) => path)).toEqual(['/uploads', '/posts']);
    const form = mutations[0].body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('file')).toBe(file);
    expect(form.get('purpose')).toBe('post-image');
    expect(Array.from(form.keys())).toEqual(['file', 'purpose']);
    expect((mutations[1].body as PostInput).imageUploadId).toBe(20);
    expect((mutations[1].body as PostInput).body).toBe('');
    expect(createUrl).toHaveBeenCalledTimes(1);
    expect(revokeUrl).toHaveBeenCalledWith('blob:post-preview-1');
  }
);

test('missing, unsupported and over-limit image files never reach the API', () => {
  const page = fixture();
  render(page.view());
  fill();
  change(t.type, 'image');
  save();
  expect(document.activeElement).toBe(field(t.image));
  select('document.pdf', 'application/pdf');
  save();
  expect(screen.getByText('지원하지 않는 파일 형식입니다.')).toBeTruthy();
  select('large.png', 'image/png', 500_001);
  save();
  expect(screen.getByText('파일의 허용 크기를 초과했습니다.')).toBeTruthy();
  expect(screen.getByText(/500 KB \(500,001 B\)/)).toBeTruthy();
  expect(field(t.image).getAttribute('aria-describedby')).toBe(
    'post-imageUploadId-error post-image-selection'
  );
  expect(page.mutations()).toEqual([]);
  expect(createUrl).not.toHaveBeenCalled();
});

test('editing locks type, retains an existing image without reupload, then refetches and focuses save', async () => {
  const page = fixture(imagePost);
  render(page.view({ edit: true, account: { ...user, role: 'admin' } }));
  await ready();
  expect(field(t.type).disabled).toBe(true);
  expect(screen.getByRole('img').getAttribute('src')).toBe(imagePost.imageUrl);
  expect(createUrl).not.toHaveBeenCalled();
  change(t.title, '수정한 제목');
  save();
  await toastAnnouncer('success').findByText(t.saved);
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: l.save })
    )
  );
  expect(page.requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
    'GET /posts/1',
    'PATCH /posts/1',
    'GET /posts/1',
  ]);
  expect((page.mutations()[0].body as PostInput).imageUploadId).toBe(10);
  expect(field(t.title).value).toBe('수정한 제목');
  expect(unload()).toBe(false);
});

test('a title-only edit preserves both original UTC times during a repeated local clock hour', async () => {
  const post = {
    ...existing,
    startAt: '2026-11-01T06:15:00.000Z',
    endAt: '2026-11-01T06:45:00.000Z',
  };
  const page = fixture(post);
  render(page.view({ edit: true }));
  await ready();
  change(t.title, '게시 시각을 유지할 제목');
  save();
  await toastAnnouncer('success').findByText(t.saved);
  const body = page.mutations()[0].body as PostInput;
  expect(body.startAt).toBe(post.startAt);
  expect(body.endAt).toBe(post.endAt);
  expect(page.post().startAt).toBe(post.startAt);
  expect(page.post().endAt).toBe(post.endAt);
});

test('editing either date converts that field while independently preserving the untouched UTC instant', () => {
  const post = {
    ...existing,
    startAt: '2026-11-01T06:15:00.000Z',
    endAt: '2026-11-01T06:45:00.000Z',
  };
  const changedEnd = validatePostDraft(
    { ...postDraft(post), endAt: localDateTime('2026-11-01T07:00:00.000Z') },
    null,
    post
  );
  expect(changedEnd.value?.startAt).toBe(post.startAt);
  expect(changedEnd.value?.endAt).toBe('2026-11-01T07:00:00.000Z');
  const changedStart = validatePostDraft(
    { ...postDraft(post), startAt: localDateTime('2026-11-01T05:00:00.000Z') },
    null,
    post
  );
  expect(changedStart.value?.startAt).toBe('2026-11-01T05:00:00.000Z');
  expect(changedStart.value?.endAt).toBe(post.endAt);
});

test('selected previews are created once and revoked on replacement, cancellation and unmount', async () => {
  const page = fixture(imagePost);
  const rendered = render(page.view({ edit: true }));
  await ready();
  select();
  change(t.title, '미리보기 유지');
  rendered.rerender(page.view({ edit: true }));
  expect(createUrl).toHaveBeenCalledTimes(1);
  expect(revokeUrl).not.toHaveBeenCalled();
  select('next.webp', 'image/webp');
  expect(revokeUrl).toHaveBeenCalledWith('blob:post-preview-1');
  fireEvent.click(screen.getByRole('button', { name: t.clearImage }));
  expect(revokeUrl).toHaveBeenCalledWith('blob:post-preview-2');
  expect(screen.getByRole('img').getAttribute('src')).toBe(imagePost.imageUrl);
  select('last.png');
  rendered.unmount();
  expect(revokeUrl).toHaveBeenCalledWith('blob:post-preview-3');
  expect(unload()).toBe(false);
});

test('upload quota failure keeps inputs and retries the selected file without false success', async () => {
  let full = true;
  const page = fixture(existing, ({ path }) =>
    path === '/uploads' && full
      ? Promise.reject(new ApiError(507, 'DEMO_STORAGE_FULL', 'full'))
      : undefined
  );
  render(page.view());
  fill();
  change(t.type, 'image');
  const file = select();
  save();
  await toastAnnouncer('error').findByText(messages.DEMO_STORAGE_FULL);
  expect(field(t.title).value).toBe('새 게시물');
  expect(screen.getByRole('img').getAttribute('src')).toBe(
    'blob:post-preview-1'
  );
  expect(unload()).toBe(true);
  expect(page.mutations().map(({ path }) => path)).toEqual(['/uploads']);
  expect(document.activeElement).toBe(
    screen.getByRole('heading', { name: t.createTitle })
  );
  full = false;
  save();
  await screen.findByRole('heading', { name: '게시물 목록 결과' });
  expect((page.mutations()[1].body as FormData).get('file')).toBe(file);
});

test('post quota failure preserves the old image, draft and staged upload and retries only the patch', async () => {
  let full = true;
  const page = fixture(imagePost, ({ method }) =>
    method === 'PATCH' && full
      ? Promise.reject(new ApiError(507, 'DEMO_STORAGE_FULL', 'full'))
      : undefined
  );
  render(page.view({ edit: true }));
  await ready();
  change(t.title, '유지할 변경');
  select();
  save();
  await toastAnnouncer('error').findByText(messages.DEMO_STORAGE_FULL);
  expect(page.post().imageUrl).toBe(imagePost.imageUrl);
  expect(page.post().imageUploadId).toBe(10);
  expect(field(t.title).value).toBe('유지할 변경');
  expect(screen.getByRole('img').getAttribute('src')).toBe(
    'blob:post-preview-1'
  );
  expect(revokeUrl).not.toHaveBeenCalled();
  expect(unload()).toBe(true);
  full = false;
  save();
  await toastAnnouncer('success').findByText(t.saved);
  await ready();
  expect(page.mutations().map(({ path }) => path)).toEqual([
    '/uploads',
    '/posts/1',
    '/posts/1',
  ]);
  expect(page.mutations()[2].body).toEqual(page.mutations()[1].body);
  expect(revokeUrl).toHaveBeenCalledWith('blob:post-preview-1');
  expect(unload()).toBe(false);
});

test.each([
  [404, 'NOT_FOUND'],
  [409, 'CONFLICT'],
] as const)(
  'a stale staged upload (%s) is reuploaded on the next save',
  async (status, code) => {
    let stale = true;
    const page = fixture(imagePost, ({ method }) =>
      method === 'PATCH' && stale
        ? Promise.reject(new ApiError(status, code, 'stale'))
        : undefined
    );
    render(page.view({ edit: true }));
    await ready();
    select();
    save();
    await toastAnnouncer('error').findByText(messages[code]);
    stale = false;
    save();
    await toastAnnouncer('success').findByText(t.saved);
    expect(page.mutations().map(({ path }) => path)).toEqual([
      '/uploads',
      '/posts/1',
      '/uploads',
      '/posts/1',
    ]);
    expect((page.mutations()[3].body as PostInput).imageUploadId).toBe(21);
  }
);

test('one pending operation disables fields and duplicate saves, then focuses server field errors after enabling', async () => {
  const waiting = deferred();
  const page = fixture(existing, ({ method }) =>
    method === 'PATCH' ? waiting.promise : undefined
  );
  render(page.view({ edit: true }));
  await ready();
  change(t.title, '검증할 변경');
  save();
  save();
  expect(field(t.title).disabled).toBe(true);
  expect(page.mutations()).toHaveLength(1);
  await act(async () =>
    waiting.reject(
      new ApiError(422, 'VALIDATION_FAILED', 'invalid', { title: '제목 확인' })
    )
  );
  await screen.findByText('제목 확인');
  expect(field(t.title).disabled).toBe(false);
  expect(document.activeElement).toBe(field(t.title));
  expect(field(t.title).value).toBe('검증할 변경');
});

test('editing a paused post keeps its publish choice and focuses the selected radio on a field error', async () => {
  const page = fixture(
    { ...existing, isActive: false, state: 'paused' },
    ({ method }) =>
      method === 'PATCH'
        ? Promise.reject(
            new ApiError(422, 'VALIDATION_FAILED', 'invalid', {
              isActive: t.publishRequired,
            })
          )
        : undefined
  );
  render(page.view({ edit: true }));
  await ready();
  const publish = within(screen.getByRole('group', { name: t.isActive }));
  expect(
    publish.getByRole('radio', { name: t.states.paused, checked: true })
  ).toBeTruthy();
  const active = publish.getByRole('radio', { name: t.publish });
  fireEvent.click(active);
  expect(unload()).toBe(true);
  save();
  await screen.findByText(t.publishRequired);
  expect(document.activeElement).toBe(active);
  expect(page.mutations()).toHaveLength(1);
  expect(page.mutations()[0].body).toMatchObject({ isActive: true });
});

test('reset discards the file, invalidates its pending upload, refetches and keeps the edit URL', async () => {
  const waiting = deferred();
  let finish!: () => unknown;
  const page = fixture(imagePost, ({ path }, next) => {
    if (path === '/uploads') {
      finish = next;
      return waiting.promise;
    }
  });
  const rendered = render(page.view({ edit: true }));
  await ready();
  change(t.title, '초기화할 변경');
  select();
  save();
  rendered.rerender(page.view({ edit: true, paused: true }));
  expect(unload()).toBe(false);
  expect(revokeUrl).toHaveBeenCalledWith('blob:post-preview-1');
  await act(async () => waiting.resolve(finish()));
  expect(page.mutations().map(({ path }) => path)).toEqual(['/uploads']);
  rendered.rerender(page.view({ edit: true }));
  await ready();
  expect(field(t.title).value).toBe(imagePost.title);
  expect(screen.getByRole('img').getAttribute('src')).toBe(imagePost.imageUrl);
  expect(screen.getByTestId('location').textContent).toBe('/posts/1/edit');
  expect(page.requests.filter(({ method }) => method === 'GET')).toHaveLength(
    2
  );
});

test.each(['account', 'api', 'unmount'] as const)(
  'a late upload cannot save after %s changes',
  async (changeScope) => {
    const waiting = deferred();
    let finish!: () => unknown;
    const page = fixture(existing, ({ path }, next) => {
      if (path === '/uploads') {
        finish = next;
        return waiting.promise;
      }
    });
    const other = fixture();
    const rendered = render(page.view());
    fill();
    change(t.type, 'image');
    select();
    save();
    if (changeScope === 'unmount') rendered.unmount();
    else
      rendered.rerender(
        page.view(
          changeScope === 'account'
            ? { account: { ...user, id: 2 } }
            : { api: other.api }
        )
      );
    await act(async () => waiting.resolve(finish()));
    expect(page.mutations().map(({ path }) => path)).toEqual(['/uploads']);
    expect(other.mutations()).toEqual([]);
    expect(revokeUrl).toHaveBeenCalledWith('blob:post-preview-1');
    expect(unload()).toBe(false);
  }
);

test('a late patch after reset cannot announce obsolete success', async () => {
  const waiting = deferred();
  const page = fixture(existing, ({ method }) =>
    method === 'PATCH' ? waiting.promise : undefined
  );
  const rendered = render(page.view({ edit: true }));
  await ready();
  change(t.title, '오래된 변경');
  save();
  rendered.rerender(page.view({ edit: true, paused: true }));
  await act(async () =>
    waiting.resolve({ data: { ...existing, title: '오래된 변경' } })
  );
  rendered.rerender(page.view({ edit: true }));
  await ready();
  expect(field(t.title).value).toBe(existing.title);
  expect(screen.queryByText(t.saved)).toBeNull();
});

test.each([
  '/posts/1/edit',
  '//example.com',
  '/posts#unsafe',
  '/posts?x=\\outside',
  '/items',
  null,
])('return location %s is restricted to the post list', (value) => {
  expect(postListReturn(value)).toBe('/posts');
});
