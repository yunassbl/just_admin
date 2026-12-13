import { PlanInput, validatePlan } from './validation';

const valid: PlanInput = {
  name: '요금 예시',
  unitPrice: 0,
  unitCost: 0,
};

test('accepts zero and the maximum safe integer without imposing a cost-price relationship', () => {
  expect(validatePlan(valid)).toEqual({});
  expect(
    validatePlan({
      name: '가'.repeat(30),
      unitPrice: 0,
      unitCost: Number.MAX_SAFE_INTEGER,
    })
  ).toEqual({});
});

test.each([
  ['', '이름을 입력해 주세요.'],
  ['  ', '이름을 입력해 주세요.'],
  ['가'.repeat(31), '이름을 30자 이하로 입력해 주세요.'],
  [null, '이름을 30자 이하로 입력해 주세요.'],
])('reports the plan name message for %j', (name, message) => {
  expect(validatePlan({ ...valid, name } as PlanInput)).toEqual({
    name: message,
  });
});

test.each([
  ['unitPrice', -1],
  ['unitPrice', 0.5],
  ['unitPrice', Number.MAX_SAFE_INTEGER + 1],
  ['unitPrice', Number.NaN],
  ['unitPrice', Infinity],
  ['unitPrice', '0'],
  ['unitCost', -1],
  ['unitCost', 0.5],
  ['unitCost', Number.MAX_SAFE_INTEGER + 1],
  ['unitCost', Number.NaN],
  ['unitCost', Infinity],
  ['unitCost', '0'],
])('reports the plan field %s for invalid value %o', (field, value) => {
  const errors = validatePlan({ ...valid, [field]: value } as PlanInput);
  expect(Object.keys(errors)).toEqual([field]);
  expect(typeof errors[String(field)]).toBe('string');
});

test('reports every missing plan input together', () => {
  expect(Object.keys(validatePlan({} as PlanInput))).toEqual([
    'name',
    'unitPrice',
    'unitCost',
  ]);
});
