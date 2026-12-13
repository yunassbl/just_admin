import {
  DEFAULT_ADMIN_FILTERS,
  parseAdminQuery,
  serializeAdminQuery,
  validateAdminCreate,
  validateAdminUpdate,
} from './admins';
const create = { email: 'new@example.com', name: '새 관리자', role: 'admin' };
const update = { name: '수정 관리자', role: 'manager', status: 'inactive' };
test('shared administrator forms normalize fields and keep immutable fields outside the contract', () => {
  expect(
    validateAdminCreate({
      ...create,
      email: ' NEW@EXAMPLE.COM ',
      name: ' 새 관리자 ',
    }).value
  ).toEqual(create);
  expect(validateAdminUpdate(update).value).toEqual(update);
  expect(
    validateAdminUpdate({ ...update, email: 'x@example.com' }).value
  ).toBeUndefined();
});
test.each([
  [null],
  [[]],
  [{}],
  [{ ...create, email: 'bad' }],
  [{ ...create, name: '' }],
  [{ ...create, name: 'x'.repeat(21) }],
  [{ ...create, role: 'owner' }],
  [{ ...create, password: 'secret' }],
  [JSON.parse('{"__proto__":"x"}')],
])('rejects invalid administrator creation %j', (input) =>
  expect(Object.keys(validateAdminCreate(input).fields).length).toBeGreaterThan(
    0
  )
);
test.each([
  {},
  { ...update, name: '' },
  { ...update, name: 'x'.repeat(21) },
  { ...update, role: 'owner' },
  { ...update, status: 'locked' },
  { ...update, id: 1 },
])('rejects invalid administrator update %j', (input) =>
  expect(validateAdminUpdate(input).value).toBeUndefined()
);
test('administrator filter parser and serializer preserve all filters and omit defaults', () => {
  const values = {
    email: '@example.com',
    name: '예시',
    role: 'admin',
    status: 'inactive',
    page: '2',
    limit: '50',
  };
  expect(
    parseAdminQuery(new URLSearchParams(serializeAdminQuery(values)))
  ).toEqual({ values, fields: {} });
  expect(serializeAdminQuery(DEFAULT_ADMIN_FILTERS)).toBe('');
});
test.each([
  'email=',
  'name= ',
  'name=x',
  'name=' + 'x'.repeat(21),
  'role=owner',
  'status=wrong',
  'page=0',
  'page=1.5',
  'page=9007199254740993',
  'limit=30',
  'role=admin&role=manager',
  'unknown=x',
  '__proto__=x',
  'email=a%0Ab',
])('rejects invalid direct administrator query %s', (query) =>
  expect(
    Object.keys(parseAdminQuery(new URLSearchParams(query)).fields).length
  ).toBeGreaterThan(0)
);

test('required and overlong administrator names have different messages', () => {
  expect(validateAdminCreate({ ...create, name: '' }).fields.name).toBe(
    '이름을 입력해 주세요.'
  );
  expect(
    validateAdminCreate({ ...create, name: 'x'.repeat(21) }).fields.name
  ).toBe('이름을 20자 이하로 입력해 주세요.');
});
