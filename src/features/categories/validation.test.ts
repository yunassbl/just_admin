import { labels } from '../../config/labels';
import { CategoryInput, validateCategory } from './validation';

const valid: CategoryInput = {
  code: 'CATEGORY_1',
  name: '분류 예시',
  sortOrder: 0,
  isActive: true,
  description: '',
};

test('the category code example passes validation', () => {
  expect(labels.formPlaceholder.categoryCode).toMatch(/^예: /);
  expect(
    validateCategory({
      ...valid,
      code: labels.formPlaceholder.categoryCode.slice('예: '.length),
    })
  ).toEqual({});
});

test('accepts category boundaries and either boolean state', () => {
  expect(validateCategory(valid)).toEqual({});
  expect(
    validateCategory({
      code: 'A'.repeat(20),
      name: '가'.repeat(30),
      sortOrder: Number.MAX_SAFE_INTEGER,
      isActive: false,
      description: '설'.repeat(200),
    })
  ).toEqual({});
  expect(validateCategory({ ...valid, code: 'A_' })).toEqual({});
});

test.each([
  ['', '이름을 입력해 주세요.'],
  ['   ', '이름을 입력해 주세요.'],
  ['가'.repeat(31), '이름을 30자 이하로 입력해 주세요.'],
  [null, '이름을 30자 이하로 입력해 주세요.'],
])('reports the category name message for %j', (name, message) => {
  expect(validateCategory({ ...valid, name } as CategoryInput)).toEqual({
    name: message,
  });
});

test.each([
  ['code', 'A'],
  ['code', 'A'.repeat(21)],
  ['code', 'lowercase'],
  ['code', 'CAT-01'],
  ['code', 'CATEGORY_1\n'],
  ['code', '분류_1'],
  ['code', null],
  ['sortOrder', -1],
  ['sortOrder', 0.5],
  ['sortOrder', Number.MAX_SAFE_INTEGER + 1],
  ['sortOrder', Number.NaN],
  ['sortOrder', Infinity],
  ['sortOrder', '0'],
  ['isActive', 'true'],
  ['isActive', 0],
  ['description', '설'.repeat(201)],
  ['description', null],
])('reports the category field %s for invalid value %o', (field, value) => {
  const errors = validateCategory({
    ...valid,
    [field]: value,
  } as CategoryInput);
  expect(Object.keys(errors)).toEqual([field]);
  expect(typeof errors[String(field)]).toBe('string');
});

test('reports all missing category inputs together', () => {
  expect(Object.keys(validateCategory({} as CategoryInput))).toEqual([
    'code',
    'name',
    'sortOrder',
    'isActive',
    'description',
  ]);
});
