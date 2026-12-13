import type {
  Admin,
  AuditLog,
  AuthTokens,
  Category,
  CategoryInput,
  ErrorResponse,
  ExportJob,
  HttpMethod,
  Item,
  ItemNote,
  ItemAttachment,
  ItemInput,
  ItemStatus,
  PlanInput,
  Post,
  PostInput,
  SessionUser,
  Upload,
} from '../api/contracts';
import { can, Permission } from '../config/permissions';
import { validateCategory } from '../shared/categories';
import { validatePlan } from '../shared/plans';
import { isValidPassword, PASSWORD_RULE_MESSAGE } from '../shared/validation';
import { validateNote } from '../shared/notes';
import {
  parseAuditAnalyticsRange,
  parseItemAnalyticsRange,
} from '../shared/analytics';
import {
  AUDIT_MUTATION_METHODS,
  isAuditErrorCode,
  localDateRange,
  parseAuditQuery,
  serializeAuditParams,
} from '../shared/auditLogs';
import {
  encodeCsv,
  EXPORT_DELAY_MS,
  EXPORT_JOB_TTL_MS,
  exportFileName,
  ITEM_EXPORT_HEADERS,
  itemExportRows,
  MAX_EXPORT_ROWS,
  validateExportInput,
} from '../shared/exports';
import {
  parsePostQuery,
  POST_ACTIONS,
  POST_FIELDS,
  postState,
  validatePost,
} from '../shared/posts';
import {
  bytesToDataUrl,
  DemoUploadInput,
  detectFileMimeType,
  validateUpload,
} from '../shared/uploads';
import type {
  DemoAttachment,
  DemoExportJob,
  DemoPost,
  DemoUpload,
} from './models';
import { DemoExportLimitError, pruneUnreferencedUploads } from './db';
import {
  ADMIN_ROLES,
  ADMIN_STATUSES,
  ADMIN_UPDATE_FIELDS,
  parseAdminQuery,
  validateAdminCreate,
  validateAdminUpdate,
} from '../shared/admins';
import {
  ITEM_FIELDS,
  ITEM_STATUSES,
  parseItemQuery,
  validateItem,
  ItemFilters,
} from '../shared/items';
import type {
  DemoCredential,
  DemoDatabase,
  DemoState,
  DemoSession,
} from './db';
import {
  createPasswordSalt,
  hashPassword,
  verifyPassword,
} from './credentials';
import { auditAnalytics, itemAnalytics } from './analytics';

export interface DemoRequest {
  method: string;
  path: string;
  query?: Record<string, string> | URLSearchParams;
  body?: unknown;
  upload?: () => Promise<DemoUploadInput>;
  auth?: string;
}

export interface DemoResponse {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

interface DemoApiOptions {
  now?: () => number;
  accessTtlMs?: number;
  refreshTtlMs?: number;
  token?: () => string;
  csvFactory?: typeof encodeCsv;
}

class RequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>
  ) {
    super(message);
  }
}

function errorResponse(error: RequestError): DemoResponse {
  return {
    status: error.status,
    body: {
      error: {
        code: error.code,
        message: error.message,
        ...(error.fields ? { fields: error.fields } : {}),
      },
    },
  };
}

function assertExportNotExpired(job: DemoExportJob, timestamp: number) {
  if (Date.parse(job.createdAt) + EXPORT_JOB_TTL_MS <= timestamp)
    fail(404, 'NOT_FOUND', '내보내기 작업의 보관 기간이 지났습니다.');
}

function storageFailureResponse(): DemoResponse {
  return {
    status: 507,
    body: {
      error: {
        code: 'DEMO_STORAGE_FULL',
        message: '데모 저장 공간이 가득 찼습니다. 데모 초기화를 해 주세요.',
      },
    },
  };
}

function fail(status: number, code: string, message: string): never {
  throw new RequestError(status, code, message);
}

function invalid(field: string, message: string): never {
  throw new RequestError(422, 'VALIDATION_FAILED', '입력값을 확인해 주세요.', {
    [field]: message,
  });
}

function validateFields(fields: Record<string, string>) {
  if (Object.keys(fields).length) {
    throw new RequestError(
      422,
      'VALIDATION_FAILED',
      '입력값을 확인해 주세요.',
      fields
    );
  }
}

function resourceId(path: string) {
  const rawId = path.slice(path.lastIndexOf('/') + 1);
  if (!/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(Number(rawId))) {
    fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
  }
  return Number(rawId);
}

function bodyObject(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return invalid('body', '요청 본문이 올바르지 않습니다.');
  }
  return body as Record<string, unknown>;
}

function stringField(body: Record<string, unknown>, name: string): string {
  if (typeof body[name] !== 'string' || !body[name]) {
    return invalid(name, '필수값입니다.');
  }
  return body[name] as string;
}

function validateKeys(query: Record<string, string>, allowed: string[]) {
  Object.keys(query).forEach((key) => {
    if (!allowed.includes(key)) invalid(key, '지원하지 않는 검색 조건입니다.');
  });
}

function pageData<T>(rows: T[], page: number, limit: number) {
  return {
    data: rows.slice((page - 1) * limit, page * limit),
    pagination: {
      page,
      limit,
      total: rows.length,
      pages: Math.ceil(rows.length / limit),
    },
  };
}

function allData<T>(rows: T[]) {
  return pageData(rows, 1, Math.max(1, rows.length));
}

function dateParam(query: Record<string, string>, name: string) {
  const raw = query[name];
  if (!raw) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return invalid(name, '날짜 형식을 확인해 주세요.');
  }
  const [year, month, day] = raw.split('-').map(Number);
  // setFullYear avoids the Date constructor's special 1900 offset for years 00–99.
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return invalid(name, '유효한 날짜를 입력해 주세요.');
  }
  const end = new Date(date);
  end.setDate(date.getDate() + 1);
  return {
    start: date.getTime(),
    end: end.getTime(),
    day: Date.parse(`${raw}T00:00:00.000Z`) / 86400000,
  };
}

function dateRange(
  query: Record<string, string>,
  fromName: string,
  toName: string
) {
  const from = dateParam(query, fromName);
  const to = dateParam(query, toName);
  if (from && to && from.start > to.start)
    invalid(toName, '종료일은 시작일 이후여야 합니다.');
  return { from, to };
}

function sessionUser(state: DemoState, admin: Admin): SessionUser {
  return {
    id: admin.id,
    email: admin.email,
    name: admin.name,
    role: admin.role,
    status: admin.status,
    mustChangePassword:
      state.credentials.find((entry) => entry.adminId === admin.id)
        ?.mustChangePassword ?? true,
    lastLoginAt: admin.lastLoginAt,
  };
}

function verifiedAccount(
  draft: DemoState,
  verified: DemoCredential,
  seededAt: string
) {
  if (draft.seededAt !== seededAt) {
    fail(
      409,
      'CONFLICT',
      '데모 데이터가 초기화되었습니다. 다시 시도해 주세요.'
    );
  }
  const admin = draft.admins.find((entry) => entry.id === verified.adminId);
  const credential = draft.credentials.find(
    (entry) => entry.adminId === verified.adminId
  );
  if (!admin || !credential) fail(401, 'UNAUTHORIZED', '다시 로그인해 주세요.');
  if (admin.status !== 'active')
    fail(403, 'ACCOUNT_INACTIVE', '사용할 수 없는 계정입니다.');
  if (
    credential.salt !== verified.salt ||
    credential.passwordHash !== verified.passwordHash
  ) {
    fail(
      409,
      'CONFLICT',
      '다른 탭에서 로그인 정보가 변경되었습니다. 다시 시도해 주세요.'
    );
  }
  return { admin, credential };
}

function postAt(
  post: DemoPost,
  timestamp: number,
  uploads: DemoUpload[]
): Post {
  const image = uploads.find((upload) => upload.id === post.imageUploadId);
  return {
    ...post,
    imageUrl: image ? publicUpload(image).url : null,
    state: postState(post, timestamp),
  };
}

function publicUpload(upload: DemoUpload): Upload {
  const { dataUrl, ...metadata } = upload;
  return { ...metadata, url: dataUrl };
}

function publicExport(job: DemoExportJob): ExportJob {
  return {
    id: job.id,
    resource: job.resource,
    status: job.status,
    fileName: job.fileName,
    createdAt: job.createdAt,
  };
}

function publicAttachment(
  attachment: DemoAttachment,
  uploads: DemoUpload[]
): ItemAttachment {
  const upload = publicUpload(
    uploads.find((entry) => entry.id === attachment.uploadId)!
  );
  return {
    ...attachment,
    name: upload.name,
    size: upload.size,
    mimeType: upload.mimeType,
    url: upload.url,
  };
}

function uploadIsLinked(state: DemoState, uploadId: number) {
  return (
    state.attachments.some((attachment) => attachment.uploadId === uploadId) ||
    state.posts.some((post) => post.imageUploadId === uploadId)
  );
}

function requirePermission(user: SessionUser, permission: Permission) {
  if (!can(user, permission)) fail(403, 'FORBIDDEN', '접근 권한이 없습니다.');
}

function byNewest<T extends { createdAt: string; id: number }>(rows: T[]) {
  return [...rows].sort(
    (left, right) =>
      right.createdAt.localeCompare(left.createdAt) || right.id - left.id
  );
}

function temporaryPassword() {
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@';
  return (
    'A1!' +
    Array.from(
      crypto.getRandomValues(new Uint8Array(16)),
      (byte) => alphabet[byte & 63]
    ).join('')
  );
}

function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

function requestedAuditParams(request: DemoRequest): string | null {
  const body = request.body as Record<string, unknown> | null;
  if (request.path === '/exports' && body && typeof body === 'object') {
    const params: Record<string, unknown> = {};
    if (body.resource === 'items') params.resource = body.resource;
    if (typeof body.reason === 'string' && body.reason.trim())
      params.reason = body.reason.trim().slice(0, 30);
    const validated = validateExportInput(body).value;
    if (validated) {
      const filters: Record<string, unknown> = { sort: validated.filters.sort };
      (['status', 'createdFrom', 'createdTo'] as const).forEach((key) => {
        if (validated.filters[key]) filters[key] = validated.filters[key];
      });
      (['categoryId', 'amountMin', 'amountMax'] as const).forEach((key) => {
        if (validated.filters[key])
          filters[key] = Number(validated.filters[key]);
      });
      if (validated.filters.q) filters.hasKeyword = true;
      params.filters = filters;
    }
    return Object.keys(params).length ? JSON.stringify(params) : null;
  }
  if (
    /^\/posts(?:\/[1-9]\d*(?:\/pause)?)?$/.test(request.path) &&
    body &&
    typeof body === 'object' &&
    !Array.isArray(body)
  ) {
    const params: Record<string, unknown> = {};
    if (body.type === 'text' || body.type === 'image') params.type = body.type;
    if (typeof body.isActive === 'boolean') params.isActive = body.isActive;
    if (
      body.imageUploadId === null ||
      (Number.isSafeInteger(body.imageUploadId) &&
        (body.imageUploadId as number) > 0)
    )
      params.imageUploadId = body.imageUploadId;
    (['startAt', 'endAt'] as const).forEach((key) => {
      const value = body[key];
      if (
        typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}T/.test(value) &&
        Number.isFinite(Date.parse(value))
      )
        params[key] = new Date(value).toISOString();
    });
    return Object.keys(params).length ? JSON.stringify(params) : null;
  }
  if (request.path === '/uploads' && body && typeof body === 'object') {
    const params: Record<string, unknown> = {};
    if (typeof body.name === 'string') params.name = body.name.slice(0, 255);
    if (Number.isSafeInteger(body.size) && (body.size as number) >= 0)
      params.size = body.size;
    if (typeof body.mimeType === 'string')
      params.mimeType = body.mimeType.slice(0, 100);
    if (['item-attachment', 'post-image'].includes(body.purpose as string))
      params.purpose = body.purpose;
    return Object.keys(params).length ? JSON.stringify(params) : null;
  }
  if (
    /^\/items\/[1-9]\d*\/attachments$/.test(request.path) &&
    Number.isSafeInteger(body?.uploadId) &&
    (body!.uploadId as number) > 0
  )
    return JSON.stringify({ uploadId: body!.uploadId });
  if (request.path === '/auth/login') {
    return typeof body?.email === 'string'
      ? JSON.stringify({ email: body.email.trim().slice(0, 254) })
      : null;
  }
  if (
    /^\/admins(?:\/[1-9]\d*(?:\/reset-password)?)?$/.test(request.path) &&
    body &&
    typeof body === 'object' &&
    !Array.isArray(body)
  ) {
    const params: Record<string, unknown> = {};
    if (ADMIN_ROLES.includes(body.role as Admin['role']))
      params.role = body.role;
    if (ADMIN_STATUSES.includes(body.status as Admin['status']))
      params.status = body.status;
    return Object.keys(params).length ? JSON.stringify(params) : null;
  }
  if (
    /^\/items(?:\/[1-9]\d*|\/bulk-status)?$/.test(request.path) &&
    body &&
    typeof body === 'object' &&
    !Array.isArray(body)
  ) {
    // Summarize an explicit allowlist, never names, contacts, or free-form memo.
    const params: Record<string, unknown> = {};
    if (ITEM_STATUSES.includes(body.status as ItemStatus))
      params.status = body.status;
    if (
      Number.isSafeInteger(body.categoryId) &&
      (body.categoryId as number) > 0
    )
      params.categoryId = body.categoryId;
    if (request.path === '/items/bulk-status' && Array.isArray(body.ids)) {
      params.ids = body.ids
        .filter((id) => Number.isSafeInteger(id) && id > 0)
        .slice(0, 100);
    }
    return Object.keys(params).length ? JSON.stringify(params) : null;
  }
  return null;
}

function auditPath(path: string) {
  if (
    /^\/(?:auth\/(?:login|refresh|logout)|me(?:\/password)?|categories|admins|uploads|posts|exports|items(?:\/bulk-status)?)$/.test(
      path
    )
  ) {
    return path;
  }
  const notePath =
    /^\/items\/([1-9]\d*)\/(?:notes|attachments)(?:\/([1-9]\d*))?$/.exec(path);
  if (
    notePath &&
    Number.isSafeInteger(Number(notePath[1])) &&
    (!notePath[2] || Number.isSafeInteger(Number(notePath[2])))
  )
    return path;
  const adminReset = /^\/admins\/([1-9]\d*)\/reset-password$/.exec(path);
  if (adminReset && Number.isSafeInteger(Number(adminReset[1]))) return path;
  const postPause = /^\/posts\/([1-9]\d*)\/pause$/.exec(path);
  if (postPause && Number.isSafeInteger(Number(postPause[1]))) return path;
  const exportPath = /^\/exports\/([1-9]\d*)(?:\/file)?$/.exec(path);
  if (exportPath && Number.isSafeInteger(Number(exportPath[1]))) return path;
  const resource = /^\/(categories|plans|items|admins|posts)\/([1-9]\d*)$/.exec(
    path
  );
  return resource && Number.isSafeInteger(Number(resource[2]))
    ? path
    : '/unmatched';
}

function auditRecord(
  state: DemoState,
  request: DemoRequest
): Record<string, unknown> | undefined {
  if (request.method !== 'PATCH') return;
  const note = /^\/items\/[1-9]\d*\/notes\/([1-9]\d*)$/.exec(request.path);
  const parts = /^\/(items|admins|categories|plans|posts)\/([1-9]\d*)$/.exec(
    request.path
  );
  const collection: readonly { id: number }[] = parts
    ? state[parts[1] as 'items' | 'admins' | 'categories' | 'plans' | 'posts']
    : [];
  const value = note
    ? state.notes.find((entry) => entry.id === Number(note[1]))
    : parts
    ? collection.find((entry) => entry.id === Number(parts[2]))
    : undefined;
  return value ? { ...value } : undefined;
}

function auditParams(
  state: DemoState,
  request: DemoRequest,
  response: DemoResponse,
  prior?: Record<string, unknown>
): string | null {
  if (response.status < 400 && request.method === 'PATCH' && prior) {
    const current = auditRecord(state, request)!;
    const domain = request.path.split('/')[1];
    const keys = request.path.includes('/notes/')
      ? ['content']
      : domain === 'items'
      ? [...ITEM_FIELDS]
      : domain === 'admins'
      ? [...ADMIN_UPDATE_FIELDS]
      : domain === 'categories'
      ? ['code', 'name', 'sortOrder', 'isActive', 'description']
      : domain === 'plans'
      ? ['name', 'unitPrice', 'unitCost']
      : [...POST_FIELDS];
    const changed = keys.filter((key) => prior[key] !== current[key]);
    if (!changed.length) return null;
    const params: Record<string, unknown> = { changedFields: changed };
    const safe =
      domain === 'admins'
        ? ['role', 'status']
        : domain === 'categories'
        ? ['sortOrder', 'isActive']
        : domain === 'plans'
        ? ['unitPrice', 'unitCost']
        : domain === 'posts'
        ? ['type', 'isActive', 'imageUploadId']
        : ['status', 'categoryId', 'amount', 'limit'];
    changed.forEach((key) => {
      if (safe.includes(key)) params[key] = current[key];
    });
    return serializeAuditParams(params);
  }
  const raw = requestedAuditParams(request);
  const params: Record<string, unknown> = raw ? JSON.parse(raw) : {};
  if (
    (response.status === 201 || response.status === 202) &&
    request.method === 'POST' &&
    /^\/(?:items|admins|categories|posts|uploads|exports)$|^\/items\/[1-9]\d*\/(?:notes|attachments)$/.test(
      request.path
    )
  ) {
    const data = (
      response.body as
        | { data?: { id?: unknown; admin?: { id?: unknown } } }
        | undefined
    )?.data;
    const id = request.path === '/admins' ? data?.admin?.id : data?.id;
    if (Number.isSafeInteger(id) && (id as number) > 0) params.id = id;
  }
  return serializeAuditParams(params);
}

function appendAudit(
  state: DemoState,
  request: DemoRequest,
  response: DemoResponse,
  actor: SessionUser | null,
  timestamp: number,
  prior?: Record<string, unknown>
) {
  const submittedEmail = (request.body as { email?: unknown } | null)?.email;
  const errorCode = (response.body as ErrorResponse | undefined)?.error?.code;
  const log: AuditLog = {
    id:
      state.auditLogs.reduce(
        (maximum, entry) => Math.max(maximum, entry.id),
        0
      ) + 1,
    actorId: actor?.id ?? null,
    actorEmail:
      actor?.email ??
      (request.path === '/auth/login' && typeof submittedEmail === 'string'
        ? submittedEmail.trim().slice(0, 254)
        : null),
    actorName: actor?.name ?? null,
    method: request.method as HttpMethod,
    path: auditPath(request.path),
    params: auditParams(state, request, response, prior),
    statusCode: response.status,
    ...(response.status >= 400 && isAuditErrorCode(errorCode)
      ? { errorCode }
      : {}),
    ip: '127.0.0.1',
    createdAt: new Date(timestamp).toISOString(),
  };
  state.auditLogs.push(log);
}

function selectItems(state: DemoState, values: ItemFilters) {
  const keyword = values.q.toLocaleLowerCase();
  const statuses = values.status ? values.status.split(',') : [];
  const categoryId = values.categoryId ? Number(values.categoryId) : undefined;
  const minimum = values.amountMin ? Number(values.amountMin) : undefined;
  const maximum = values.amountMax ? Number(values.amountMax) : undefined;
  const { from, to } = dateRange(
    values as unknown as Record<string, string>,
    'createdFrom',
    'createdTo'
  );
  const [field, direction] = values.sort.split(':');
  const rows = state.items.filter((item) => {
    const created = Date.parse(item.createdAt);
    return (
      (!keyword ||
        `${item.name}\n${item.code}`.toLocaleLowerCase().includes(keyword)) &&
      (!statuses.length || statuses.includes(item.status)) &&
      (categoryId === undefined || item.categoryId === categoryId) &&
      (minimum === undefined || item.amount >= minimum) &&
      (maximum === undefined || item.amount <= maximum) &&
      (!from || created >= from.start) &&
      (!to || created < to.end)
    );
  });
  rows.sort((left, right) => {
    const compared =
      field === 'amount'
        ? left.amount - right.amount
        : String(left[field as 'name' | 'createdAt']).localeCompare(
            String(right[field as 'name' | 'createdAt'])
          );
    return (direction === 'asc' ? compared : -compared) || left.id - right.id;
  });
  return rows;
}

function readItems(state: DemoState, query: URLSearchParams) {
  const parsed = parseItemQuery(query);
  validateFields(parsed.fields);
  const rows = selectItems(state, parsed.values);
  const byStatus = { active: 0, pending: 0, paused: 0, closed: 0 };
  rows.forEach((item) => {
    byStatus[item.status] += 1;
  });
  return {
    ...pageData(rows, Number(parsed.values.page), Number(parsed.values.limit)),
    summary: { total: rows.length, byStatus },
  };
}

function readPosts(
  state: DemoState,
  query: URLSearchParams,
  timestamp: number
) {
  const parsed = parsePostQuery(query);
  validateFields(parsed.fields);
  const { page, limit, state: desiredState } = parsed.values;
  const keyword = parsed.values.q.toLocaleLowerCase();
  const { from, to } = dateRange({ ...parsed.values }, 'from', 'to');
  const rows = state.posts
    .map((post) => postAt(post, timestamp, state.uploads))
    .filter(
      (post) =>
        (!keyword || post.title.toLocaleLowerCase().includes(keyword)) &&
        (!desiredState || post.state === desiredState) &&
        (!from || Date.parse(post.endAt) >= from.start) &&
        (!to || Date.parse(post.startAt) < to.end)
    );
  return pageData(byNewest(rows), Number(page), Number(limit));
}

function readAdmins(state: DemoState, query: URLSearchParams) {
  const parsed = parseAdminQuery(query);
  validateFields(parsed.fields);
  const { page, limit, role, status } = parsed.values;
  const name = parsed.values.name.toLocaleLowerCase();
  const email = parsed.values.email.toLocaleLowerCase();
  const rows = state.admins.filter(
    (admin) =>
      (!role || admin.role === role) &&
      (!status || admin.status === status) &&
      (!name || admin.name.toLocaleLowerCase().includes(name)) &&
      (!email || admin.email.toLocaleLowerCase().includes(email))
  );
  return {
    ...pageData(byNewest(rows), Number(page), Number(limit)),
    summary: {
      total: rows.length,
      active: rows.filter((admin) => admin.status === 'active').length,
      inactive: rows.filter((admin) => admin.status === 'inactive').length,
    },
  };
}

function readAuditLogs(
  state: DemoState,
  query: URLSearchParams,
  timestamp: number
) {
  const parsed = parseAuditQuery(query, timestamp);
  validateFields(parsed.fields);
  const { page, limit, method, from, to } = parsed.values;
  const range = localDateRange(from, to);
  const actor = parsed.values.actor.toLocaleLowerCase();
  const rows = state.auditLogs.filter(
    (entry) =>
      (!method || entry.method === method) &&
      (!actor ||
        `${entry.actorName ?? ''}\n${entry.actorEmail ?? ''}`
          .toLocaleLowerCase()
          .includes(actor)) &&
      Date.parse(entry.createdAt) >= range.start &&
      Date.parse(entry.createdAt) < range.end
  );
  return pageData(byNewest(rows), Number(page), Number(limit));
}

export function createDemoApi(db: DemoDatabase, options: DemoApiOptions = {}) {
  const now = options.now ?? Date.now;
  const token = options.token ?? randomToken;
  const csvFactory = options.csvFactory ?? encodeCsv;
  const accessTtlMs = options.accessTtlMs ?? 15 * 60 * 1000;
  const refreshTtlMs = options.refreshTtlMs ?? 7 * 24 * 60 * 60 * 1000;
  let pending: Promise<unknown> = Promise.resolve();
  // Only logout follows these aliases. Refresh replay must still fail, and the
  // aliases never authorize a session that no longer exists in the database.
  const refreshAliases = new Map<string, string>();

  function currentRefresh(value: string) {
    const visited = new Set<string>();
    let current = value;
    while (refreshAliases.has(current) && !visited.has(current)) {
      visited.add(current);
      const next = refreshAliases.get(current);
      if (next === undefined) break;
      current = next;
    }
    return current;
  }

  function pruneAliases(state: DemoState, timestamp: number) {
    refreshAliases.forEach((_target, source) => {
      const target = currentRefresh(source);
      if (
        !state.sessions.some(
          (session) =>
            session.refreshToken === target &&
            session.refreshExpiresAt > timestamp
        )
      ) {
        refreshAliases.delete(source);
      }
    });
  }

  async function execute(input: DemoRequest): Promise<DemoResponse> {
    const request = {
      ...input,
      method: input.method.toUpperCase(),
      path: input.path.split(/[?#]/)[0],
    };
    const timestamp = now();
    const state = db.read();
    pruneAliases(state, timestamp);
    let actor: SessionUser | null = null;
    let mutation: ((draft: DemoState) => void) | undefined;
    let afterCommit: (() => void) | undefined;
    let response: DemoResponse;
    const shouldAudit = AUDIT_MUTATION_METHODS.some(
      (method) => method === request.method
    );
    const newSession = (adminId: number): DemoSession => {
      const issuedAt = now();
      return {
        adminId,
        accessToken: token(),
        refreshToken: token(),
        accessExpiresAt: issuedAt + accessTtlMs,
        refreshExpiresAt: issuedAt + refreshTtlMs,
      };
    };
    const authResponse = (
      session: DemoSession,
      user: SessionUser
    ): DemoResponse => ({
      status: 200,
      body: {
        data: {
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
          expiresIn: Math.floor(accessTtlMs / 1000),
          user,
        } as AuthTokens,
      },
    });

    try {
      if (request.method === 'POST' && request.path === '/auth/login') {
        const body = bodyObject(request.body);
        const email = stringField(body, 'email').trim().toLowerCase();
        const password = stringField(body, 'password');
        const admin = state.admins.find(
          (entry) => entry.email.toLowerCase() === email
        );
        const credential = state.credentials.find(
          (entry) => entry.adminId === admin?.id
        );
        if (
          !admin ||
          !credential ||
          !(await verifyPassword(password, credential))
        )
          fail(
            401,
            'INVALID_CREDENTIALS',
            '이메일 또는 비밀번호가 올바르지 않습니다.'
          );
        mutation = (draft) => {
          const { admin: target } = verifiedAccount(
            draft,
            credential,
            state.seededAt
          );
          if (target.email.toLowerCase() !== email) {
            fail(
              409,
              'CONFLICT',
              '다른 탭에서 로그인 정보가 변경되었습니다. 다시 시도해 주세요.'
            );
          }
          const session = newSession(target.id);
          target.lastLoginAt = new Date(now()).toISOString();
          actor = sessionUser(draft, target);
          draft.sessions.push(session);
          response = authResponse(session, actor);
        };
        response = { status: 200 };
      } else if (
        request.method === 'POST' &&
        request.path === '/auth/refresh'
      ) {
        const body = bodyObject(request.body);
        const refreshToken = stringField(body, 'refreshToken');
        const previous = state.sessions.find(
          (entry) => entry.refreshToken === refreshToken
        );
        if (!previous || previous.refreshExpiresAt <= timestamp)
          fail(401, 'UNAUTHORIZED', '다시 로그인해 주세요.');
        const admin = state.admins.find(
          (entry) => entry.id === previous.adminId
        );
        if (!admin) fail(401, 'UNAUTHORIZED', '다시 로그인해 주세요.');
        actor = sessionUser(state, admin);
        if (admin.status !== 'active')
          fail(403, 'ACCOUNT_INACTIVE', '사용할 수 없는 계정입니다.');
        const session = newSession(admin.id);
        mutation = (draft) => {
          const latest = draft.sessions.find(
            (entry) =>
              entry.refreshToken === refreshToken && entry.adminId === admin.id
          );
          if (
            draft.seededAt !== state.seededAt ||
            !latest ||
            latest.refreshExpiresAt <= now()
          )
            fail(401, 'UNAUTHORIZED', '다시 로그인해 주세요.');
          const latestAdmin = draft.admins.find(
            (entry) => entry.id === latest.adminId
          );
          if (!latestAdmin) fail(401, 'UNAUTHORIZED', '다시 로그인해 주세요.');
          if (latestAdmin.status !== 'active')
            fail(403, 'ACCOUNT_INACTIVE', '사용할 수 없는 계정입니다.');
          actor = sessionUser(draft, latestAdmin);
          draft.sessions = draft.sessions
            .filter((entry) => entry.refreshToken !== refreshToken)
            .concat(session);
          response = authResponse(session, actor);
        };
        afterCommit = () => {
          refreshAliases.set(refreshToken, session.refreshToken);
        };
        response = authResponse(session, actor);
      } else if (request.method === 'POST' && request.path === '/auth/logout') {
        const refreshToken = (request.body as { refreshToken?: unknown } | null)
          ?.refreshToken;
        const accessToken = /^Bearer\s+(\S+)$/i.exec(request.auth ?? '')?.[1];
        const currentToken =
          typeof refreshToken === 'string'
            ? currentRefresh(refreshToken)
            : undefined;
        const sessions = state.sessions.filter((entry) =>
          typeof refreshToken === 'string'
            ? entry.refreshToken === refreshToken ||
              (entry.refreshToken === currentToken &&
                entry.refreshExpiresAt > timestamp)
            : entry.accessToken === accessToken
        );
        const admin = state.admins.find(
          (entry) => entry.id === sessions[0]?.adminId
        );
        actor = admin ? sessionUser(state, admin) : null;
        mutation = (draft) => {
          draft.sessions = draft.sessions.filter(
            (entry) =>
              !sessions.some(
                (removed) => removed.refreshToken === entry.refreshToken
              )
          );
        };
        response = { status: 204 };
      } else {
        const notePath = /^\/items\/([^/]+)\/notes(?:\/([^/]+))?$/.exec(
          request.path
        );
        const noteRead =
          !!notePath && request.method === 'GET' && notePath[2] === undefined;
        const noteMutation =
          !!notePath &&
          ((request.method === 'POST' && notePath[2] === undefined) ||
            (['PATCH', 'DELETE'].includes(request.method) &&
              notePath[2] !== undefined));
        const attachmentPath =
          /^\/items\/([^/]+)\/attachments(?:\/([^/]+))?$/.exec(request.path);
        const attachmentRead =
          !!attachmentPath &&
          request.method === 'GET' &&
          attachmentPath[2] === undefined;
        const attachmentMutation =
          !!attachmentPath &&
          ((request.method === 'POST' && attachmentPath[2] === undefined) ||
            (request.method === 'DELETE' && attachmentPath[2] !== undefined));
        const uploadMutation =
          request.method === 'POST' && request.path === '/uploads';
        const exportCreate =
          request.method === 'POST' && request.path === '/exports';
        const exportPath = /^\/exports\/([^/]+)(\/file)?$/.exec(request.path);
        const exportRead = request.method === 'GET' && !!exportPath;
        const analyticsRead =
          request.method === 'GET' &&
          ['/analytics/items', '/analytics/audit-logs'].includes(request.path);
        const postMutation =
          (request.method === 'POST' &&
            (request.path === '/posts' ||
              /^\/posts\/[^/]+\/pause$/.test(request.path))) ||
          (['PATCH', 'DELETE'].includes(request.method) &&
            /^\/posts\/[^/]+$/.test(request.path));
        const supportedGet =
          exportRead ||
          analyticsRead ||
          noteRead ||
          attachmentRead ||
          (request.method === 'GET' &&
            (/^\/(?:me|dashboard|items|categories|plans|posts|admins|audit-logs)$/.test(
              request.path
            ) ||
              /^\/(?:items|posts|admins|audit-logs)\/[^/]+$/.test(
                request.path
              )));
        const passwordChange =
          request.method === 'PUT' && request.path === '/me/password';
        const categoryMutation =
          (request.method === 'POST' && request.path === '/categories') ||
          (['PATCH', 'DELETE'].includes(request.method) &&
            /^\/categories\/[^/]+$/.test(request.path));
        const planMutation =
          request.method === 'PATCH' && /^\/plans\/[^/]+$/.test(request.path);
        const itemMutation =
          (request.method === 'POST' &&
            ['/items', '/items/bulk-status'].includes(request.path)) ||
          (['PATCH', 'DELETE'].includes(request.method) &&
            request.path !== '/items/bulk-status' &&
            /^\/items\/[^/]+$/.test(request.path));
        const adminMutation =
          (request.method === 'POST' &&
            (request.path === '/admins' ||
              /^\/admins\/[^/]+\/reset-password$/.test(request.path))) ||
          (request.method === 'PATCH' &&
            /^\/admins\/[^/]+$/.test(request.path));
        const accessToken = /^Bearer\s+(\S+)$/i.exec(request.auth ?? '')?.[1];
        const session = state.sessions.find(
          (entry) => accessToken && entry.accessToken === accessToken
        );
        if (
          !supportedGet &&
          !passwordChange &&
          !categoryMutation &&
          !planMutation &&
          !itemMutation &&
          !adminMutation &&
          !noteMutation &&
          !attachmentMutation &&
          !postMutation &&
          !exportCreate &&
          !uploadMutation
        ) {
          if (session && session.accessExpiresAt > timestamp) {
            const admin = state.admins.find(
              (entry) => entry.id === session.adminId
            );
            if (admin?.status === 'active') actor = sessionUser(state, admin);
          }
          fail(404, 'NOT_FOUND', '구현되지 않았거나 존재하지 않는 경로입니다.');
        }
        if (!session) fail(401, 'UNAUTHORIZED', '로그인이 필요합니다.');
        if (session.accessExpiresAt <= timestamp)
          fail(401, 'TOKEN_EXPIRED', '로그인 시간이 만료되었습니다.');
        const admin = state.admins.find(
          (entry) => entry.id === session.adminId
        );
        if (!admin) fail(401, 'UNAUTHORIZED', '로그인이 필요합니다.');
        actor = sessionUser(state, admin);
        if (actor.status !== 'active')
          fail(403, 'ACCOUNT_INACTIVE', '사용할 수 없는 계정입니다.');
        if (
          actor.mustChangePassword &&
          request.path !== '/me' &&
          !passwordChange
        )
          fail(
            403,
            'PASSWORD_CHANGE_REQUIRED',
            '비밀번호를 먼저 변경해 주세요.'
          );
        const mutationActor = (draft: DemoState, permission: Permission) => {
          if (draft.seededAt !== state.seededAt) {
            fail(
              409,
              'CONFLICT',
              '데모 데이터가 초기화되었습니다. 다시 시도해 주세요.'
            );
          }
          const currentSession = draft.sessions.find(
            (entry) => entry.accessToken === session.accessToken
          );
          if (!currentSession)
            fail(401, 'UNAUTHORIZED', '로그인이 필요합니다.');
          if (currentSession.accessExpiresAt <= now()) {
            fail(401, 'TOKEN_EXPIRED', '로그인 시간이 만료되었습니다.');
          }
          const currentAdmin = draft.admins.find(
            (entry) => entry.id === currentSession.adminId
          );
          if (!currentAdmin) fail(401, 'UNAUTHORIZED', '로그인이 필요합니다.');
          actor = sessionUser(draft, currentAdmin);
          if (actor.status !== 'active') {
            fail(403, 'ACCOUNT_INACTIVE', '사용할 수 없는 계정입니다.');
          }
          if (actor.mustChangePassword) {
            fail(
              403,
              'PASSWORD_CHANGE_REQUIRED',
              '비밀번호를 먼저 변경해 주세요.'
            );
          }
          requirePermission(actor, permission);
          return actor;
        };
        const rawQuery =
          request.query instanceof URLSearchParams
            ? request.query
            : new URLSearchParams(request.query ?? {});
        const query = Object.fromEntries(rawQuery.entries());
        rawQuery.forEach((_value, key) => {
          if (rawQuery.getAll(key).length !== 1)
            invalid(key, '검색 조건을 중복해서 지정할 수 없습니다.');
        });
        if (exportCreate) {
          requirePermission(actor, 'items.export');
          validateKeys(query, []);
          const validated = validateExportInput(request.body);
          validateFields(validated.fields);
          const value = validated.value!;
          mutation = (draft) => {
            const owner = mutationActor(draft, 'items.export');
            const rows = selectItems(draft, value.filters);
            if (rows.length > MAX_EXPORT_ROWS)
              fail(
                422,
                'EXPORT_TOO_LARGE',
                '최대 10,000개까지 내보낼 수 있습니다.'
              );
            const id = draft.nextExportId;
            if (
              !Number.isSafeInteger(id + 1) ||
              draft.exports.some((entry) => entry.id === id)
            )
              fail(409, 'CONFLICT', '내보내기를 시작하지 못했습니다.');
            const created = now();
            const job: DemoExportJob = {
              id,
              resource: 'items',
              status: 'PENDING',
              fileName: null,
              ownerId: owner.id,
              createdAt: new Date(created).toISOString(),
              readyAt: new Date(created + EXPORT_DELAY_MS).toISOString(),
              downloadName: exportFileName(created),
              snapshot: [
                [...ITEM_EXPORT_HEADERS],
                ...itemExportRows(rows, draft.categories),
              ],
              csv: null,
            };
            draft.nextExportId += 1;
            draft.exports.push(job);
            response = { status: 202, body: { data: publicExport(job) } };
          };
          response = { status: 202 };
        } else if (exportRead) {
          requirePermission(actor, 'items.export');
          validateKeys(query, []);
          const id = resourceId('/exports/' + exportPath![1]);
          const job = state.exports.find((entry) => entry.id === id);
          if (!job) fail(404, 'NOT_FOUND', '내보내기 작업을 찾을 수 없습니다.');
          if (job.ownerId !== actor.id)
            fail(
              403,
              'FORBIDDEN',
              '직접 요청한 내보내기만 확인할 수 있습니다.'
            );
          assertExportNotExpired(job, now());
          if (exportPath![2]) {
            if (job.status === 'FAILURE')
              fail(
                409,
                'EXPORT_FAILED',
                '내보내기에 실패했습니다. 다시 요청해 주세요.'
              );
            if (job.status !== 'SUCCESS')
              fail(
                409,
                'EXPORT_NOT_READY',
                '내보내기가 아직 완료되지 않았습니다.'
              );
            response = {
              status: 200,
              body: job.csv!,
              headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="${job.fileName}"`,
              },
            };
          } else {
            response = { status: 200, body: { data: publicExport(job) } };
            if (job.status === 'PENDING' && Date.parse(job.readyAt) <= now()) {
              mutation = (draft) => {
                const owner = mutationActor(draft, 'items.export');
                const latest = draft.exports.find((entry) => entry.id === id);
                if (!latest)
                  fail(404, 'NOT_FOUND', '내보내기 작업을 찾을 수 없습니다.');
                if (latest.ownerId !== owner.id)
                  fail(
                    403,
                    'FORBIDDEN',
                    '직접 요청한 내보내기만 확인할 수 있습니다.'
                  );
                assertExportNotExpired(latest, now());
                if (
                  latest.status === 'PENDING' &&
                  Date.parse(latest.readyAt) <= now()
                ) {
                  try {
                    const csv = csvFactory(latest.snapshot!);
                    if (
                      typeof csv !== 'string' ||
                      !csv.startsWith('\uFEFF') ||
                      !csv.endsWith('\r\n')
                    )
                      throw new TypeError('CSV 응답 형식을 확인해 주세요.');
                    latest.csv = csv;
                    latest.fileName = latest.downloadName;
                    latest.status = 'SUCCESS';
                  } catch {
                    latest.csv = null;
                    latest.fileName = null;
                    latest.status = 'FAILURE';
                  }
                  assertExportNotExpired(latest, now());
                  latest.readyAt = new Date(now()).toISOString();
                  latest.snapshot = null;
                }
                response = {
                  status: 200,
                  body: { data: publicExport(latest) },
                };
              };
            }
          }
        } else if (uploadMutation) {
          validateKeys(query, []);
          if (!request.upload)
            invalid('file', 'multipart 형식으로 파일을 보내 주세요.');
          let input: DemoUploadInput;
          try {
            input = await request.upload();
          } catch {
            return invalid('file', '업로드할 파일을 읽지 못했습니다.');
          }
          if (
            input?.purpose === 'item-attachment' ||
            input?.purpose === 'post-image'
          )
            requirePermission(
              actor,
              input.purpose === 'item-attachment'
                ? 'items.update'
                : 'posts.manage'
            );
          const validated = validateUpload(input);
          const file = input?.file;
          // Store only an explicit metadata summary, never the file or encoded bytes.
          request.body = file
            ? {
                name: file.name,
                size: file.size,
                mimeType: file.mimeType,
                purpose: input.purpose,
              }
            : undefined;
          if (validated.code)
            fail(
              validated.code === 'FILE_TOO_LARGE' ? 413 : 415,
              validated.code,
              validated.fields.file
            );
          validateFields(validated.fields);
          const { purpose } = validated.value!;
          const permission =
            purpose === 'item-attachment' ? 'items.update' : 'posts.manage';
          const { name, size, mimeType } = validated.value!.file;
          let buffer: ArrayBuffer;
          try {
            buffer = await validated.value!.file.arrayBuffer();
          } catch {
            return invalid('file', '업로드할 파일을 읽지 못했습니다.');
          }
          if (Object.prototype.toString.call(buffer) !== '[object ArrayBuffer]')
            invalid('file', '파일 본문을 확인해 주세요.');
          const bytes = new Uint8Array(buffer);
          if (bytes.byteLength !== size)
            invalid('file', '파일 크기와 본문이 일치하지 않습니다.');
          if (detectFileMimeType(bytes) !== mimeType)
            fail(
              415,
              'UNSUPPORTED_FILE_TYPE',
              '지원하지 않는 파일 형식입니다.'
            );
          const dataUrl = bytesToDataUrl(bytes, mimeType);
          mutation = (draft) => {
            const owner = mutationActor(draft, permission);
            const id = draft.nextUploadId;
            if (
              !Number.isSafeInteger(id + 1) ||
              draft.uploads.some((upload) => upload.id === id)
            )
              fail(409, 'CONFLICT', '파일을 업로드하지 못했습니다.');
            const upload: DemoUpload = {
              id,
              name: name.trim(),
              size,
              mimeType,
              purpose,
              ownerId: owner.id,
              createdAt: new Date(now()).toISOString(),
              dataUrl,
            };
            draft.nextUploadId += 1;
            draft.uploads.push(upload);
            response = { status: 201, body: { data: publicUpload(upload) } };
          };
          response = { status: 201 };
        } else if (postMutation) {
          requirePermission(actor, 'posts.manage');
          validateKeys(query, []);
          const pause =
            request.method === 'POST' && request.path.endsWith('/pause');
          const id =
            request.path === '/posts'
              ? undefined
              : resourceId(request.path.replace(/\/pause$/, ''));
          const body =
            request.body === undefined && (pause || request.method === 'DELETE')
              ? {}
              : bodyObject(request.body);
          mutation = (draft) => {
            const author = mutationActor(draft, 'posts.manage');
            const current =
              id === undefined
                ? undefined
                : draft.posts.find((entry) => entry.id === id);
            if (id !== undefined && !current)
              fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
            const timestamp = now();
            if (pause || request.method === 'DELETE') {
              validateKeys(body as Record<string, string>, []);
              const state = postState(current!, timestamp);
              if (request.method === 'DELETE') {
                if (!POST_ACTIONS[state].delete)
                  fail(
                    409,
                    'POST_IS_LIVE',
                    '게시 중인 게시물은 먼저 중지해 주세요.'
                  );
                draft.posts = draft.posts.filter((entry) => entry.id !== id);
                if (current!.imageUploadId !== null)
                  pruneUnreferencedUploads(
                    draft,
                    new Set([current!.imageUploadId])
                  );
                response = { status: 204 };
              } else {
                if (!POST_ACTIONS[state].pause)
                  fail(
                    409,
                    'CONFLICT',
                    '예정 또는 게시 중인 게시물만 중지할 수 있습니다.'
                  );
                current!.isActive = false;
                current!.state = postState(current!, timestamp);
                response = {
                  status: 200,
                  body: { data: postAt(current!, timestamp, draft.uploads) },
                };
              }
              return;
            }
            if (current && !Object.keys(body).length)
              invalid('body', '변경할 값을 입력해 주세요.');
            Object.keys(body).forEach((key) => {
              if (!POST_FIELDS.includes(key as keyof PostInput))
                invalid(key, '변경할 수 없는 항목입니다.');
            });
            if (
              current &&
              body.type !== undefined &&
              body.type !== current.type
            )
              invalid('type', '유형은 변경할 수 없습니다.');
            const prior = current
              ? Object.fromEntries(
                  POST_FIELDS.map((key) => [key, current[key]])
                )
              : {};
            const validated = validatePost({ ...prior, ...body });
            validateFields(validated.fields);
            const value = validated.value!;
            const previousImage = current?.imageUploadId ?? null;
            if (
              value.imageUploadId !== null &&
              value.imageUploadId !== previousImage
            ) {
              const upload = draft.uploads.find(
                (entry) => entry.id === value.imageUploadId
              );
              if (!upload) fail(404, 'NOT_FOUND', '파일을 찾을 수 없습니다.');
              if (upload.ownerId !== author.id)
                fail(
                  403,
                  'FORBIDDEN',
                  '직접 업로드한 파일만 연결할 수 있습니다.'
                );
              if (upload.purpose !== 'post-image')
                invalid(
                  'imageUploadId',
                  '게시물 용도로 업로드한 이미지를 선택해 주세요.'
                );
              if (uploadIsLinked(draft, upload.id))
                fail(409, 'CONFLICT', '이미 연결된 파일입니다.');
            }
            let post: DemoPost;
            if (current) {
              Object.assign(current, value, {
                state: postState(value, timestamp),
              });
              post = current;
            } else {
              const nextId = draft.nextPostId;
              if (
                !Number.isSafeInteger(nextId + 1) ||
                draft.posts.some((entry) => entry.id === nextId)
              )
                fail(409, 'CONFLICT', '게시물을 등록하지 못했습니다.');
              post = {
                ...value,
                id: nextId,
                state: postState(value, timestamp),
                createdBy: { id: author.id, name: author.name },
                createdAt: new Date(timestamp).toISOString(),
              };
              draft.nextPostId += 1;
              draft.posts.push(post);
            }
            if (previousImage !== null && previousImage !== value.imageUploadId)
              pruneUnreferencedUploads(draft, new Set([previousImage]));
            response = {
              status: current ? 200 : 201,
              body: { data: postAt(post, timestamp, draft.uploads) },
            };
          };
          response = {
            status:
              request.method === 'DELETE' ? 204 : id === undefined ? 201 : 200,
          };
        } else if (attachmentRead || attachmentMutation) {
          requirePermission(
            actor,
            attachmentRead ? 'items.view' : 'items.update'
          );
          validateKeys(query, []);
          const itemId = resourceId('/items/' + attachmentPath![1]);
          const attachmentId =
            attachmentPath![2] === undefined
              ? undefined
              : resourceId('/attachments/' + attachmentPath![2]);
          if (attachmentRead) {
            if (!state.items.some((item) => item.id === itemId))
              fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
            response = {
              status: 200,
              body: allData(
                byNewest(
                  state.attachments.filter((entry) => entry.itemId === itemId)
                ).map((entry) => publicAttachment(entry, state.uploads))
              ),
            };
          } else {
            const body =
              request.method === 'DELETE' && request.body === undefined
                ? {}
                : bodyObject(request.body);
            Object.keys(body).forEach((key) => {
              if (request.method === 'DELETE' || key !== 'uploadId')
                invalid(key, '변경할 수 없는 항목입니다.');
            });
            if (
              request.method === 'POST' &&
              (!Number.isSafeInteger(body.uploadId) ||
                (body.uploadId as number) <= 0)
            )
              invalid('uploadId', '업로드한 파일을 선택해 주세요.');
            mutation = (draft) => {
              const owner = mutationActor(draft, 'items.update');
              if (!draft.items.some((item) => item.id === itemId))
                fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
              if (request.method === 'DELETE') {
                const current = draft.attachments.find(
                  (entry) =>
                    entry.id === attachmentId && entry.itemId === itemId
                );
                if (!current)
                  fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
                draft.attachments = draft.attachments.filter(
                  (entry) => entry.id !== current.id
                );
                pruneUnreferencedUploads(draft, new Set([current.uploadId]));
                response = { status: 204 };
                return;
              }
              const upload = draft.uploads.find(
                (entry) => entry.id === body.uploadId
              );
              if (!upload) fail(404, 'NOT_FOUND', '파일을 찾을 수 없습니다.');
              if (upload.ownerId !== owner.id)
                fail(
                  403,
                  'FORBIDDEN',
                  '직접 업로드한 파일만 연결할 수 있습니다.'
                );
              if (upload.purpose !== 'item-attachment')
                invalid(
                  'uploadId',
                  '첨부 용도로 업로드한 파일을 선택해 주세요.'
                );
              if (uploadIsLinked(draft, upload.id))
                fail(409, 'CONFLICT', '이미 연결된 파일입니다.');
              const id = draft.nextAttachmentId;
              if (
                !Number.isSafeInteger(id + 1) ||
                draft.attachments.some((entry) => entry.id === id)
              )
                fail(409, 'CONFLICT', '첨부를 추가하지 못했습니다.');
              const attachment: DemoAttachment = {
                id,
                itemId,
                uploadId: upload.id,
                createdAt: new Date(now()).toISOString(),
              };
              draft.nextAttachmentId += 1;
              draft.attachments.push(attachment);
              response = {
                status: 201,
                body: { data: publicAttachment(attachment, draft.uploads) },
              };
            };
            response = { status: request.method === 'POST' ? 201 : 204 };
          }
        } else if (noteRead || noteMutation) {
          requirePermission(actor, noteRead ? 'items.view' : 'items.update');
          validateKeys(query, []);
          const itemId = resourceId('/items/' + notePath![1]);
          const noteId =
            notePath![2] === undefined
              ? undefined
              : resourceId('/notes/' + notePath![2]);
          if (noteRead) {
            if (!state.items.some((entry) => entry.id === itemId))
              fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
            response = {
              status: 200,
              body: allData(
                byNewest(state.notes.filter((note) => note.itemId === itemId))
              ),
            };
          } else {
            const body =
              request.method === 'DELETE' && request.body === undefined
                ? {}
                : bodyObject(request.body);
            mutation = (draft) => {
              const author = mutationActor(draft, 'items.update');
              if (!draft.items.some((entry) => entry.id === itemId))
                fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
              const current =
                noteId === undefined
                  ? undefined
                  : draft.notes.find(
                      (note) => note.id === noteId && note.itemId === itemId
                    );
              if (noteId !== undefined && !current)
                fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
              if (current && current.authorId !== author.id)
                fail(
                  403,
                  'FORBIDDEN',
                  '본인이 작성한 메모만 변경할 수 있습니다.'
                );
              if (request.method === 'DELETE') {
                validateKeys(body as Record<string, string>, []);
                draft.notes = draft.notes.filter((note) => note.id !== noteId);
                response = { status: 204 };
                return;
              }
              const validated = validateNote(body);
              validateFields(validated.fields);
              const timestamp = new Date(now()).toISOString();
              if (current) {
                Object.assign(current, {
                  content: validated.value!.content,
                  updatedAt: timestamp,
                });
                response = { status: 200, body: { data: current } };
              } else {
                const id = draft.nextNoteId;
                if (
                  !Number.isSafeInteger(id + 1) ||
                  draft.notes.some((note) => note.id === id)
                )
                  fail(409, 'CONFLICT', '새 메모를 등록할 수 없습니다.');
                const note: ItemNote = {
                  id,
                  itemId,
                  content: validated.value!.content,
                  authorId: author.id,
                  authorName: author.name,
                  createdAt: timestamp,
                  updatedAt: timestamp,
                };
                draft.nextNoteId += 1;
                draft.notes.push(note);
                response = { status: 201, body: { data: note } };
              }
            };
            response = {
              status:
                request.method === 'POST'
                  ? 201
                  : request.method === 'DELETE'
                  ? 204
                  : 200,
            };
          }
        } else if (adminMutation) {
          requirePermission(actor, 'admins.manage');
          validateKeys(query, []);
          const creating = request.path === '/admins';
          const resetting =
            !creating && request.path.endsWith('/reset-password');
          const id = creating
            ? undefined
            : resourceId('/admins/' + request.path.split('/')[2]);
          const body =
            resetting && request.body === undefined
              ? {}
              : bodyObject(request.body);
          const validated = creating ? validateAdminCreate(body) : undefined;
          if (validated) validateFields(validated.fields);
          if (resetting) validateKeys(body as Record<string, string>, []);
          if (!creating && !resetting) {
            validateKeys(body as Record<string, string>, [
              ...ADMIN_UPDATE_FIELDS,
            ]);
            if (!Object.keys(body).length)
              invalid('body', '변경할 값을 입력해 주세요.');
          }
          const password =
            creating || resetting ? temporaryPassword() : undefined;
          const salt = password ? createPasswordSalt() : undefined;
          const passwordHash =
            password && salt ? await hashPassword(password, salt) : undefined;
          mutation = (draft) => {
            const actingAdmin = mutationActor(draft, 'admins.manage');
            if (creating) {
              const values = validated!.value!;
              if (
                draft.admins.some(
                  (entry) => entry.email.toLowerCase() === values.email
                )
              )
                fail(409, 'EMAIL_TAKEN', '이미 사용 중인 이메일입니다.');
              const nextId =
                draft.admins.reduce(
                  (max, entry) => Math.max(max, entry.id),
                  0
                ) + 1;
              if (!Number.isSafeInteger(nextId))
                fail(409, 'CONFLICT', '새 관리자를 등록할 수 없습니다.');
              const admin: Admin = {
                id: nextId,
                ...values,
                status: 'active',
                createdAt: new Date(now()).toISOString(),
                lastLoginAt: null,
                passwordChangedAt: null,
              };
              draft.admins.push(admin);
              draft.credentials.push({
                adminId: nextId,
                salt: salt!,
                passwordHash: passwordHash!,
                mustChangePassword: true,
              });
              response = {
                status: 201,
                body: { data: { admin, tempPassword: password } },
              };
              return;
            }
            const target = draft.admins.find((entry) => entry.id === id);
            if (!target) fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
            if (resetting) {
              const credential = draft.credentials.find(
                (entry) => entry.adminId === id
              );
              if (!credential)
                fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
              Object.assign(credential, {
                salt,
                passwordHash,
                mustChangePassword: true,
              });
              target.passwordChangedAt = null;
              draft.sessions = draft.sessions.filter(
                (entry) => entry.adminId !== id
              );
              response = {
                status: 200,
                body: { data: { tempPassword: password } },
              };
              return;
            }
            const update = validateAdminUpdate({
              name: target.name,
              role: target.role,
              status: target.status,
              ...body,
            });
            validateFields(update.fields);
            const values = update.value!;
            const roleChanged = values.role !== target.role;
            const statusChanged = values.status !== target.status;
            if (
              target.role === 'super' &&
              target.status === 'active' &&
              (values.role !== 'super' || values.status !== 'active') &&
              draft.admins.filter(
                (entry) => entry.role === 'super' && entry.status === 'active'
              ).length <= 1
            )
              fail(
                409,
                'LAST_SUPER_ADMIN',
                '마지막 활성 최고관리자는 변경할 수 없습니다.'
              );
            if (target.id === actingAdmin.id && (roleChanged || statusChanged))
              fail(
                409,
                'SELF_CHANGE_FORBIDDEN',
                '본인의 역할이나 상태는 변경할 수 없습니다.'
              );
            Object.assign(target, values);
            if (roleChanged || statusChanged)
              draft.sessions = draft.sessions.filter(
                (entry) => entry.adminId !== id
              );
            response = { status: 200, body: { data: target } };
          };
          response = { status: creating ? 201 : 200 };
        } else if (itemMutation) {
          const bulk = request.path === '/items/bulk-status';
          const permission: Permission = bulk
            ? 'items.bulkUpdate'
            : request.method === 'POST'
            ? 'items.create'
            : request.method === 'DELETE'
            ? 'items.delete'
            : 'items.update';
          requirePermission(actor, permission);
          validateKeys(query, []);
          const id =
            bulk || request.method === 'POST'
              ? undefined
              : resourceId(request.path);
          const body = bodyObject(request.body);
          mutation = (draft) => {
            mutationActor(draft, permission);
            if (bulk) {
              validateKeys(body as Record<string, string>, ['ids', 'status']);
              const ids = body.ids;
              if (
                !Array.isArray(ids) ||
                !ids.length ||
                ids.length > 100 ||
                ids.some(
                  (value) => !Number.isSafeInteger(value) || value <= 0
                ) ||
                new Set(ids).size !== ids.length
              ) {
                invalid('ids', '서로 다른 항목을 1~100개 선택해 주세요.');
              }
              if (!ITEM_STATUSES.includes(body.status as ItemStatus))
                invalid('status', '상태를 선택해 주세요.');
              const rows = ids.map((value) =>
                draft.items.find((entry) => entry.id === value)
              );
              if (rows.some((entry) => !entry))
                fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
              const updatedAt = new Date(now()).toISOString();
              rows.forEach((entry) => {
                if (entry)
                  Object.assign(entry, { status: body.status, updatedAt });
              });
              response = {
                status: 200,
                body: { data: { updated: rows.length } },
              };
              return;
            }
            const current =
              id === undefined
                ? undefined
                : draft.items.find((entry) => entry.id === id);
            if (id !== undefined && !current)
              fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
            if (request.method === 'DELETE') {
              validateKeys(body as Record<string, string>, ['name']);
              if (typeof body.name !== 'string' || body.name !== current?.name)
                invalid('name', '항목 이름을 정확히 입력해 주세요.');
              draft.items = draft.items.filter((entry) => entry.id !== id);
              draft.notes = draft.notes.filter((note) => note.itemId !== id);
              const detached = new Set(
                draft.attachments
                  .filter((attachment) => attachment.itemId === id)
                  .map((attachment) => attachment.uploadId)
              );
              draft.attachments = draft.attachments.filter(
                (attachment) => attachment.itemId !== id
              );
              pruneUnreferencedUploads(draft, detached);
              response = { status: 204 };
              return;
            }
            Object.keys(body).forEach((key) => {
              if (!ITEM_FIELDS.includes(key as keyof ItemInput))
                invalid(key, '변경할 수 없는 항목입니다.');
            });
            if (current && !Object.keys(body).length)
              invalid('body', '변경할 값을 입력해 주세요.');
            const prior = current
              ? Object.fromEntries(
                  ITEM_FIELDS.map((key) => [key, current[key]])
                )
              : {};
            const validated = validateItem({ ...prior, ...body });
            validateFields(validated.fields);
            const values = validated.value!;
            const category = draft.categories.find(
              (entry) => entry.id === values.categoryId
            );
            if (
              !category ||
              (!category.isActive &&
                (!current || current.categoryId !== category.id))
            )
              invalid('categoryId', '사용 중인 분류를 선택해 주세요.');
            const updatedAt = new Date(now()).toISOString();
            if (current) {
              Object.assign(current, values, { updatedAt });
              response = { status: 200, body: { data: current } };
            } else {
              const nextId = draft.nextItemId;
              const nextCode = `ITEM-${String(nextId).padStart(4, '0')}`;
              if (
                !Number.isSafeInteger(nextId + 1) ||
                draft.items.some(
                  (entry) => entry.id === nextId || entry.code === nextCode
                )
              )
                fail(409, 'CONFLICT', '새 항목을 등록할 수 없습니다.');
              const item: Item = {
                ...values,
                id: nextId,
                code: nextCode,
                usage: 0,
                createdAt: updatedAt,
                updatedAt,
              };
              draft.nextItemId += 1;
              draft.items.push(item);
              response = { status: 201, body: { data: item } };
            }
          };
          response = {
            status:
              request.method === 'POST' && !bulk
                ? 201
                : request.method === 'DELETE'
                ? 204
                : 200,
          };
        } else if (categoryMutation) {
          requirePermission(actor, 'categories.manage');
          validateKeys(query, []);
          const id =
            request.method === 'POST' ? undefined : resourceId(request.path);
          const body =
            request.method === 'DELETE' ? undefined : bodyObject(request.body);
          mutation = (draft) => {
            mutationActor(draft, 'categories.manage');
            const current =
              id === undefined
                ? undefined
                : draft.categories.find((entry) => entry.id === id);
            if (id !== undefined && !current) {
              fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
            }
            if (request.method === 'DELETE') {
              if (draft.items.some((item) => item.categoryId === id)) {
                fail(
                  409,
                  'CATEGORY_IN_USE',
                  '사용 중인 분류는 삭제할 수 없습니다.'
                );
              }
              draft.categories = draft.categories.filter(
                (entry) => entry.id !== id
              );
              response = { status: 204 };
              return;
            }
            if (!body) return invalid('body', '요청 본문이 올바르지 않습니다.');
            if (
              current &&
              body.code !== undefined &&
              body.code !== current.code
            ) {
              invalid('code', '코드는 변경할 수 없습니다.');
            }
            const values: CategoryInput = {
              code: (body.code === undefined
                ? current?.code
                : body.code) as string,
              name: (body.name === undefined
                ? current?.name
                : body.name) as string,
              sortOrder: (body.sortOrder === undefined
                ? current?.sortOrder
                : body.sortOrder) as number,
              isActive: (body.isActive === undefined
                ? current?.isActive
                : body.isActive) as boolean,
              description: (body.description === undefined
                ? current?.description
                : body.description) as string,
            };
            validateFields(validateCategory(values));
            if (
              draft.categories.some(
                (entry) =>
                  entry.id !== current?.id && entry.code === values.code
              )
            ) {
              invalid('code', '이미 사용 중인 코드입니다.');
            }
            if (current) {
              Object.assign(current, values, { name: values.name.trim() });
              response = { status: 200, body: { data: current } };
            } else {
              const nextId = draft.nextCategoryId;
              if (
                !Number.isSafeInteger(nextId + 1) ||
                draft.categories.some((entry) => entry.id === nextId)
              ) {
                fail(
                  409,
                  'CONFLICT',
                  '새 분류를 등록할 수 없습니다. 데모를 초기화해 주세요.'
                );
              }
              const category: Category = {
                id: nextId,
                ...values,
                name: values.name.trim(),
                createdAt: new Date(now()).toISOString(),
              };
              draft.categories.push(category);
              draft.nextCategoryId += 1;
              response = { status: 201, body: { data: category } };
            }
          };
          response = {
            status:
              request.method === 'POST'
                ? 201
                : request.method === 'DELETE'
                ? 204
                : 200,
          };
        } else if (planMutation) {
          requirePermission(actor, 'plans.update');
          validateKeys(query, []);
          const id = resourceId(request.path);
          const body = bodyObject(request.body);
          mutation = (draft) => {
            mutationActor(draft, 'plans.update');
            const current = draft.plans.find((entry) => entry.id === id);
            if (!current) fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
            if (body.code !== undefined && body.code !== current.code) {
              invalid('code', '코드는 변경할 수 없습니다.');
            }
            const values: PlanInput = {
              name: (body.name === undefined
                ? current.name
                : body.name) as string,
              unitPrice: (body.unitPrice === undefined
                ? current.unitPrice
                : body.unitPrice) as number,
              unitCost: (body.unitCost === undefined
                ? current.unitCost
                : body.unitCost) as number,
            };
            validateFields(validatePlan(values));
            Object.assign(current, values, {
              name: values.name.trim(),
              updatedAt: new Date(now()).toISOString(),
            });
            response = { status: 200, body: { data: current } };
          };
          response = { status: 200 };
        } else if (passwordChange) {
          const body = bodyObject(request.body);
          const password = stringField(body, 'newPassword');
          if (!isValidPassword(password))
            invalid('newPassword', PASSWORD_RULE_MESSAGE);
          const userId = actor.id;
          const credential = state.credentials.find(
            (entry) => entry.adminId === userId
          );
          if (!credential) fail(401, 'UNAUTHORIZED', '다시 로그인해 주세요.');
          if (
            !actor.mustChangePassword &&
            (typeof body.currentPassword !== 'string' ||
              !(await verifyPassword(body.currentPassword, credential)))
          )
            invalid('currentPassword', '현재 비밀번호가 올바르지 않습니다.');
          if (await verifyPassword(password, credential))
            fail(409, 'SAME_PASSWORD', '현재와 다른 비밀번호를 입력해 주세요.');
          const salt = createPasswordSalt();
          const passwordHash = await hashPassword(password, salt);
          mutation = (draft) => {
            const { admin: targetAdmin, credential: targetCredential } =
              verifiedAccount(draft, credential, state.seededAt);
            const currentSession = draft.sessions.find(
              (entry) =>
                entry.accessToken === session.accessToken &&
                entry.adminId === userId
            );
            if (!currentSession)
              fail(401, 'UNAUTHORIZED', '다시 로그인해 주세요.');
            if (currentSession.accessExpiresAt <= now())
              fail(401, 'TOKEN_EXPIRED', '로그인 시간이 만료되었습니다.');
            if (
              targetCredential.mustChangePassword !==
              credential.mustChangePassword
            ) {
              fail(
                409,
                'CONFLICT',
                '다른 탭에서 로그인 정보가 변경되었습니다. 다시 시도해 주세요.'
              );
            }
            Object.assign(targetCredential, {
              salt,
              passwordHash,
              mustChangePassword: false,
            });
            targetAdmin.passwordChangedAt = new Date(now()).toISOString();
          };
          response = { status: 204 };
        } else if (request.path === '/me') {
          validateKeys(query, []);
          response = { status: 200, body: { data: actor } };
        } else if (request.path === '/dashboard') {
          requirePermission(actor, 'dashboard.view');
          validateKeys(query, []);
          const byStatus = { active: 0, pending: 0, paused: 0, closed: 0 };
          state.items.forEach((item) => {
            byStatus[item.status] += 1;
          });
          response = {
            status: 200,
            body: {
              data: {
                itemCounts: { total: state.items.length, byStatus },
                amountTotal: state.items.reduce(
                  (sum, item) => sum + item.amount,
                  0
                ),
                topUsage: [...state.items]
                  .sort((a, b) => b.usage - a.usage || a.id - b.id)
                  .slice(0, 5)
                  .map(({ id, name, usage, limit }) => ({
                    id,
                    name,
                    usage,
                    limit,
                  })),
                livePosts: state.posts.filter(
                  (post) =>
                    postAt(post, timestamp, state.uploads).state === 'live'
                ).length,
                ...(can(actor, 'auditLogs.view')
                  ? { recentLogs: byNewest(state.auditLogs).slice(0, 5) }
                  : {}),
              },
            },
          };
        } else if (request.path === '/items') {
          requirePermission(actor, 'items.view');
          response = { status: 200, body: readItems(state, rawQuery) };
        } else if (request.path === '/categories') {
          requirePermission(actor, 'categories.view');
          validateKeys(query, []);
          response = {
            status: 200,
            body: allData(
              [...state.categories].sort(
                (a, b) => a.sortOrder - b.sortOrder || a.id - b.id
              )
            ),
          };
        } else if (request.path === '/plans') {
          requirePermission(actor, 'plans.view');
          validateKeys(query, []);
          response = { status: 200, body: allData(state.plans) };
        } else if (request.path === '/posts') {
          requirePermission(actor, 'posts.view');
          response = {
            status: 200,
            body: readPosts(state, rawQuery, timestamp),
          };
        } else if (request.path === '/admins') {
          requirePermission(actor, 'admins.view');
          response = { status: 200, body: readAdmins(state, rawQuery) };
        } else if (request.path === '/audit-logs') {
          requirePermission(actor, 'auditLogs.view');
          response = {
            status: 200,
            body: readAuditLogs(state, rawQuery, timestamp),
          };
        } else if (request.path === '/analytics/items') {
          requirePermission(actor, 'items.view');
          validateKeys(query, ['range']);
          response = {
            status: 200,
            body: {
              data: itemAnalytics(
                state,
                parseItemAnalyticsRange(query.range),
                timestamp
              ),
            },
          };
        } else if (request.path === '/analytics/audit-logs') {
          requirePermission(actor, 'auditLogs.view');
          validateKeys(query, ['range']);
          response = {
            status: 200,
            body: {
              data: auditAnalytics(
                state,
                parseAuditAnalyticsRange(query.range),
                timestamp
              ),
            },
          };
        } else {
          validateKeys(query, []);
          const [resource, rawId] = request.path.slice(1).split('/');
          const permission: Permission =
            resource === 'items'
              ? 'items.view'
              : resource === 'posts'
              ? 'posts.view'
              : resource === 'admins'
              ? 'admins.view'
              : 'auditLogs.view';
          requirePermission(actor, permission);
          if (!/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(Number(rawId)))
            fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
          const id = Number(rawId);
          if (
            resource === 'admins' &&
            actor.role !== 'super' &&
            actor.id !== id
          )
            fail(403, 'FORBIDDEN', '본인 정보만 조회할 수 있습니다.');
          const post =
            resource === 'posts'
              ? state.posts.find((entry) => entry.id === id)
              : undefined;
          const data =
            resource === 'items'
              ? state.items.find((entry) => entry.id === id)
              : resource === 'posts'
              ? post && postAt(post, timestamp, state.uploads)
              : resource === 'admins'
              ? state.admins.find((entry) => entry.id === id)
              : state.auditLogs.find((entry) => entry.id === id);
          if (!data) fail(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');
          response = { status: 200, body: { data } };
        }
      }
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
      response = errorResponse(error);
    }

    if (mutation || shouldAudit) {
      try {
        db.transaction((draft) => {
          const prior = shouldAudit ? auditRecord(draft, request) : undefined;
          mutation?.(draft);
          if (shouldAudit)
            appendAudit(draft, request, response, actor, now(), prior);
        });
        afterCommit?.();
      } catch (cause) {
        const error =
          cause instanceof DemoExportLimitError
            ? new RequestError(cause.status, cause.code, cause.message)
            : cause;
        let persistenceError = error;
        if (error instanceof RequestError) {
          response = errorResponse(error);
          if (!shouldAudit) return response;
          // The failed transaction discarded every draft write. Persist only
          // the rejected attempt, without retrying its obsolete mutation.
          try {
            db.transaction((draft) => {
              appendAudit(
                draft,
                request,
                response,
                request.path === '/auth/login' ? null : actor,
                now()
              );
            });
            return response;
          } catch (auditError) {
            persistenceError = auditError;
          }
        }
        if (
          (persistenceError as { code?: string })?.code !== 'DEMO_STORAGE_FULL'
        )
          throw persistenceError;
        return storageFailureResponse();
      }
    }
    return response;
  }

  return {
    handle(request: DemoRequest): Promise<DemoResponse> {
      // Password hashing is asynchronous; serialize commits so a late login or
      // refresh cannot overwrite a logout or another password change.
      const result = pending
        .then(() => execute(request))
        .catch((error) => {
          // read() can also fail while synchronizing another tab's persisted state.
          if ((error as { code?: string })?.code === 'DEMO_STORAGE_FULL')
            return storageFailureResponse();
          throw error;
        });
      pending = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    },
  };
}
