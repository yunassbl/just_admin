import { delay, http, HttpResponse } from 'msw';
import { setupWorker } from 'msw/browser';
import { createDemoApi } from './api';
import type { DemoDatabase } from './db';
import { demoPaths } from '../config/app';
import { installUnsavedChangesGuard } from '../shared/routing/unsavedChanges';
import { readDemoMultipart } from './multipart';

export async function startDemoWorker(db: DemoDatabase, publicUrl: string) {
  installUnsavedChangesGuard();
  const paths = demoPaths(publicUrl, window.location.origin);
  const api = createDemoApi(db);
  const apiPath = new URL(paths.apiBaseUrl).pathname;
  const resolve = async ({ request }: { request: Request }) => {
    const url = new URL(request.url);
    let body: unknown;
    const multipart = /^multipart\/form-data(?:\s*;|\s*$)/i.test(
      request.headers.get('Content-Type') ?? ''
    );
    if (!['GET', 'HEAD'].includes(request.method) && !multipart) {
      const text = await request.text();
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          return HttpResponse.json(
            {
              error: {
                code: 'VALIDATION_FAILED',
                message: 'JSON 요청 형식을 확인해 주세요.',
              },
            },
            { status: 422 }
          );
        }
      }
    }
    const response = await api.handle({
      method: request.method,
      path: url.pathname.slice(apiPath.length) || '/',
      query: url.searchParams,
      body,
      ...(multipart ? { upload: () => readDemoMultipart(request) } : {}),
      auth: request.headers.get('Authorization') ?? undefined,
    });
    await delay(180);
    const headers = response.headers ?? { 'Content-Type': 'application/json' };
    const csv = /^text\/csv(?:\s*;|\s*$)/i.test(headers['Content-Type'] ?? '');
    return new HttpResponse(
      response.status === 204
        ? null
        : csv
        ? String(response.body ?? '')
        : JSON.stringify(response.body),
      {
        status: response.status,
        headers: response.status === 204 ? {} : headers,
      }
    );
  };
  const worker = setupWorker(
    http.all(`${paths.apiBaseUrl}/*`, resolve),
    http.all(paths.apiBaseUrl, resolve)
  );
  await worker.start({
    serviceWorker: {
      url: paths.workerUrl,
      options: { scope: paths.workerScope },
    },
    onUnhandledRequest(request, print) {
      const url = new URL(request.url);
      const staticFile = /\.(?:js|css|json|svg|png|ico|woff2?)(?:$)/i.test(
        url.pathname
      );
      if (
        url.origin !== window.location.origin ||
        (!request.destination && !staticFile) ||
        url.pathname.startsWith(`${apiPath}/`)
      )
        print.error();
    },
  });
  return { worker, paths };
}
