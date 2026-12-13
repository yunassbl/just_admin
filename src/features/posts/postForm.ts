import type { Post, PostInput } from '../../api/contracts';
import { validatePost } from '../../shared/posts';
import { validateUpload } from '../../shared/uploads';

export interface PostDraft {
  title: string;
  type: PostInput['type'];
  body: string;
  imageUploadId: number | null;
  linkUrl: string;
  startAt: string;
  endAt: string;
  isActive: boolean;
}

const pad = (value: number, length = 2) => String(value).padStart(length, '0');

export function localDateTime(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Reject calendar rollover and local clock times that do not exist. */
export function localDateTimeToIso(value: string): string | null {
  const parts =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(
      value
    );
  if (!parts) return null;
  const [year, month, day, hours, minutes, seconds] = parts
    .slice(1, 7)
    .map((part) => Number(part ?? 0));
  const milliseconds = Number((parts[7] ?? '').padEnd(3, '0'));
  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hours > 23 ||
    minutes > 59 ||
    seconds > 59
  )
    return null;
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(hours, minutes, seconds, milliseconds);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hours ||
    date.getMinutes() !== minutes ||
    date.getSeconds() !== seconds ||
    date.getMilliseconds() !== milliseconds
  )
    return null;
  return date.toISOString();
}

export function postDraft(post?: Post): PostDraft {
  return {
    title: post?.title ?? '',
    type: post?.type ?? 'text',
    body: post?.body ?? '',
    imageUploadId: post?.imageUploadId ?? null,
    linkUrl: post?.linkUrl ?? '',
    startAt: post ? localDateTime(post.startAt) : '',
    endAt: post ? localDateTime(post.endAt) : '',
    isActive: post?.isActive ?? true,
  };
}

export function postChanged(left: PostDraft, right: PostDraft): boolean {
  return (Object.keys(left) as (keyof PostDraft)[]).some(
    (key) => left[key] !== right[key]
  );
}

export function checkPostFile(file: File) {
  return validateUpload({
    purpose: 'post-image',
    file: {
      name: file.name,
      size: file.size,
      mimeType: file.type,
      arrayBuffer: () => file.arrayBuffer(),
    },
  });
}

export function validatePostDraft(
  draft: PostDraft,
  file: File | null,
  originalPost?: Post
) {
  // A repeated local clock hour can map to two UTC times; retain untouched instants.
  const timestamp = (key: 'startAt' | 'endAt') =>
    originalPost && draft[key] === localDateTime(originalPost[key])
      ? originalPost[key]
      : localDateTimeToIso(draft[key]) ?? '';
  // A selected file receives its real id before this payload is sent.
  const checked = validatePost({
    ...draft,
    imageUploadId: draft.type === 'image' && file ? 1 : draft.imageUploadId,
    linkUrl: draft.linkUrl || null,
    startAt: timestamp('startAt'),
    endAt: timestamp('endAt'),
  });
  const fields = { ...checked.fields };
  if (file) {
    const selected = checkPostFile(file);
    if (!selected.value)
      fields.imageUploadId = selected.fields.file || selected.fields.purpose;
  }
  return {
    fields,
    value: Object.values(fields).some(Boolean) ? undefined : checked.value,
  };
}

export function postListReturn(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.includes('\\') ||
    value.includes('#') ||
    Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code <= 32 || code === 127;
    })
  )
    return '/posts';
  return value === '/posts' || value.startsWith('/posts?') ? value : '/posts';
}
