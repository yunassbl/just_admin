import { NOTE_MAX_LENGTH, validateNote } from './notes';

test('trims edges and preserves internal spaces and newlines', () => {
  expect(validateNote({ content: '  first\n  second  \n' })).toEqual({
    fields: {},
    value: { content: 'first\n  second' },
  });
});
test('accepts the complete documented boundary without truncation', () => {
  const content = 'x'.repeat(NOTE_MAX_LENGTH);
  expect(validateNote({ content }).value?.content).toBe(content);
});
test('checks length after trimming the same edges that are removed from the stored value', () => {
  const content = 'x'.repeat(NOTE_MAX_LENGTH);
  expect(validateNote({ content: ` \n${content}\t ` }).value?.content).toBe(
    content
  );
  expect(validateNote({ content: ` ${content}x ` }).fields.content).toBe(
    `메모는 ${NOTE_MAX_LENGTH}자 이하로 입력해 주세요.`
  );
});
test.each([
  [undefined],
  [null],
  [[]],
  [{}],
  [{ content: '' }],
  [{ content: ' \n\t' }],
  [{ content: 1 }],
  [{ content: 'x'.repeat(NOTE_MAX_LENGTH + 1) }],
  [{ content: 'text', authorId: 1 }],
  [{ content: 'text', itemId: 1 }],
  [{ content: 'text', id: 1 }],
  [{ content: 'text', authorName: 'spoof' }],
])('rejects malformed or server-owned input %j', (input) => {
  const result = validateNote(input);
  expect(result.value).toBeUndefined();
  expect(Object.keys(result.fields).length).toBeGreaterThan(0);
});
test('prototype-like extra keys cannot disappear from validation', () => {
  const input = JSON.parse('{"content":"valid","__proto__":"bad"}');
  expect(Object.keys(validateNote(input).fields)).toContain('__proto__');
});
