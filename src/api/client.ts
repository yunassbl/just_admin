import type { AuthTokens, DataResponse, SessionUser } from './contracts';
import type { SessionSnapshot, SessionStore } from '../auth/session';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface ClientOptions {
  baseUrl: string;
  session: SessionStore;
  fetch?: typeof fetch;
}

interface RequestResult<T> {
  data: T;
  epoch: number;
}

interface RefreshOperation {
  sourceEpoch: number;
  promise: Promise<number>;
  failedEpoch?: number;
}

function sessionChanged() {
  return new ApiError(409, 'SESSION_CHANGED', '로그인 상태가 변경되었습니다.');
}

function errorFields(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const fields: Record<string, string> = {};
  Object.entries(value).forEach(([key, message]) => {
    if (typeof message === 'string') fields[key] = message;
  });
  return Object.keys(fields).length ? fields : undefined;
}

export class PublicApiClient {
  private baseUrl: string;
  private session: SessionStore;
  private fetcher: typeof fetch;
  private refreshOperation?: RefreshOperation;
  private refreshedEpochs = new Map<number, number>();
  private signInSequence = 0;
  private sessionReplacement?: { sequence: number; epoch: number };

  constructor(options: ClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.session = options.session;
    this.fetcher = options.fetch ?? ((...args) => fetch(...args));
  }

  get<T>(path: string, params?: Record<string, string | number | undefined>) {
    const query = new URLSearchParams();
    Object.entries(params ?? {}).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value));
    });
    const suffix = query.toString();
    const target = suffix
      ? `${path}${path.includes('?') ? '&' : '?'}${suffix}`
      : path;
    return this.request<T>('GET', target);
  }

  post<T>(path: string, body?: unknown) {
    return this.request<T>('POST', path, body);
  }

  put<T>(path: string, body?: unknown) {
    return this.request<T>('PUT', path, body);
  }

  patch<T>(path: string, body?: unknown) {
    return this.request<T>('PATCH', path, body);
  }

  delete<T>(path: string, body?: unknown) {
    return this.request<T>('DELETE', path, body);
  }

  download(path: string): Promise<Blob> {
    return this.request<Blob>('GET', path, undefined, 'csv');
  }

  /** Keep a long-running operation within this login, including token refreshes. */
  captureSession(): () => boolean {
    const epoch = this.session.getEpoch();
    const sequence = this.signInSequence;
    const signedIn = !!this.session.getSnapshot();
    return () => {
      if (!signedIn || sequence !== this.signInSequence) return false;
      try {
        this.activeEpoch(epoch);
        return !!this.session.getSnapshot();
      } catch {
        return false;
      }
    };
  }

  async signIn(
    email: string,
    password: string,
    options: { prepare?: () => Promise<void> } = {}
  ): Promise<SessionUser> {
    const sequence = ++this.signInSequence;
    // A replacement invalidates old requests without exposing a signed-out UI.
    const epoch = options.prepare
      ? this.session.advanceEpoch()
      : this.session.getEpoch();
    if (options.prepare) this.sessionReplacement = { sequence, epoch };
    let prepared = false;
    let response: DataResponse<AuthTokens>;
    try {
      if (options.prepare) {
        await options.prepare();
        prepared = true;
        if (sequence !== this.signInSequence) throw sessionChanged();
        this.assertEpoch(epoch);
      }
      response = await this.send<DataResponse<AuthTokens>>(
        'POST',
        '/auth/login',
        { email, password }
      );
      if (sequence !== this.signInSequence) throw sessionChanged();
      this.assertEpoch(epoch);
      this.storeTokens(response?.data);
      this.assertEpoch(epoch + 1);
      this.refreshedEpochs.clear();
      return this.requireSession().user;
    } catch (error) {
      if (sequence !== this.signInSequence) throw sessionChanged();
      this.assertEpoch(epoch);
      // Preparation succeeded, so the previous credentials are no longer valid.
      if (prepared) this.session.clear();
      throw error;
    } finally {
      if (this.sessionReplacement?.sequence === sequence)
        this.sessionReplacement = undefined;
    }
  }

  async signOut(): Promise<void> {
    const previous = this.session.getSnapshot();
    this.signInSequence += 1;
    this.session.clear();
    this.refreshedEpochs.clear();
    try {
      await this.send<void>(
        'POST',
        '/auth/logout',
        { refreshToken: previous?.refreshToken },
        previous?.accessToken
      );
    } catch {
      // Local logout is complete even if the server cannot revoke its tokens.
    }
  }

  async loadMe(): Promise<SessionUser> {
    if (!this.session.getSnapshot()) {
      throw new ApiError(401, 'UNAUTHORIZED', '다시 로그인해 주세요.');
    }
    const result = await this.requestWithSession<DataResponse<SessionUser>>(
      'GET',
      '/me'
    );
    this.activeEpoch(result.epoch);
    try {
      this.session.updateUser(result.data?.data);
    } catch {
      throw new ApiError(
        502,
        'INVALID_RESPONSE',
        '사용자 응답이 올바르지 않습니다.'
      );
    }
    return this.requireSession().user;
  }

  private requireSession(): SessionSnapshot {
    const snapshot = this.session.getSnapshot();
    if (!snapshot) throw sessionChanged();
    return snapshot;
  }

  private assertEpoch(epoch: number) {
    if (this.session.getEpoch() !== epoch) throw sessionChanged();
  }

  private activeEpoch(epoch: number) {
    let current = epoch;
    let next = this.refreshedEpochs.get(current);
    while (next !== undefined) {
      current = next;
      next = this.refreshedEpochs.get(current);
    }
    this.assertEpoch(current);
    return current;
  }

  private storeTokens(tokens: AuthTokens) {
    try {
      this.session.set(tokens);
    } catch {
      throw new ApiError(
        502,
        'INVALID_RESPONSE',
        '세션 응답이 올바르지 않습니다.'
      );
    }
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    responseType: 'json' | 'csv' = 'json'
  ): Promise<T> {
    return (await this.requestWithSession<T>(method, path, body, responseType))
      .data;
  }

  private async requestWithSession<T>(
    method: string,
    path: string,
    body?: unknown,
    responseType: 'json' | 'csv' = 'json'
  ): Promise<RequestResult<T>> {
    const epoch = this.session.getEpoch();
    if (
      this.sessionReplacement?.sequence === this.signInSequence &&
      this.sessionReplacement.epoch === epoch
    )
      throw sessionChanged();
    const snapshot = this.session.getSnapshot();
    const endpoint = path.split('?')[0].replace(/\/+$/, '');
    const authEndpoint = [
      '/auth/login',
      '/auth/refresh',
      '/auth/logout',
    ].includes(endpoint);

    let data: T;
    try {
      data = await this.send<T>(
        method,
        path,
        body,
        snapshot?.accessToken,
        responseType
      );
    } catch (error) {
      if (
        !authEndpoint &&
        error instanceof ApiError &&
        error.status === 401 &&
        error.code === 'TOKEN_EXPIRED'
      ) {
        const refreshedEpoch = this.activeEpoch(
          await this.refresh(epoch, snapshot)
        );
        try {
          const retried = await this.send<T>(
            method,
            path,
            body,
            this.session.getSnapshot()?.accessToken,
            responseType
          );
          const active = this.activeEpoch(refreshedEpoch);
          return { data: retried, epoch: active };
        } catch (retryError) {
          const active = this.activeEpoch(refreshedEpoch);
          if (retryError instanceof ApiError && retryError.status === 401) {
            if (active !== refreshedEpoch) throw sessionChanged();
            this.session.clear();
          }
          throw retryError;
        }
      }
      const active = this.activeEpoch(epoch);
      if (!authEndpoint && error instanceof ApiError && error.status === 401) {
        if (active !== epoch) throw sessionChanged();
        this.session.clear();
      }
      throw error;
    }
    return { data, epoch: this.activeEpoch(epoch) };
  }

  private refresh(
    epoch: number,
    snapshot: SessionSnapshot | null
  ): Promise<number> {
    if (this.refreshOperation?.sourceEpoch === epoch) {
      const operation = this.refreshOperation;
      return operation.promise.catch((error) => {
        if (operation.failedEpoch !== this.session.getEpoch())
          throw sessionChanged();
        throw error;
      });
    }
    const active = this.activeEpoch(epoch);
    if (active !== epoch) return Promise.resolve(active);
    const operation: RefreshOperation = {
      sourceEpoch: epoch,
      promise: Promise.resolve(epoch),
    };
    operation.promise = this.runRefresh(epoch, snapshot, operation);
    // Keep the completed promise for delayed 401s from the same token generation.
    this.refreshOperation = operation;
    return operation.promise;
  }

  private async runRefresh(
    epoch: number,
    snapshot: SessionSnapshot | null,
    operation: RefreshOperation
  ) {
    try {
      if (!snapshot?.refreshToken) {
        throw new ApiError(401, 'UNAUTHORIZED', '다시 로그인해 주세요.');
      }
      const response = await this.send<DataResponse<AuthTokens>>(
        'POST',
        '/auth/refresh',
        { refreshToken: snapshot.refreshToken }
      );
      this.assertEpoch(epoch);
      if (response?.data?.user?.id !== snapshot.user.id) {
        throw new ApiError(
          502,
          'INVALID_RESPONSE',
          '세션 응답이 올바르지 않습니다.'
        );
      }
      this.storeTokens(response?.data);
      this.assertEpoch(epoch + 1);
      this.refreshedEpochs.set(epoch, epoch + 1);
      return epoch + 1;
    } catch (error) {
      this.assertEpoch(epoch);
      this.session.clear();
      operation.failedEpoch = epoch + 1;
      throw error;
    }
  }

  private async send<T>(
    method: string,
    path: string,
    body?: unknown,
    accessToken?: string,
    responseType: 'json' | 'csv' = 'json'
  ): Promise<T> {
    const multipart =
      typeof FormData !== 'undefined' && body instanceof FormData;
    const headers: Record<string, string> = {
      Accept: responseType === 'csv' ? 'text/csv' : 'application/json',
    };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    if (body !== undefined && !multipart)
      headers['Content-Type'] = 'application/json';

    let response: Response;
    try {
      response = await this.fetcher(
        `${this.baseUrl}/${path.replace(/^\/+/, '')}`,
        {
          method,
          headers,
          ...(body === undefined
            ? {}
            : { body: multipart ? body : JSON.stringify(body) }),
        }
      );
    } catch {
      throw new ApiError(
        0,
        'NETWORK_ERROR',
        '네트워크 요청을 완료하지 못했습니다.'
      );
    }
    if (response.ok && responseType === 'csv') {
      try {
        if (
          !/^text\/csv(?:\s*;|\s*$)/i.test(
            response.headers.get('Content-Type') ?? ''
          )
        )
          throw new Error('Unexpected file type');
        return (await response.blob()) as T;
      } catch {
        throw new ApiError(
          502,
          'INVALID_RESPONSE',
          '다운로드 응답이 올바르지 않습니다.'
        );
      }
    }
    if (response.status === 204) return undefined as T;

    let payload: any;
    try {
      payload = await response.json();
    } catch {
      if (response.ok) {
        throw new ApiError(
          502,
          'INVALID_RESPONSE',
          '서버 응답이 올바르지 않습니다.'
        );
      }
    }
    if (response.ok) return payload as T;

    const error = payload?.error;
    throw new ApiError(
      response.status,
      typeof error?.code === 'string' ? error.code : 'HTTP_ERROR',
      typeof error?.message === 'string'
        ? error.message
        : `요청을 처리하지 못했습니다. (${response.status})`,
      errorFields(error?.fields)
    );
  }
}
