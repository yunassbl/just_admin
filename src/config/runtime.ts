import { demoPaths } from './app';

export type AppMode = 'demo' | 'api';
export type RouterMode = 'hash' | 'browser';

export interface RuntimeEnvironment {
  VITE_APP_MODE?: string;
  VITE_ROUTER?: string;
  VITE_API_BASE_URL?: string;
}

export interface RuntimeConfig {
  mode: AppMode;
  router: RouterMode;
  basePath: string;
  /** Pass this to BrowserRouter only; HashRouter owns its in-hash paths. */
  routerBasename: string;
  apiBaseUrl: string;
  demo: ReturnType<typeof demoPaths> | null;
}

function siteOrigin(origin: string): string {
  try {
    const url = new URL(origin);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      throw new Error();
    return url.origin;
  } catch {
    throw new Error('앱의 사이트 주소를 확인해 주세요.');
  }
}

function apiUrl(value: string | undefined, origin: string): string {
  const input = value?.trim();
  const error = () =>
    new Error(
      'VITE_API_BASE_URL은 /api 같은 사이트 경로나 http(s) 주소여야 하며, 로그인 정보·검색 조건·해시를 포함할 수 없습니다.'
    );
  if (!input) throw new Error('API 모드에는 VITE_API_BASE_URL이 필요합니다.');
  if (
    /[\\?#]/.test(input) ||
    Array.from(input).some((character) => {
      const code = character.charCodeAt(0);
      return code <= 32 || code === 127;
    }) ||
    !(/^\/(?!\/)/.test(input) || /^https?:\/\//i.test(input))
  )
    throw error();
  try {
    const url = new URL(input, `${origin}/`);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw error();
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    throw error();
  }
}

/** Resolve build-time inputs without reading browser globals. */
export function resolveRuntimeConfig(
  env: RuntimeEnvironment,
  baseUrl: string,
  origin: string
): RuntimeConfig {
  const mode = env.VITE_APP_MODE ?? 'demo';
  if (mode !== 'demo' && mode !== 'api')
    throw new Error('VITE_APP_MODE는 demo 또는 api여야 합니다.');
  const router = env.VITE_ROUTER ?? 'hash';
  if (router !== 'hash' && router !== 'browser')
    throw new Error('VITE_ROUTER는 hash 또는 browser여야 합니다.');
  const currentOrigin = siteOrigin(origin);
  const paths = demoPaths(baseUrl, currentOrigin);
  // URL.origin omits credentials, so check them before accepting the base URL.
  const publicAddress = new URL(baseUrl || '/', `${currentOrigin}/`);
  if (publicAddress.username || publicAddress.password)
    throw new Error('--base(BASE_URL)에는 로그인 정보를 포함할 수 없습니다.');
  return {
    mode,
    router,
    basePath: paths.basePath,
    routerBasename: paths.basePath.replace(/\/+$/, '') || '/',
    apiBaseUrl:
      mode === 'demo'
        ? paths.apiBaseUrl
        : apiUrl(env.VITE_API_BASE_URL, currentOrigin),
    demo: mode === 'demo' ? paths : null,
  };
}
