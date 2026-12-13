import type { NoteInput } from '../api/contracts';

export const NOTE_MAX_LENGTH = 1000;

/** Notes are independent records; author and identity fields are server-owned. */
export function validateNote(input: unknown): {
  value?: NoteInput;
  fields: Record<string, string>;
} {
  const fields: Record<string, string> = Object.create(null);
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { fields: { body: '입력값을 확인해 주세요.' } };
  const body = input as Record<string, unknown>;
  Object.keys(body).forEach((key) => {
    if (key !== 'content') fields[key] = '변경할 수 없는 항목입니다.';
  });
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content) fields.content = '메모 내용을 입력해 주세요.';
  else if (content.length > NOTE_MAX_LENGTH)
    fields.content = `메모는 ${NOTE_MAX_LENGTH}자 이하로 입력해 주세요.`;
  return Object.keys(fields).length
    ? { fields }
    : { fields, value: { content } };
}
