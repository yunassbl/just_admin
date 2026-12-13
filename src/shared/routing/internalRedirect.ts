import { matchPath } from 'react-router';
import { routes } from '../../config/routes';

export function internalRedirect(value: string | null) {
  if (!value || !value.startsWith('/') || value.startsWith('//'))
    return '/dashboard';
  if (
    Array.from(value).some(
      (character) => character === '\\' || character.charCodeAt(0) < 32
    )
  )
    return '/dashboard';
  const path = value.split(/[?#]/)[0];
  const route = routes.find((entry) =>
    matchPath({ path: entry.path, end: entry.exact }, path)
  );
  if (!route || route.kind !== 'screen') return '/dashboard';
  const matched = matchPath({ path: route.path, end: route.exact }, path);
  return matched?.params.id && !/^[1-9]\d*$/.test(matched.params.id)
    ? '/dashboard'
    : value;
}
