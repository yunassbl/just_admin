import { within } from '@testing-library/react';

export function toastAnnouncer(kind: 'error' | 'success') {
  return within(document.querySelector(`[data-toast-announcer="${kind}"]`)!);
}
