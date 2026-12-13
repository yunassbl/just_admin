/** Mask contact fields at the list boundary, including expanded rows. */
export function maskName(value: string) {
  const chars = Array.from(value);
  return chars.length
    ? chars[0] + '*'.repeat(Math.max(1, chars.length - 1))
    : '-';
}
export function maskPhone(value: string) {
  if (!value) return '-';
  if (value.replace(/\D/g, '').length <= 3) return value.replace(/\d/g, '*');
  const visible = Math.min(4, Math.max(0, value.replace(/\D/g, '').length - 3));
  let hidden = visible;
  return value.replace(/\d/g, (digit, index) => {
    if (index < 3 || hidden <= 0) return digit;
    hidden -= 1;
    return '*';
  });
}
export function maskEmail(value: string) {
  if (!value) return '-';
  const [name, domain] = value.split('@');
  return `${name.slice(0, 1)}***@${domain || '***'}`;
}
