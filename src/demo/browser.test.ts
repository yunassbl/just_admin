import { vi } from 'vitest';
import type { Mock, MockedFunction } from 'vitest';
import { http } from 'msw';
import { setupWorker } from 'msw/browser';
import { createDemoApi } from './api';
import type { DemoDatabase } from './db';
import { startDemoWorker } from './browser';
import { installUnsavedChangesGuard } from '../shared/routing/unsavedChanges';

vi.mock('msw', () => ({
  delay: vi.fn(),
  http: { all: vi.fn((path, handler) => ({ path, handler })) },
  HttpResponse: class {
    body: unknown;
    init: unknown;
    constructor(body: unknown, init: unknown) {
      this.body = body;
      this.init = init;
    }
    static json() {
      return undefined;
    }
  },
}));
vi.mock('msw/browser', () => ({ setupWorker: vi.fn() }));
vi.mock('./api', () => ({
  createDemoApi: vi.fn(() => ({
    handle: vi
      .fn()
      .mockResolvedValue({ status: 201, body: { data: { id: 1 } } }),
  })),
}));

const setup = setupWorker as MockedFunction<typeof setupWorker>;
const workerClosed = vi.fn();

afterEach(() => {
  window.removeEventListener('beforeunload', workerClosed);
  vi.clearAllMocks();
});

test.each(['', '/just_admin'])(
  'installs the guard before worker construction/start and keeps clean unload unchanged (%j)',
  async (publicUrl) => {
    const start = vi.fn().mockResolvedValue(undefined);
    const worker = { start } as unknown as ReturnType<typeof setupWorker>;
    setup.mockImplementation(() => {
      // Register at construction time to catch a guard installed only after setupWorker().
      window.addEventListener('beforeunload', workerClosed);
      return worker;
    });
    const result = await startDemoWorker({} as DemoDatabase, publicUrl);
    expect(result.worker).toBe(worker);
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceWorker: {
          url: `${publicUrl}/mockServiceWorker.js`,
          options: { scope: `${publicUrl}/` },
        },
      })
    );

    const release = installUnsavedChangesGuard(window).retain();
    try {
      const cancelled = new Event('beforeunload', { cancelable: true });
      expect(window.dispatchEvent(cancelled)).toBe(false);
      expect(cancelled.defaultPrevented).toBe(true);
      expect(workerClosed).not.toHaveBeenCalled();
    } finally {
      release();
    }
    expect(
      window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    ).toBe(true);
    expect(workerClosed).toHaveBeenCalledTimes(1);
  }
);

test('propagates worker startup failure and does not block a clean retry/reload', async () => {
  const failure = new Error('Worker startup failed');
  setup.mockImplementation(
    () =>
      ({ start: vi.fn().mockRejectedValue(failure) } as unknown as ReturnType<
        typeof setupWorker
      >)
  );
  await expect(startDemoWorker({} as DemoDatabase, '')).rejects.toBe(failure);
  const event = new Event('beforeunload', { cancelable: true });
  expect(window.dispatchEvent(event)).toBe(true);
  expect(event.defaultPrevented).toBe(false);
});

function requestFixture(contentType: string, text = '') {
  return {
    url: 'http://localhost/api/uploads',
    method: 'POST',
    headers: {
      get: (key: string) =>
        key === 'Content-Type'
          ? contentType
          : key === 'Authorization'
          ? 'Bearer upload-session'
          : null,
    },
    text: vi.fn().mockResolvedValue(text),
    formData: vi.fn(),
  };
}

async function uploadResolver() {
  (createDemoApi as Mock).mockReturnValue({
    handle: vi
      .fn()
      .mockResolvedValue({ status: 201, body: { data: { id: 1 } } }),
  });
  setup.mockReturnValue({
    start: vi.fn().mockResolvedValue(undefined),
  } as unknown as ReturnType<typeof setupWorker>);
  await startDemoWorker({} as DemoDatabase, '');
  const resolve = (http.all as Mock).mock.calls[0][1] as (args: {
    request: Request;
  }) => Promise<unknown>;
  const handle = (createDemoApi as Mock).mock.results[0].value.handle as Mock;
  return { resolve, handle };
}

test('passes multipart as a lazy callback while preserving method, auth, and path', async () => {
  const { resolve, handle } = await uploadResolver();
  const request = requestFixture('multipart/form-data; boundary=example');
  const form = new FormData();
  form.append('purpose', 'item-attachment');
  request.formData.mockResolvedValue(form);
  await resolve({ request: request as unknown as Request });
  expect(request.text).not.toHaveBeenCalled();
  expect(request.formData).not.toHaveBeenCalled();
  expect(handle).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'POST',
      path: '/uploads',
      auth: 'Bearer upload-session',
      body: undefined,
      upload: expect.any(Function),
    })
  );
  const input = await handle.mock.calls[0][0].upload();
  expect(input).toMatchObject({
    purpose: 'item-attachment',
    fields: { file: expect.any(String) },
  });
  expect(request.formData).toHaveBeenCalledTimes(1);
});

test('keeps JSON metadata in the JSON branch without inventing an upload file', async () => {
  const { resolve, handle } = await uploadResolver();
  const metadata = {
    purpose: 'item-attachment',
    name: 'metadata.png',
    size: 8,
  };
  const request = requestFixture('application/json', JSON.stringify(metadata));
  await resolve({ request: request as unknown as Request });
  expect(request.text).toHaveBeenCalledTimes(1);
  expect(request.formData).not.toHaveBeenCalled();
  expect(handle.mock.calls[0][0].body).toEqual(metadata);
  expect(handle.mock.calls[0][0]).not.toHaveProperty('upload');
});

test('defers a broken multipart boundary to API validation rather than bypassing auth', async () => {
  const { resolve, handle } = await uploadResolver();
  const request = requestFixture('multipart/form-data');
  request.formData.mockRejectedValue(new TypeError('Missing boundary'));
  await resolve({ request: request as unknown as Request });
  expect(handle).toHaveBeenCalledTimes(1);
  expect(request.formData).not.toHaveBeenCalled();
  await expect(handle.mock.calls[0][0].upload()).resolves.toMatchObject({
    fields: { file: expect.any(String) },
  });
});

test.each(['', '/just_admin'])(
  'returns CSV bytes directly with download headers under %j',
  async (publicUrl) => {
    const csv = '\uFEFF코드,이름\r\nITEM-1,"한,글"\r\n';
    const handle = vi.fn().mockResolvedValue({
      status: 200,
      body: csv,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="items.csv"',
      },
    });
    (createDemoApi as Mock).mockReturnValue({ handle });
    setup.mockReturnValue({
      start: vi.fn().mockResolvedValue(undefined),
    } as unknown as ReturnType<typeof setupWorker>);
    await startDemoWorker({} as DemoDatabase, publicUrl);
    const resolve = (http.all as Mock).mock.calls[0][1];
    const request = {
      url: `http://localhost${publicUrl}/api/exports/1/file`,
      method: 'GET',
      headers: { get: () => null },
    };
    const result = await resolve({ request });
    expect(result).toMatchObject({
      body: csv,
      init: {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="items.csv"',
        },
      },
    });
    expect(handle.mock.calls[0][0].path).toBe('/exports/1/file');
  }
);
