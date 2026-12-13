import { auditOutcome, formatAuditParams } from './auditPresentation';

test('formats parsed JSON while recursively hiding credentials and payloads', () => {
  const output = formatAuditParams(
    JSON.stringify({
      id: 4,
      role: 'admin',
      nested: [
        {
          password: 'never-password',
          'Access-Token': 'never-token',
          'Author-ization': 'never-header',
          api_key: 'never-api-key',
          dataUrl: 'data:image/png;base64,never-bytes',
          filename: 'demo.png',
        },
      ],
      response: 'data:text/plain;base64,never-body',
      credential: 'Bearer never-credential',
      raw: 'never-raw',
    })
  );
  expect(output.malformed).toBe(false);
  expect(output.text).not.toMatch(/never-/);
  expect(JSON.parse(output.text)).toMatchObject({
    id: 4,
    role: 'admin',
    nested: [
      {
        filename: 'demo.png',
        password: '***',
        'Access-Token': '***',
        'Author-ization': '***',
        api_key: '***',
      },
    ],
    response: '***',
    raw: '***',
  });
  expect(output.text).toContain('\n  "id": 4');
});

test.each([
  '{"password":"never-password"',
  'not-json never-secret',
  '"never-secret"',
  'x'.repeat(2049),
])('does not display malformed or oversized raw params (%#)', (raw) => {
  const output = formatAuditParams(raw);
  expect(output.malformed).toBe(true);
  expect(output.text).not.toMatch(/never-|password/);
});

test('distinguishes missing params and truncation without showing raw previews', () => {
  expect(formatAuditParams(null)).toMatchObject({
    malformed: false,
    truncated: false,
    text: '기록된 파라미터가 없습니다.',
  });
  const output = formatAuditParams(
    '{"truncated":true,"id":12,"preview":"never-raw-secret"}'
  );
  expect(output.truncated).toBe(true);
  expect(output.text).not.toContain('never-raw-secret');
  expect(JSON.parse(output.text)).toEqual({
    truncated: true,
    id: 12,
    preview: '***',
  });
});

test('keeps prototype-like keys inert and limits excessive nesting', () => {
  const parsed = formatAuditParams(
    '{"__proto__":{"password":"never-secret"},"constructor":{"token":"never-token"},"safe":"ok"}'
  );
  expect(JSON.parse(parsed.text).safe).toBe('ok');
  expect(parsed.text).toContain('"password": "***"');
  expect(parsed.text).not.toContain('never-');
  const deep: unknown = Array.from({ length: 20 }).reduce<unknown>(
    (child) => ({ child }),
    { password: 'never-deep' }
  );
  expect(formatAuditParams(JSON.stringify(deep)).text).not.toContain(
    'never-deep'
  );
});

test.each([
  [
    '/admins/2',
    { role: 'admin', status: 'inactive' },
    ['관리자', '사용 안 함'],
  ],
  ['/items/1', { status: 'paused' }, ['중지']],
  ['/items/bulk-status', { status: 'closed' }, ['종료']],
  [
    '/posts',
    { type: 'image', changedFields: ['isActive'] },
    ['게시 여부', '이미지'],
  ],
  ['/plans/2', { changedFields: ['unitPrice', 'unitCost'] }, ['단가, 원가']],
  ['/categories/2', { changedFields: ['sortOrder'] }, ['정렬 순서']],
  ['/items/1/notes/2', { changedFields: ['content'] }, ['메모 수정 내용']],
] as const)(
  'summarizes known fields for %s and preserves raw JSON',
  (path, data, expected) => {
    const result = formatAuditParams(JSON.stringify(data), path);
    expect(result.summary.map(({ value }) => value)).toEqual(expected);
    expect(JSON.parse(result.text)).toEqual(data);
  }
);

test('summarizes only known fields and sanitized values in the matched resource', () => {
  const data = {
    status: 'constructor',
    role: 'super',
    changedFields: [
      'ownerName',
      '__proto__',
      'password',
      'ownerName',
      'unitCost',
    ],
    ownerName: 'Bearer never-owner-token',
    password: 'never-password',
    nested: { status: 'paused' },
  };
  const result = formatAuditParams(JSON.stringify(data), '/items/1');
  expect(result.summary).toEqual([
    { key: 'changedFields', label: '변경한 항목', value: '담당자 이름' },
  ]);
  expect(JSON.parse(result.text)).toMatchObject({
    ...data,
    ownerName: '***',
    password: '***',
  });
  expect(formatAuditParams(JSON.stringify(data), '/other/1').summary).toEqual(
    []
  );
  expect(
    formatAuditParams('{"role":"Bearer never-token"}', '/admins/1').summary
  ).toEqual([]);
});

test.each([
  [200, '성공'],
  [204, '성공'],
  [401, '실패'],
  [403, '실패'],
  [422, '실패'],
  [507, '실패'],
])('shows HTTP result for %i', (statusCode, expected) => {
  expect(auditOutcome({ statusCode: Number(statusCode) }).summary).toBe(
    `${expected} · HTTP ${statusCode}`
  );
});

test('exposes a known-shape identifier for errors only and ignores raw payload text', () => {
  expect(auditOutcome({ statusCode: 409, errorCode: 'POST_IS_LIVE' })).toEqual({
    succeeded: false,
    summary: '실패 · HTTP 409',
    errorCode: 'POST_IS_LIVE',
  });
  expect(auditOutcome({ statusCode: 200, errorCode: 'POST_IS_LIVE' })).toEqual({
    succeeded: true,
    summary: '성공 · HTTP 200',
    errorCode: undefined,
  });
  expect(
    auditOutcome({ statusCode: 409, errorCode: 'Bearer secret' }).errorCode
  ).toBeUndefined();
});
