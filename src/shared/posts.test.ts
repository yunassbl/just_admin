import type { PostInput } from '../api/contracts';
import {
  DEFAULT_POST_FILTERS,
  parsePostQuery,
  POST_ACTIONS,
  POST_STATES,
  postState,
  serializePostQuery,
  validatePost,
} from './posts';

const START = Date.parse('2026-11-15T03:00:00.000Z');
const END = START + 3600000;
const valid = (overrides: Partial<PostInput> = {}): PostInput => ({
  title: ' 예시 제목 ',
  type: 'text',
  body: ' 첫 줄\n다음 줄 ',
  imageUploadId: null,
  linkUrl: null,
  startAt: new Date(START).toISOString(),
  endAt: new Date(END).toISOString(),
  isActive: true,
  ...overrides,
});

test('shares the state action matrix and applies time boundaries before the active flag', () => {
  expect(POST_STATES).toEqual(['scheduled', 'live', 'ended', 'paused']);
  expect(POST_ACTIONS).toEqual({
    scheduled: { edit: true, pause: true, delete: true },
    live: { edit: true, pause: true, delete: false },
    ended: { edit: true, pause: false, delete: true },
    paused: { edit: true, pause: false, delete: true },
  });
  expect(postState(valid(), START - 1)).toBe('scheduled');
  expect(postState(valid(), START)).toBe('live');
  expect(postState(valid(), END - 1)).toBe('live');
  expect(postState(valid(), END)).toBe('ended');
  expect(postState(valid({ isActive: false }), START - 1)).toBe('paused');
  expect(postState(valid({ isActive: false }), START)).toBe('paused');
  expect(postState(valid({ isActive: false }), END)).toBe('ended');
});

test('normalizes optional links, text and UTC timestamp precision without mutating the input', () => {
  const input = valid({
    startAt: '2026-11-15T03:00Z',
    endAt: '2026-11-15T04:00:00Z',
    linkUrl: ' https://example.com/path?q=1 ',
  });
  const before = { ...input };
  expect(validatePost(input)).toEqual({
    fields: {},
    value: {
      ...input,
      title: '예시 제목',
      body: '첫 줄\n다음 줄',
      startAt: new Date(START).toISOString(),
      endAt: new Date(END).toISOString(),
      linkUrl: 'https://example.com/path?q=1',
    },
  });
  expect(input).toEqual(before);
  expect(validatePost(valid({ body: '', linkUrl: '' })).value).toMatchObject({
    body: '',
    linkUrl: null,
  });
  expect(
    validatePost(valid({ type: 'image', body: '', imageUploadId: 3 })).value
  ).toMatchObject({ type: 'image', body: '', imageUploadId: 3 });
  expect(
    validatePost(valid({ title: '가'.repeat(50), body: '나'.repeat(500) }))
      .value
  ).toBeDefined();
});

test.each([
  ['title', { title: '' }],
  ['title', { title: '  ' }],
  ['title', { title: '가'.repeat(51) }],
  ['type', { type: 'video' }],
  ['body', { body: undefined }],
  ['body', { body: '가'.repeat(501) }],
  ['body', { type: 'image', body: 'not empty', imageUploadId: 3 }],
  ['imageUploadId', { type: 'image', body: '', imageUploadId: null }],
  ['imageUploadId', { type: 'image', body: '', imageUploadId: '3' }],
  ['imageUploadId', { type: 'image', body: '', imageUploadId: 1.5 }],
  ['imageUploadId', { type: 'image', body: '', imageUploadId: 0 }],
  ['imageUploadId', { imageUploadId: 3 }],
  ['isActive', { isActive: 'true' }],
  ['linkUrl', { linkUrl: 'http://example.com' }],
  ['linkUrl', { linkUrl: ['javascript', 'alert(1)'].join(':') }],
  ['linkUrl', { linkUrl: 'h\tttps://example.com' }],
  ['linkUrl', { linkUrl: '\nhttps://example.com' }],
  ['startAt', { startAt: '2026-02-29T03:00:00.000Z' }],
  ['startAt', { startAt: '2026-11-15' }],
  ['startAt', { startAt: '2026-11-15T03:00:00' }],
  ['startAt', { startAt: '2026-11-15T03:00:00+09:00' }],
  ['startAt', { startAt: '2026-11-15T24:00:00.000Z' }],
  ['endAt', { endAt: '2026-11-15T04:60:00.000Z' }],
  ['endAt', { endAt: new Date(START).toISOString() }],
  ['endAt', { endAt: new Date(START - 1).toISOString() }],
  ['createdBy', { createdBy: { id: 1 } }],
] as const)(
  'rejects invalid %s values %# before producing a PostInput',
  (field, overrides) => {
    const result = validatePost({ ...valid(), ...overrides });
    expect(result.fields[field]).toBeDefined();
    expect(result.value).toBeUndefined();
  }
);

test('uses a direct required-title message and rejects non-object input', () => {
  expect(validatePost(valid({ title: '' })).fields.title).toBe(
    '제목을 입력해 주세요.'
  );
  for (const input of [null, undefined, [], 'post'])
    expect(validatePost(input).value).toBeUndefined();
  expect(
    validatePost(valid({ linkUrl: `https://example.com/${'x'.repeat(3000)}` }))
      .value
  ).toBeDefined();
});

test('parses defaults and serializes a normalized, ordered URL that round trips', () => {
  expect(parsePostQuery(new URLSearchParams())).toEqual({
    values: DEFAULT_POST_FILTERS,
    fields: {},
  });
  expect(serializePostQuery(DEFAULT_POST_FILTERS)).toBe('');
  const filters = {
    ...DEFAULT_POST_FILTERS,
    q: ' 한 ',
    state: 'live',
    from: '2026-11-01',
    to: '2026-11-30',
    page: '2',
  };
  const query = serializePostQuery(filters);
  expect(query).toBe(
    'q=%ED%95%9C&state=live&from=2026-11-01&to=2026-11-30&page=2'
  );
  expect(parsePostQuery(new URLSearchParams(query))).toEqual({
    values: { ...filters, q: '한' },
    fields: {},
  });
  expect(parsePostQuery(new URLSearchParams('q=a')).fields).toEqual({});
  for (const state of POST_STATES)
    expect(parsePostQuery(new URLSearchParams({ state })).fields).toEqual({});
});

test.each([
  ['q=', 'q'],
  ['q=++', 'q'],
  ['q=a%0Ab', 'q'],
  [`q=${'a'.repeat(51)}`, 'q'],
  ['state=unknown', 'state'],
  ['state=live,paused', 'state'],
  ['state=', 'state'],
  ['from=2026-02-29', 'from'],
  ['from=2026-11-31', 'from'],
  ['to=bad', 'to'],
  ['from=2026-11-15&to=2026-11-14', 'to'],
  ['from=', 'from'],
  ['page=0', 'page'],
  ['page=-1', 'page'],
  ['page=1.5', 'page'],
  ['page=9007199254740992', 'page'],
  ['page=', 'page'],
  ['limit=20', 'limit'],
  ['limit=', 'limit'],
  ['limit=030', 'limit'],
  ['q=a&q=b', 'q'],
  ['state=live&state=ended', 'state'],
  ['page=1&page=1', 'page'],
  ['unknown=value', 'unknown'],
  ['constructor=value', 'constructor'],
  ['__proto__=value', '__proto__'],
  ['%00=bad', '\u0000'],
] as const)('rejects malformed post query %s', (raw, field) => {
  expect(parsePostQuery(new URLSearchParams(raw)).fields[field]).toBeDefined();
});
