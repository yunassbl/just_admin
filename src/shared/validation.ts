export const PASSWORD_RULE_MESSAGE =
  '8~20자 영문·숫자·특수문자(!@#$%^&*()_+-=)를 각각 포함해 주세요.';

/** Empty fields are invalid; callers decide when a field may be omitted. */
export function isValidPassword(value: string): boolean {
  return (
    value.length >= 8 &&
    value.length <= 20 &&
    !/[^A-Za-z0-9!@#$%^&*()_+=-]/.test(value) &&
    /[A-Za-z]/.test(value) &&
    /[0-9]/.test(value) &&
    /[!@#$%^&*()_+=-]/.test(value)
  );
}

function hasControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
  });
}

export function isValidHttpsUrl(value: string): boolean {
  // Reject controls before URL parsing can silently normalize them away.
  if (!value || hasControlCharacter(value)) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

export function isValidEmail(value: string): boolean {
  return (
    !hasControlCharacter(value) &&
    !/\s/.test(value) &&
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)
  );
}

export function isValidPhone(value: string): boolean {
  return /[0-9]/.test(value) && !/[^0-9-]/.test(value);
}
