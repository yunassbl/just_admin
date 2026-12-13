import { useLayoutEffect, useReducer, useRef } from 'react';
import { useLocation } from 'react-router';
import { labels as l } from '../../../config/labels';
import { focusPageHeading, useNotify } from '../Toast';

/** Report invalid applied or submitted filters once, keeping field details local. */
export function useFilterToast(
  fields: Record<string, string>,
  names: Readonly<Record<string, string>>
) {
  const form = useRef<HTMLFormElement>(null);
  const notify = useNotify();
  const { key } = useLocation();
  const [attempt, retry] = useReducer((current: number) => current + 1, 0);
  const details = Object.entries(fields)
    .map(([name, error]) => {
      const label = Object.prototype.hasOwnProperty.call(names, name)
        ? names[name]
        : l.itemList.unknownCondition(name);
      return `${label}: ${error}`;
    })
    .join('\n');
  useLayoutEffect(() => {
    if (!details) {
      notify.clear('filter.search');
      return;
    }
    const invalid = form.current?.querySelector<HTMLElement>(
      'input[aria-invalid="true"]:not(:disabled), select[aria-invalid="true"]:not(:disabled), fieldset[aria-invalid="true"] input:not(:disabled)'
    );
    notify.error(`${l.itemList.validation}\n${details}`, 'filter.search');
    if (invalid) invalid.focus();
    else focusPageHeading();
  }, [attempt, details, key, notify]);
  return { form, retry };
}
