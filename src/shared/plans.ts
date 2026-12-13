import type { PlanInput } from '../api/contracts';

export type { PlanInput } from '../api/contracts';

export function validatePlan(values: PlanInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (typeof values.name === 'string' && !values.name.trim()) {
    errors.name = '이름을 입력해 주세요.';
  } else if (typeof values.name !== 'string' || values.name.length > 30) {
    errors.name = '이름을 30자 이하로 입력해 주세요.';
  }
  (['unitPrice', 'unitCost'] as const).forEach((field) => {
    if (!Number.isSafeInteger(values[field]) || values[field] < 0) {
      errors[field] = '0 이상의 정수를 입력해 주세요.';
    }
  });
  return errors;
}
