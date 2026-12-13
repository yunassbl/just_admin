import type { CategoryInput } from '../api/contracts';

export type { CategoryInput } from '../api/contracts';

export function validateCategory(
  values: CategoryInput
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (
    typeof values.code !== 'string' ||
    values.code.length < 2 ||
    values.code.length > 20 ||
    /[^A-Z0-9_]/.test(values.code)
  ) {
    errors.code = '2~20자 영문 대문자·숫자·밑줄을 입력해 주세요.';
  }
  if (typeof values.name === 'string' && !values.name.trim()) {
    errors.name = '이름을 입력해 주세요.';
  } else if (typeof values.name !== 'string' || values.name.length > 30) {
    errors.name = '이름을 30자 이하로 입력해 주세요.';
  }
  if (!Number.isSafeInteger(values.sortOrder) || values.sortOrder < 0) {
    errors.sortOrder = '0 이상의 정수를 입력해 주세요.';
  }
  if (typeof values.isActive !== 'boolean') {
    errors.isActive = '사용 여부를 선택해 주세요.';
  }
  if (
    typeof values.description !== 'string' ||
    values.description.length > 200
  ) {
    errors.description = '설명을 200자 이하로 입력해 주세요.';
  }
  return errors;
}
