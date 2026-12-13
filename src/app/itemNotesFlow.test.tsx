import { vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { PublicApiClient } from '../api/client';
import { createSessionStore } from '../auth/session';
import { labels as l } from '../config/labels';
import { createDemoApi } from '../demo/api';
import { createDemoDatabase } from '../demo/db';
import { DEMO_PASSWORD } from '../demo/seed';
import { DemoApp as App } from '../test/DemoApp';
import { confirmDemoReset } from '../test/confirmDemoReset';

beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'TextEncoder', {
    value: TextEncoder,
    configurable: true,
  });
});
let error: MockInstance, warning: MockInstance;
beforeEach(() => {
  window.location.hash = '#/items/1';
  error = vi.spyOn(console, 'error');
  warning = vi.spyOn(console, 'warn');
});
afterEach(() => {
  try {
    expect(error).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});
async function fixture() {
  let clock = Date.parse('2026-11-13T00:00:00Z');
  const saved = new Map<string, string>();
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => {
      saved.set(key, value);
    },
    removeItem: (key: string) => {
      saved.delete(key);
    },
  };
  const db = await createDemoDatabase({ storage, now: () => clock });
  const core = createDemoApi(db, { now: () => clock });
  const session = createSessionStore({ storage });
  const requests: string[] = [];
  const api = new PublicApiClient({
    baseUrl: 'http://localhost/api',
    session,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push(`${init?.method ?? 'GET'} ${url.pathname}`);
      const form = init?.body instanceof FormData ? init.body : undefined;
      const file = form?.get('file') as File | null;
      const result = await core.handle({
        method: init?.method ?? 'GET',
        path: url.pathname.slice('/api'.length),
        query: url.searchParams,
        body: !form && init?.body ? JSON.parse(String(init.body)) : undefined,
        ...(form && file
          ? {
              upload: async () => ({
                purpose: form.get('purpose'),
                file: {
                  name: file.name,
                  size: file.size,
                  mimeType: file.type,
                  arrayBuffer: () =>
                    new Promise<ArrayBuffer>((resolve, reject) => {
                      const reader = new FileReader();
                      reader.onload = () =>
                        resolve(reader.result as ArrayBuffer);
                      reader.onerror = () => reject(reader.error);
                      reader.readAsArrayBuffer(file);
                    }),
                },
              }),
            }
          : {}),
        auth: (init?.headers as Record<string, string> | undefined)
          ?.Authorization,
      });
      return {
        ok: result.status >= 200 && result.status < 300,
        status: result.status,
        json: async () => result.body,
      } as Response;
    }) as typeof fetch,
  });
  await api.signIn('super@example.com', DEMO_PASSWORD);
  const page = render(
    <App
      api={api}
      session={session}
      resetDatabase={async () => {
        clock += 1;
        await db.reset();
      }}
    />
  );
  await screen.findByRole('heading', { name: db.read().items[0].name });
  await waitFor(() =>
    expect(page.container.querySelector('.ja-item-notes textarea')).toBeTruthy()
  );
  await waitFor(() =>
    expect(
      (screen.getByLabelText('첨부 파일') as HTMLInputElement).disabled
    ).toBe(false)
  );
  return { ...page, db, api, session, requests };
}
function noteInput() {
  const field = document.querySelector<HTMLTextAreaElement>(
    '.ja-item-notes textarea'
  );
  if (!field) throw new Error('Note form missing');
  return field;
}
function typeNote(value: string) {
  fireEvent.change(noteInput(), { target: { value } });
}
function selectAttachment() {
  const file = new File(['%PDF-1.4\nattachment fixture'], '동시 첨부.pdf', {
    type: 'application/pdf',
  });
  fireEvent.change(screen.getByLabelText('첨부 파일'), {
    target: { files: [file] },
  });
  return file;
}
function editItem(name: string) {
  fireEvent.click(screen.getByRole('button', { name: l.catalog.edit }));
  fireEvent.change(screen.getByRole('textbox', { name: l.itemName }), {
    target: { value: name },
  });
}
function unloading() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

test('one leave guard combines item and note drafts and note draft survives an item save', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = await fixture();
  editItem('저장한 항목');
  typeNote('아직 저장하지 않은 메모');
  const field = noteInput();
  fireEvent.click(screen.getByRole('link', { name: /대시보드/ }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(window.location.hash).toBe('#/items/1');
  fireEvent.click(screen.getByRole('button', { name: l.save }));
  await screen.findByRole('heading', { name: '저장한 항목' });
  expect(noteInput()).toBe(field);
  expect(noteInput().value).toBe('아직 저장하지 않은 메모');
  expect(unloading()).toBe(true);
  typeNote('');
  expect(unloading()).toBe(false);
  expect(page.db.read().items[0].name).toBe('저장한 항목');
});

test('saving a note neither replaces the item draft nor clears its leave guard', async () => {
  const page = await fixture();
  editItem('저장하지 않을 항목명');
  typeNote('별도로 저장한 메모');
  fireEvent.click(screen.getByRole('button', { name: '메모 등록' }));
  await screen.findByText('별도로 저장한 메모');
  expect(
    (screen.getByRole('textbox', { name: l.itemName }) as HTMLInputElement)
      .value
  ).toBe('저장하지 않을 항목명');
  expect(unloading()).toBe(true);
  expect(
    page.db.read().notes.some((note) => note.content === '별도로 저장한 메모')
  ).toBe(true);
  expect(page.db.read().items[0].name).not.toBe('저장하지 않을 항목명');
  fireEvent.click(screen.getByRole('button', { name: l.cancel }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: l.catalog.discard })).getByRole(
      'button',
      { name: l.catalog.discard }
    )
  );
  await waitFor(() => expect(unloading()).toBe(false));
});

test('settings reset leaves both rejected drafts intact and restores the seed after confirming navigation', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = await fixture();
  editItem('초기화할 변경');
  typeNote('초기화할 메모');
  const settings = screen.getByRole('link', { name: l.settings });
  fireEvent.click(settings);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledWith(l.catalog.unsaved);
  expect(window.location.hash).toBe('#/items/1');
  expect(
    (screen.getByRole('textbox', { name: l.itemName }) as HTMLInputElement)
      .value
  ).toBe('초기화할 변경');
  expect(noteInput().value).toBe('초기화할 메모');
  expect(unloading()).toBe(true);

  confirm.mockReturnValue(true);
  fireEvent.click(settings);
  await screen.findByRole('heading', { name: l.settings });
  confirmDemoReset();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(window.location.hash).toBe('#/settings');
  await waitFor(() => expect(page.db.read().sessions).toHaveLength(1));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(page.db.read().notes).toHaveLength(24);
  expect(
    page.requests.filter((request) => request === 'POST /api/auth/login')
  ).toHaveLength(2);
  await act(() => {
    window.location.hash = '#/items/1';
  });
  await screen.findByRole('heading', { name: page.db.read().items[0].name });
  expect(noteInput().value).toBe('');
  await waitFor(() =>
    expect(
      (screen.getByLabelText('첨부 파일') as HTMLInputElement).disabled
    ).toBe(false)
  );
  expect(unloading()).toBe(false);
});

test('confirmed item deletion discards its unsaved note without a second leave confirmation and cascades stored notes', async () => {
  window.location.hash = '#/items/1?from=%2Fitems%3Fstatus%3Dactive';
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = await fixture();
  const name = page.db.read().items[0].name;
  typeNote('항목과 함께 버릴 미저장 메모');
  selectAttachment();
  fireEvent.click(screen.getByRole('button', { name: l.catalog.remove }));
  const modal = screen.getByRole('dialog', { name: l.item.deleteTitle });
  fireEvent.change(within(modal).getByLabelText(l.item.deleteName), {
    target: { value: name },
  });
  fireEvent.click(
    within(modal).getByRole('button', { name: l.catalog.remove })
  );
  await within(screen.getByRole('status')).findByText(l.item.deleted);
  expect(window.location.hash).toBe('#/items?status=active');
  expect(document.activeElement).toBe(
    screen.getByRole('heading', { name: l.items })
  );
  expect(confirm).not.toHaveBeenCalled();
  expect(page.db.read().notes.some((note) => note.itemId === 1)).toBe(false);
  expect(page.db.read().notes).toHaveLength(22);
  expect(
    page.db.read().attachments.some((attachment) => attachment.itemId === 1)
  ).toBe(false);
});

test('item, note and attachment drafts share one guard and each save retains the other drafts', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = await fixture();
  editItem('세 영역 항목 저장');
  typeNote('세 영역 메모 저장');
  const file = selectAttachment();
  const fileInput = screen.getByLabelText('첨부 파일') as HTMLInputElement;
  fireEvent.click(screen.getByRole('link', { name: /대시보드/ }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(window.location.hash).toBe('#/items/1');
  fireEvent.click(screen.getByRole('button', { name: l.save }));
  await screen.findByRole('heading', { name: '세 영역 항목 저장' });
  expect(screen.getByLabelText('첨부 파일')).toBe(fileInput);
  expect(fileInput.files?.[0]).toBe(file);
  expect(noteInput().value).toBe('세 영역 메모 저장');
  fireEvent.click(screen.getByRole('button', { name: '메모 등록' }));
  await screen.findByText('세 영역 메모 저장');
  expect(fileInput.files?.[0]).toBe(file);
  expect(unloading()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '첨부 추가' }));
  await within(screen.getByRole('status')).findByText('첨부했습니다.');
  expect(
    page.db.read().attachments.some((attachment) => {
      const upload = page.db
        .read()
        .uploads.find((entry) => entry.id === attachment.uploadId);
      return attachment.itemId === 1 && upload?.name === file.name;
    })
  ).toBe(true);
  expect(
    page.requests.filter((request) => request === 'POST /api/uploads')
  ).toHaveLength(1);
  expect(
    page.requests.filter(
      (request) => request === 'POST /api/items/1/attachments'
    )
  ).toHaveLength(1);
  await waitFor(() => expect(unloading()).toBe(false));
});

test('saving an attachment first preserves dirty item and note drafts until their separate saves release the guard', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = await fixture();
  editItem('첨부 뒤에 저장할 항목');
  typeNote('첨부 뒤에 저장할 메모');
  const itemField = screen.getByRole('textbox', {
    name: l.itemName,
  }) as HTMLInputElement;
  const noteField = noteInput();
  const file = selectAttachment();
  fireEvent.click(screen.getByRole('button', { name: '첨부 추가' }));
  await screen.findByRole('link', { name: `${file.name} 다운로드` });
  expect(screen.getByRole('textbox', { name: l.itemName })).toBe(itemField);
  expect(itemField.value).toBe('첨부 뒤에 저장할 항목');
  expect(noteInput()).toBe(noteField);
  expect(noteField.value).toBe('첨부 뒤에 저장할 메모');
  expect(page.db.read().items[0].name).not.toBe('첨부 뒤에 저장할 항목');
  expect(
    page.db
      .read()
      .notes.some((note) => note.content === '첨부 뒤에 저장할 메모')
  ).toBe(false);
  expect(unloading()).toBe(true);
  fireEvent.click(screen.getByRole('link', { name: /대시보드/ }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledWith(l.catalog.unsaved);
  expect(window.location.hash).toBe('#/items/1');
  fireEvent.click(screen.getByRole('button', { name: l.save }));
  await screen.findByRole('heading', { name: '첨부 뒤에 저장할 항목' });
  expect(noteInput()).toBe(noteField);
  expect(noteField.value).toBe('첨부 뒤에 저장할 메모');
  expect(unloading()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '메모 등록' }));
  await screen.findByText('첨부 뒤에 저장할 메모');
  expect(page.db.read().items[0].name).toBe('첨부 뒤에 저장할 항목');
  expect(
    page.db
      .read()
      .notes.some((note) => note.content === '첨부 뒤에 저장할 메모')
  ).toBe(true);
  await waitFor(() => expect(unloading()).toBe(false));
  fireEvent.click(screen.getByRole('link', { name: /대시보드/ }));
  await screen.findByRole('heading', { name: '대시보드' });
  expect(confirm).toHaveBeenCalledTimes(1);
});

test('settings reset follows the shared guard for item, note and file without a login transition', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const page = await fixture();
  editItem('초기화할 세 영역 항목');
  typeNote('초기화할 세 영역 메모');
  const file = selectAttachment();
  const settings = screen.getByRole('link', { name: l.settings });
  fireEvent.click(settings);
  expect(window.location.hash).toBe('#/items/1');
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledWith(l.catalog.unsaved);
  const itemField = screen.getByRole('textbox', {
    name: l.itemName,
  }) as HTMLInputElement;
  expect(itemField.value).toBe('초기화할 세 영역 항목');
  expect(noteInput().value).toBe('초기화할 세 영역 메모');
  expect(
    (screen.getByLabelText('첨부 파일') as HTMLInputElement).files?.[0]
  ).toBe(file);
  expect(unloading()).toBe(true);

  confirm.mockReturnValue(true);
  fireEvent.click(settings);
  await screen.findByRole('heading', { name: l.settings });
  confirmDemoReset();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(window.location.hash).toBe('#/settings');
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(page.container.querySelector('.ja-login')).toBeNull();
  expect(
    page.requests.filter((request) => request === 'POST /api/auth/login')
  ).toHaveLength(2);
  expect(page.requests.some((request) => request === 'POST /api/uploads')).toBe(
    false
  );
  await act(() => {
    window.location.hash = '#/items/1';
  });
  await screen.findByRole('heading', { name: page.db.read().items[0].name });
  expect(noteInput().value).toBe('');
  await waitFor(() =>
    expect(
      (screen.getByLabelText('첨부 파일') as HTMLInputElement).disabled
    ).toBe(false)
  );
  expect((screen.getByLabelText('첨부 파일') as HTMLInputElement).value).toBe(
    ''
  );
  expect(screen.queryByText('동시 첨부.pdf')).toBeNull();
  const { attachments, uploads } = page.db.read();
  expect(attachments).toHaveLength(2);
  expect(
    uploads.filter(({ purpose }) => purpose === 'item-attachment')
  ).toHaveLength(2);
  expect(unloading()).toBe(false);
});
