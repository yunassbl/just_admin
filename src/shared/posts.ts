import type { PostInput, PostState } from '../api/contracts';
import { labels as l } from '../config/labels';
import { isDateOnly } from './items';
import { isValidHttpsUrl } from './validation';

export const POST_STATES: readonly PostState[] = [
  'scheduled',
  'live',
  'ended',
  'paused',
];

export const POST_ACTIONS: Record<
  PostState,
  { edit: boolean; pause: boolean; delete: boolean }
> = {
  scheduled: { edit: true, pause: true, delete: true },
  live: { edit: true, pause: true, delete: false },
  ended: { edit: true, pause: false, delete: true },
  paused: { edit: true, pause: false, delete: true },
};

export const POST_FIELDS: readonly (keyof PostInput)[] = [
  'title',
  'type',
  'body',
  'imageUploadId',
  'linkUrl',
  'startAt',
  'endAt',
  'isActive',
];

export function postState(
  post: { startAt: string; endAt: string; isActive: boolean },
  now: number
): PostState {
  return now >= Date.parse(post.endAt)
    ? 'ended'
    : !post.isActive
    ? 'paused'
    : now < Date.parse(post.startAt)
    ? 'scheduled'
    : 'live';
}

function hasControls(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159);
  });
}

/** Accept UTC ISO dates and normalize their precision for persisted records. */
function utcTimestamp(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const parts =
    /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?Z$/.exec(
      value
    );
  if (
    !parts ||
    !isDateOnly(parts[1]) ||
    Number(parts[2]) > 23 ||
    Number(parts[3]) > 59 ||
    Number(parts[4] ?? 0) > 59
  )
    return undefined;
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime())
    ? undefined
    : timestamp.toISOString();
}

export function validatePost(input: unknown): {
  value?: PostInput;
  fields: Record<string, string>;
} {
  const fields: Record<string, string> = Object.create(null);
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { fields: { body: '입력값을 확인해 주세요.' } };
  const body = input as Record<string, unknown>;
  Object.keys(body).forEach((key) => {
    if (!POST_FIELDS.includes(key as keyof PostInput))
      fields[key] = '변경할 수 없는 항목입니다.';
  });
  if (typeof body.title !== 'string' || !body.title.trim())
    fields.title = '제목을 입력해 주세요.';
  else if (body.title.length > 50)
    fields.title = '제목을 50자 이하로 입력해 주세요.';
  if (body.type !== 'text' && body.type !== 'image')
    fields.type = '유형을 선택해 주세요.';
  if (typeof body.body !== 'string' || body.body.length > 500)
    fields.body = '본문은 500자 이하로 입력해 주세요.';
  const content = typeof body.body === 'string' ? body.body.trim() : '';
  const imageUploadId = body.imageUploadId ?? null;
  if (body.type === 'image') {
    if (content) fields.body = '이미지 유형에는 본문을 입력할 수 없습니다.';
    if (!Number.isSafeInteger(imageUploadId) || (imageUploadId as number) < 1)
      fields.imageUploadId = '게시물 이미지를 선택해 주세요.';
  } else if (body.type === 'text' && imageUploadId !== null) {
    fields.imageUploadId = '텍스트 유형에는 이미지를 연결할 수 없습니다.';
  }
  let linkUrl: string | null = null;
  if (
    body.linkUrl !== null &&
    body.linkUrl !== undefined &&
    body.linkUrl !== ''
  ) {
    if (typeof body.linkUrl !== 'string' || !isValidHttpsUrl(body.linkUrl))
      fields.linkUrl = 'https 주소를 입력해 주세요.';
    else linkUrl = body.linkUrl.trim();
  }
  const startAt = utcTimestamp(body.startAt);
  const endAt = utcTimestamp(body.endAt);
  if (!startAt) fields.startAt = '유효한 시작 일시를 입력해 주세요.';
  if (!endAt) fields.endAt = '유효한 종료 일시를 입력해 주세요.';
  if (startAt && endAt && endAt <= startAt)
    fields.endAt = '종료 일시는 시작 일시 이후여야 합니다.';
  if (typeof body.isActive !== 'boolean')
    fields.isActive = l.post.publishRequired;
  if (Object.keys(fields).length) return { fields };
  return {
    fields,
    value: {
      title: (body.title as string).trim(),
      type: body.type as PostInput['type'],
      body: content,
      imageUploadId: imageUploadId as number | null,
      linkUrl,
      startAt: startAt!,
      endAt: endAt!,
      isActive: body.isActive as boolean,
    },
  };
}

export interface PostFilters {
  q: string;
  state: string;
  from: string;
  to: string;
  page: string;
  limit: string;
}

export const DEFAULT_POST_FILTERS: PostFilters = {
  q: '',
  state: '',
  from: '',
  to: '',
  page: '1',
  limit: '30',
};

/** Used by URL navigation and the demo HTTP boundary. */
export function parsePostQuery(query: URLSearchParams): {
  values: PostFilters;
  fields: Record<string, string>;
} {
  const values = { ...DEFAULT_POST_FILTERS };
  const fields: Record<string, string> = Object.create(null);
  query.forEach((value, key) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) {
      fields[key] = '지원하지 않는 검색 조건입니다.';
      return;
    }
    values[key as keyof PostFilters] = value;
    if (query.getAll(key).length !== 1)
      fields[key] = '검색 조건을 중복해서 지정할 수 없습니다.';
    else if (!value || hasControls(value))
      fields[key] = '검색 조건을 확인해 주세요.';
  });
  values.q = values.q.trim();
  if (values.q.length > 50 || (query.has('q') && !values.q))
    fields.q = '제목을 50자 이하로 입력해 주세요.';
  if (values.state && !POST_STATES.includes(values.state as PostState))
    fields.state = '유효한 상태를 선택해 주세요.';
  if (
    !/^\d+$/.test(values.page) ||
    !Number.isSafeInteger(Number(values.page)) ||
    Number(values.page) < 1
  )
    fields.page = '1 이상의 페이지를 입력해 주세요.';
  if (values.limit !== '30') fields.limit = '페이지당 30개를 선택해 주세요.';
  (['from', 'to'] as const).forEach((key) => {
    if (values[key] && !isDateOnly(values[key]))
      fields[key] = '유효한 날짜를 입력해 주세요.';
  });
  if (
    values.from &&
    values.to &&
    !fields.from &&
    !fields.to &&
    values.from > values.to
  )
    fields.to = '종료일은 시작일 이후여야 합니다.';
  return { values, fields };
}

export function serializePostQuery(values: PostFilters): string {
  const query = new URLSearchParams();
  (Object.keys(DEFAULT_POST_FILTERS) as (keyof PostFilters)[]).forEach(
    (key) => {
      const value = key === 'q' ? values[key].trim() : values[key];
      if (value && value !== DEFAULT_POST_FILTERS[key]) query.set(key, value);
    }
  );
  return query.toString();
}
