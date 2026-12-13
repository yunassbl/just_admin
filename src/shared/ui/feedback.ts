import { ApiError } from '../../api/client';
import { messages } from '../../config/messages';

export const quiet = (error: unknown) =>
  error instanceof ApiError && error.code === 'SESSION_CHANGED';
export function errorText(error: unknown) {
  if (error instanceof ApiError) {
    const fieldError = Object.values(error.fields ?? {})[0];
    if (fieldError) return fieldError;
  }
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string'
  ) {
    return messages[error.code] || messages.fallback;
  }
  return messages.fallback;
}
