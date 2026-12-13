export const branding = {
  name: 'Just Admin',
  mark: 'JA',
  copyright: '© 2026 yunassbl',
} as const;

export const APP_NAME = branding.name;

export function demoPaths(publicUrl: string, origin: string) {
  const url = new URL(publicUrl || '/', `${origin}/`);
  if (url.origin !== origin || url.search || url.hash) {
    throw new Error('데모 경로는 현재 사이트의 경로여야 합니다.');
  }
  const basePath = `${url.pathname.replace(/\/+$/, '')}/`;
  return {
    basePath,
    apiBaseUrl: `${origin}${basePath}api`,
    workerUrl: `${basePath}mockServiceWorker.js`,
    workerScope: basePath,
  };
}
