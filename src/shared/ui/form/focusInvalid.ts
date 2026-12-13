/** Focus errors in the order users encounter controls, after they are enabled. */
export function focusInvalid(
  form: HTMLFormElement | null,
  fields: Record<string, string>,
  prefix: string
): boolean {
  const first = Array.from(
    form?.querySelectorAll<HTMLElement>(
      'input[id],select[id],textarea[id],fieldset[id]'
    ) ?? []
  ).find(
    (control) =>
      control.id.startsWith(prefix) &&
      Object.prototype.hasOwnProperty.call(
        fields,
        control.id.slice(prefix.length)
      ) &&
      fields[control.id.slice(prefix.length)] &&
      !control.matches(':disabled') &&
      !control.closest('[hidden],[inert]')
  );
  const target =
    first instanceof HTMLFieldSetElement
      ? first.querySelector<HTMLElement>(
          'input[type="radio"]:checked:not(:disabled)'
        ) ??
        first.querySelector<HTMLElement>('input[type="radio"]:not(:disabled)')
      : first;
  if (!target) return false;
  target.focus();
  return document.activeElement === target;
}
