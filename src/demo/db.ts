import type {
  Admin,
  AuditLog,
  Category,
  Item,
  ItemNote,
  Plan,
} from '../api/contracts';
import type {
  DemoAttachment,
  DemoCredential,
  DemoExportJob,
  DemoPost,
  DemoSession,
  DemoState,
  DemoUpload,
} from './models';
import { createSeed, createSeedSnapshot } from './seed';
import { AUDIT_METHODS, isAuditErrorCode } from '../shared/auditLogs';
import { NOTE_MAX_LENGTH } from '../shared/notes';
import { validatePost } from '../shared/posts';
import {
  EXPORT_JOB_TTL_MS,
  EXPORT_JOB_HANDOFF_GRACE_MS,
  ITEM_EXPORT_HEADERS,
  MAX_EXPORT_JOBS_PER_OWNER,
  MAX_EXPORT_ROWS,
} from '../shared/exports';
import {
  isUploadDataUrl,
  isValidUploadName,
  UPLOAD_RULES,
} from '../shared/uploads';
import { DEMO_STORAGE_KEY } from './storage';

export type { DemoCredential, DemoSession, DemoState } from './models';
export { DEMO_STORAGE_KEY } from './storage';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface DemoDatabase {
  /** Refresh from storage, then return a detached JSON snapshot. */
  read(): DemoState;
  /**
   * Apply a synchronous callback to the latest stored snapshot and commit atomically.
   * Sequential tab writes are preserved; this is not a cross-tab lock or CAS.
   */
  transaction<T>(change: (draft: DemoState) => T): T;
  /** Replace only this demo's namespace, using the current injected clock. */
  reset(): Promise<void>;
}

export class DemoStorageError extends Error {
  readonly code = 'DEMO_STORAGE_FULL';
  readonly status = 507;

  constructor() {
    super('데모 저장 공간이 가득 찼습니다. 데모 초기화를 해 주세요.');
    this.name = 'DemoStorageError';
  }
}

export class DemoExportLimitError extends Error {
  readonly code = 'EXPORT_LIMIT_REACHED';
  readonly status = 429;

  constructor() {
    super(
      '내보내기 보관 한도에 도달했습니다. 1분 정도 후 다시 시도해 주세요. 오래된 작업은 자동으로 정리됩니다.'
    );
    this.name = 'DemoExportLimitError';
  }
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isBoolean = (value: unknown): value is boolean =>
  typeof value === 'boolean';
const isInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isId = (value: unknown): value is number => isInteger(value) && value > 0;
const isNullableString = (value: unknown) => value === null || isString(value);
const isRole = (value: unknown) =>
  isString(value) && ['super', 'admin', 'manager'].includes(value);
const isAdminStatus = (value: unknown) =>
  isString(value) && ['active', 'inactive', 'deleted'].includes(value);
const isItemStatus = (value: unknown) =>
  isString(value) && ['active', 'pending', 'paused', 'closed'].includes(value);
const isPostState = (value: unknown) =>
  isString(value) && ['scheduled', 'live', 'ended', 'paused'].includes(value);

function record(
  value: unknown,
  keys: string[],
  optionalKeys?: string[]
): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const actualKeys = Object.keys(value);
  const optionalCount =
    optionalKeys?.filter((key) =>
      Object.prototype.hasOwnProperty.call(value, key)
    ).length ?? 0;
  return (
    actualKeys.length === keys.length + optionalCount &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}

function isTimestamp(value: unknown): value is string {
  if (!isString(value)) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString() === value;
}

const isNullableTimestamp = (value: unknown) =>
  value === null || isTimestamp(value);

function isDateOnly(value: unknown): boolean {
  if (value === null) return true;
  if (!isString(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function isAdmin(value: unknown): value is Admin {
  return (
    record(value, [
      'id',
      'email',
      'name',
      'role',
      'status',
      'createdAt',
      'lastLoginAt',
      'passwordChangedAt',
    ]) &&
    isId(value.id) &&
    isString(value.email) &&
    /^\S+@\S+\.\S+$/.test(value.email) &&
    isString(value.name) &&
    isRole(value.role) &&
    isAdminStatus(value.status) &&
    isTimestamp(value.createdAt) &&
    isNullableTimestamp(value.lastLoginAt) &&
    isNullableTimestamp(value.passwordChangedAt)
  );
}

function isCredential(value: unknown): value is DemoCredential {
  return (
    record(value, ['adminId', 'salt', 'passwordHash', 'mustChangePassword']) &&
    isId(value.adminId) &&
    isString(value.salt) &&
    /^[a-f0-9]{32}$/.test(value.salt) &&
    isString(value.passwordHash) &&
    /^[a-f0-9]{64}$/.test(value.passwordHash) &&
    isBoolean(value.mustChangePassword)
  );
}

function isSession(value: unknown): value is DemoSession {
  return (
    record(value, [
      'accessToken',
      'refreshToken',
      'adminId',
      'accessExpiresAt',
      'refreshExpiresAt',
    ]) &&
    isString(value.accessToken) &&
    value.accessToken.length > 0 &&
    isString(value.refreshToken) &&
    value.refreshToken.length > 0 &&
    isId(value.adminId) &&
    isInteger(value.accessExpiresAt) &&
    isInteger(value.refreshExpiresAt) &&
    value.refreshExpiresAt >= value.accessExpiresAt
  );
}

function isItem(value: unknown): value is Item {
  return (
    record(value, [
      'id',
      'code',
      'name',
      'categoryId',
      'status',
      'ownerName',
      'ownerEmail',
      'ownerPhone',
      'amount',
      'usage',
      'limit',
      'startDate',
      'memo',
      'createdAt',
      'updatedAt',
    ]) &&
    isId(value.id) &&
    isString(value.code) &&
    isString(value.name) &&
    isId(value.categoryId) &&
    isItemStatus(value.status) &&
    isString(value.ownerName) &&
    isString(value.ownerEmail) &&
    isString(value.ownerPhone) &&
    isInteger(value.amount) &&
    isInteger(value.usage) &&
    isInteger(value.limit) &&
    isDateOnly(value.startDate) &&
    isString(value.memo) &&
    value.memo.length <= 200 &&
    isTimestamp(value.createdAt) &&
    isTimestamp(value.updatedAt)
  );
}

function isNote(value: unknown): value is ItemNote {
  return (
    record(value, [
      'id',
      'itemId',
      'content',
      'authorId',
      'authorName',
      'createdAt',
      'updatedAt',
    ]) &&
    isId(value.id) &&
    isId(value.itemId) &&
    isString(value.content) &&
    value.content.trim().length > 0 &&
    value.content.length <= NOTE_MAX_LENGTH &&
    isId(value.authorId) &&
    isString(value.authorName) &&
    isTimestamp(value.createdAt) &&
    isTimestamp(value.updatedAt) &&
    value.updatedAt >= value.createdAt
  );
}

function isCategory(value: unknown): value is Category {
  return (
    record(value, [
      'id',
      'code',
      'name',
      'sortOrder',
      'isActive',
      'description',
      'createdAt',
    ]) &&
    isId(value.id) &&
    isString(value.code) &&
    isString(value.name) &&
    isInteger(value.sortOrder) &&
    isBoolean(value.isActive) &&
    isString(value.description) &&
    isTimestamp(value.createdAt)
  );
}

function isPlan(value: unknown): value is Plan {
  return (
    record(value, [
      'id',
      'code',
      'name',
      'unitPrice',
      'unitCost',
      'updatedAt',
    ]) &&
    isId(value.id) &&
    isString(value.code) &&
    isString(value.name) &&
    isInteger(value.unitPrice) &&
    isInteger(value.unitCost) &&
    isTimestamp(value.updatedAt)
  );
}

function isPost(value: unknown): value is DemoPost {
  return (
    record(value, [
      'id',
      'title',
      'type',
      'body',
      'imageUploadId',
      'linkUrl',
      'startAt',
      'endAt',
      'isActive',
      'state',
      'createdBy',
      'createdAt',
    ]) &&
    isId(value.id) &&
    isString(value.title) &&
    (value.type === 'text' || value.type === 'image') &&
    isString(value.body) &&
    (value.imageUploadId === null || isId(value.imageUploadId)) &&
    isNullableString(value.linkUrl) &&
    isTimestamp(value.startAt) &&
    isTimestamp(value.endAt) &&
    value.startAt < value.endAt &&
    isBoolean(value.isActive) &&
    isPostState(value.state) &&
    record(value.createdBy, ['id', 'name']) &&
    isId(value.createdBy.id) &&
    isString(value.createdBy.name) &&
    isTimestamp(value.createdAt) &&
    !Object.keys(
      validatePost({
        title: value.title,
        type: value.type,
        body: value.body,
        imageUploadId: value.imageUploadId,
        linkUrl: value.linkUrl,
        startAt: value.startAt,
        endAt: value.endAt,
        isActive: value.isActive,
      }).fields
    ).length
  );
}

function isUpload(value: unknown): value is DemoUpload {
  if (
    !record(value, [
      'id',
      'name',
      'size',
      'mimeType',
      'purpose',
      'ownerId',
      'createdAt',
      'dataUrl',
    ]) ||
    !isId(value.id) ||
    !isId(value.ownerId) ||
    !isValidUploadName(value.name) ||
    !isInteger(value.size) ||
    !isString(value.mimeType) ||
    !isTimestamp(value.createdAt) ||
    (value.purpose !== 'item-attachment' && value.purpose !== 'post-image')
  )
    return false;
  const rule = UPLOAD_RULES[value.purpose];
  return (
    value.size <= rule.maxBytes &&
    rule.mimeTypes.includes(value.mimeType) &&
    isUploadDataUrl(value.dataUrl, value.mimeType, value.size)
  );
}

function isAttachment(value: unknown): value is DemoAttachment {
  return (
    record(value, ['id', 'itemId', 'uploadId', 'createdAt']) &&
    isId(value.id) &&
    isId(value.itemId) &&
    isId(value.uploadId) &&
    isTimestamp(value.createdAt)
  );
}

function isExportJob(value: unknown): value is DemoExportJob {
  if (
    !record(value, [
      'id',
      'resource',
      'status',
      'fileName',
      'createdAt',
      'ownerId',
      'readyAt',
      'downloadName',
      'snapshot',
      'csv',
    ]) ||
    !isId(value.id) ||
    !isId(value.ownerId) ||
    value.resource !== 'items' ||
    !isTimestamp(value.createdAt) ||
    !isTimestamp(value.readyAt) ||
    value.readyAt < value.createdAt ||
    !isString(value.downloadName) ||
    !/^just-admin_items_\d{8}-\d{4}\.csv$/.test(value.downloadName)
  )
    return false;
  if (value.status === 'PENDING')
    return (
      value.fileName === null &&
      value.csv === null &&
      Array.isArray(value.snapshot) &&
      value.snapshot.length >= 1 &&
      value.snapshot.length <= MAX_EXPORT_ROWS + 1 &&
      value.snapshot.every(
        (row) =>
          Array.isArray(row) &&
          row.length === ITEM_EXPORT_HEADERS.length &&
          row.every(
            (cell) =>
              isString(cell) ||
              (typeof cell === 'number' && Number.isFinite(cell))
          )
      )
    );
  if (value.status === 'SUCCESS')
    return (
      value.fileName === value.downloadName &&
      value.snapshot === null &&
      isString(value.csv) &&
      value.csv.startsWith('\uFEFF') &&
      value.csv.endsWith('\r\n')
    );
  return (
    value.status === 'FAILURE' &&
    value.fileName === null &&
    value.snapshot === null &&
    value.csv === null
  );
}

function isAuditLog(value: unknown): value is AuditLog {
  return (
    record(
      value,
      [
        'id',
        'actorId',
        'actorEmail',
        'actorName',
        'method',
        'path',
        'params',
        'statusCode',
        'ip',
        'createdAt',
      ],
      ['errorCode']
    ) &&
    isId(value.id) &&
    (value.actorId === null || isId(value.actorId)) &&
    isNullableString(value.actorEmail) &&
    isNullableString(value.actorName) &&
    AUDIT_METHODS.some((method) => method === value.method) &&
    isString(value.path) &&
    value.path.startsWith('/') &&
    isNullableString(value.params) &&
    (value.params === null ||
      new TextEncoder().encode(value.params as string).length <= 2048) &&
    isInteger(value.statusCode) &&
    value.statusCode >= 100 &&
    value.statusCode <= 599 &&
    (value.errorCode === undefined ||
      (value.statusCode >= 400 && isAuditErrorCode(value.errorCode))) &&
    isString(value.ip) &&
    isTimestamp(value.createdAt)
  );
}

function arrayOf<T>(
  value: unknown,
  check: (entry: unknown) => entry is T
): value is T[] {
  return Array.isArray(value) && value.every(check);
}

function unique<T>(values: T[]): boolean {
  return new Set(values).size === values.length;
}

/** Reject incomplete or foreign snapshots rather than trusting a version number alone. */
function isDemoState(value: unknown): value is DemoState {
  if (
    !record(value, [
      'version',
      'seededAt',
      'nextItemId',
      'nextNoteId',
      'nextUploadId',
      'nextAttachmentId',
      'nextPostId',
      'nextCategoryId',
      'nextExportId',
      'admins',
      'credentials',
      'sessions',
      'items',
      'notes',
      'uploads',
      'attachments',
      'categories',
      'plans',
      'posts',
      'auditLogs',
      'exports',
    ]) ||
    value.version !== 1 ||
    !isTimestamp(value.seededAt) ||
    !isId(value.nextItemId) ||
    !isId(value.nextNoteId) ||
    !isId(value.nextUploadId) ||
    !isId(value.nextAttachmentId) ||
    !isId(value.nextPostId) ||
    !isId(value.nextCategoryId) ||
    !isId(value.nextExportId) ||
    !arrayOf(value.admins, isAdmin) ||
    !arrayOf(value.credentials, isCredential) ||
    !arrayOf(value.sessions, isSession) ||
    !arrayOf(value.items, isItem) ||
    !arrayOf(value.notes, isNote) ||
    !arrayOf(value.uploads, isUpload) ||
    !arrayOf(value.attachments, isAttachment) ||
    !arrayOf(value.categories, isCategory) ||
    !arrayOf(value.plans, isPlan) ||
    !arrayOf(value.posts, isPost) ||
    !arrayOf(value.auditLogs, isAuditLog) ||
    !arrayOf(value.exports, isExportJob)
  )
    return false;

  const adminIds = new Set(value.admins.map((admin) => admin.id));
  const categoryIds = new Set(value.categories.map((category) => category.id));
  const nextItemId = value.nextItemId;
  const nextNoteId = value.nextNoteId;
  const itemIds = new Set(value.items.map((item) => item.id));
  const uploads = new Map(value.uploads.map((upload) => [upload.id, upload]));
  const nextUploadId = value.nextUploadId;
  const nextAttachmentId = value.nextAttachmentId;
  const nextPostId = value.nextPostId;
  const nextCategoryId = value.nextCategoryId;
  const nextExportId = value.nextExportId;
  const referencedUploads = [
    ...value.attachments.map((attachment) => attachment.uploadId),
    ...value.posts.flatMap((post) =>
      post.imageUploadId === null ? [] : [post.imageUploadId]
    ),
  ];
  return (
    unique(value.admins.map((admin) => admin.id)) &&
    unique(value.admins.map((admin) => admin.email.toLowerCase())) &&
    unique(value.credentials.map((credential) => credential.adminId)) &&
    value.credentials.length === value.admins.length &&
    value.credentials.every((credential) => adminIds.has(credential.adminId)) &&
    unique(value.sessions.map((session) => session.accessToken)) &&
    unique(value.sessions.map((session) => session.refreshToken)) &&
    value.sessions.every((session) => adminIds.has(session.adminId)) &&
    unique(value.categories.map((category) => category.id)) &&
    value.categories.every((category) => category.id < nextCategoryId) &&
    unique(value.categories.map((category) => category.code)) &&
    unique(value.items.map((item) => item.id)) &&
    value.items.every((item) => item.id < nextItemId) &&
    unique(value.items.map((item) => item.code)) &&
    unique(value.notes.map((note) => note.id)) &&
    value.notes.every(
      (note) =>
        note.id < nextNoteId &&
        itemIds.has(note.itemId) &&
        adminIds.has(note.authorId)
    ) &&
    unique(value.uploads.map((upload) => upload.id)) &&
    value.uploads.every(
      (upload) => upload.id < nextUploadId && adminIds.has(upload.ownerId)
    ) &&
    unique(value.attachments.map((attachment) => attachment.id)) &&
    value.attachments.every(
      (attachment) =>
        attachment.id < nextAttachmentId &&
        itemIds.has(attachment.itemId) &&
        uploads.get(attachment.uploadId)?.purpose === 'item-attachment'
    ) &&
    unique(referencedUploads) &&
    value.items.every((item) => categoryIds.has(item.categoryId)) &&
    unique(value.plans.map((plan) => plan.id)) &&
    unique(value.plans.map((plan) => plan.code)) &&
    unique(value.posts.map((post) => post.id)) &&
    value.posts.every(
      (post) =>
        post.id < nextPostId &&
        adminIds.has(post.createdBy.id) &&
        (post.imageUploadId === null ||
          (post.type === 'image' &&
            uploads.get(post.imageUploadId)?.purpose === 'post-image'))
    ) &&
    unique(value.auditLogs.map((log) => log.id)) &&
    unique(value.exports.map((job) => job.id)) &&
    value.exports.every(
      (job) => job.id < nextExportId && adminIds.has(job.ownerId)
    )
  );
}

/** Boot removes all orphans; entity deletion supplies only its detached upload IDs. */
export function pruneUnreferencedUploads(
  state: DemoState,
  candidates?: ReadonlySet<number>
): boolean {
  const referenced = new Set([
    ...state.attachments.map((attachment) => attachment.uploadId),
    ...state.posts.flatMap((post) =>
      post.imageUploadId === null ? [] : [post.imageUploadId]
    ),
  ]);
  const previous = state.uploads.length;
  state.uploads = state.uploads.filter(
    (upload) =>
      referenced.has(upload.id) || (candidates && !candidates.has(upload.id))
  );
  return previous !== state.uploads.length;
}

function clone<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

function decodeSnapshot(raw: string | null): unknown {
  try {
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Prefer terminal work, then abandoned pending snapshots, while preserving grace. */
function pruneExports(
  state: DemoState,
  now: number,
  protectedIds: ReadonlySet<number> = new Set()
): boolean {
  const previous = state.exports.length;
  const retained = state.exports.filter(
    (job) => Date.parse(job.createdAt) + EXPORT_JOB_TTL_MS > now
  );
  const owners = new Map<number, DemoExportJob[]>();
  retained.forEach((job) => {
    const jobs = owners.get(job.ownerId) ?? [];
    jobs.push(job);
    owners.set(job.ownerId, jobs);
  });
  const removed = new Set<number>();
  owners.forEach((jobs) => {
    let excess = jobs.length - MAX_EXPORT_JOBS_PER_OWNER;
    if (excess <= 0) return;
    const candidates = jobs
      .filter(
        (job) =>
          !protectedIds.has(job.id) &&
          Date.parse(job.readyAt) + EXPORT_JOB_HANDOFF_GRACE_MS <= now
      )
      .sort(
        (left, right) =>
          Number(left.status === 'PENDING') -
            Number(right.status === 'PENDING') ||
          Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
          left.id - right.id
      );
    candidates.forEach((job) => {
      if (excess > 0) {
        removed.add(job.id);
        excess -= 1;
      }
    });
  });
  state.exports = retained.filter((job) => !removed.has(job.id));
  return previous !== state.exports.length;
}

function cleanForCommit(
  state: DemoState,
  now: number,
  protectedExports?: ReadonlySet<number>
): void {
  if (!Number.isFinite(now))
    throw new TypeError('유효한 데모 기준 시각이 필요합니다.');
  pruneExports(state, now, protectedExports);
  state.sessions = state.sessions.filter(
    (session) => session.refreshExpiresAt > now
  );
  if (state.auditLogs.length > 1000) {
    const retainedIds = new Set(
      [...state.auditLogs]
        .sort(
          (left, right) =>
            Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
            right.id - left.id
        )
        .slice(0, 1000)
        .map((log) => log.id)
    );
    state.auditLogs = state.auditLogs.filter((log) => retainedIds.has(log.id));
  }
}

export async function createDemoDatabase({
  storage,
  now = Date.now,
}: {
  storage?: StorageLike;
  now?: () => number;
} = {}): Promise<DemoDatabase> {
  let target: StorageLike;
  try {
    target = storage ?? globalThis.localStorage;
  } catch {
    throw new DemoStorageError();
  }

  const readStored = () => {
    try {
      return target.getItem(DEMO_STORAGE_KEY);
    } catch {
      throw new DemoStorageError();
    }
  };

  // Prepare pristine hashes once so a corrupt snapshot can be re-seeded synchronously.
  const preparedSeed = await createSeed(now());
  let state: DemoState;
  let lastRaw: string | null = null;
  const persist = (
    next: DemoState,
    protectedExports?: ReadonlySet<number>,
    creatingOwners?: ReadonlySet<number>
  ): DemoState => {
    const committed = clone(next);
    cleanForCommit(committed, now(), protectedExports);
    creatingOwners?.forEach((ownerId) => {
      if (
        committed.exports.filter((job) => job.ownerId === ownerId).length >
        MAX_EXPORT_JOBS_PER_OWNER
      )
        throw new DemoExportLimitError();
    });
    const serialized = JSON.stringify(committed);
    try {
      target.setItem(DEMO_STORAGE_KEY, serialized);
    } catch {
      throw new DemoStorageError();
    }
    lastRaw = serialized;
    return committed;
  };

  // Hash preparation awaits Web Crypto. Read again afterward, never an earlier snapshot.
  const saved = readStored();
  const restored = decodeSnapshot(saved);
  if (isDemoState(restored)) {
    state = clone(restored);
    lastRaw = saved;
    const cleaned = clone(state);
    const uploadsPruned = pruneUnreferencedUploads(cleaned);
    const exportsPruned = pruneExports(cleaned, now());
    if (uploadsPruned || exportsPruned) state = persist(cleaned);
  } else {
    state = persist(createSeedSnapshot(now(), preparedSeed.credentials));
  }

  const refreshFromStorage = (persistRecovery = true): DemoState => {
    const raw = readStored();
    if (raw === lastRaw) return state;
    const latest = decodeSnapshot(raw);
    if (isDemoState(latest)) {
      state = clone(latest);
      lastRaw = raw;
    } else {
      // Failed persistence leaves both memory and lastRaw at their last accepted values.
      const recovered = createSeedSnapshot(now(), preparedSeed.credentials);
      if (!persistRecovery) return recovered;
      state = persist(recovered);
    }
    return state;
  };
  let changing = false;
  let resetting: Promise<void> | null = null;

  return {
    read: () => {
      refreshFromStorage();
      return clone(state);
    },
    transaction: <T>(change: (draft: DemoState) => T): T => {
      if (changing || resetting)
        throw new Error('진행 중인 데모 변경이 있습니다.');
      changing = true;
      try {
        // A corrupt external snapshot and this change are recovered in one commit.
        const draft = clone(refreshFromStorage(false));
        const previousExports = new Map(
          draft.exports.map((job) => [job.id, job.status])
        );
        const result = change(draft);
        if (
          result &&
          typeof (result as { then?: unknown }).then === 'function'
        ) {
          throw new TypeError('데모 transaction 콜백은 동기 함수여야 합니다.');
        }
        if (!isDemoState(draft))
          throw new TypeError('잘못된 데모 데이터 변경입니다.');
        const detachedResult = clone(result);
        const protectedExports = new Set<number>();
        const creatingOwners = new Set<number>();
        draft.exports.forEach((job) => {
          if (!previousExports.has(job.id)) {
            creatingOwners.add(job.ownerId);
            protectedExports.add(job.id);
          } else if (previousExports.get(job.id) !== job.status)
            protectedExports.add(job.id);
        });
        state = persist(draft, protectedExports, creatingOwners);
        return detachedResult;
      } finally {
        changing = false;
      }
    },
    reset: () => {
      if (changing)
        return Promise.reject(new Error('진행 중인 데모 변경이 있습니다.'));
      if (!resetting) {
        resetting = (async () => {
          const next = await createSeed(now());
          state = persist(next);
        })().finally(() => {
          resetting = null;
        });
      }
      return resetting;
    },
  };
}
