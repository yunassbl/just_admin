import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

type Parsed<T> = { values: T; fields: Record<string, string> };
type LimitSource = 'explicit' | 'preferred';

function appendDefaultLimit(search: string, defaultLimit: string | undefined) {
  if (!defaultLimit || defaultLimit === '20') return search;
  const query = new URLSearchParams(search);
  if (query.has('limit')) return search;
  query.set('limit', defaultLimit);
  return `?${query}`;
}

/** The URL is the applied search; an invalid draft never starts a request. */
export function useUrlSearch<T extends { limit: string }>(
  path: string,
  parse: (query: URLSearchParams) => Parsed<T>,
  serialize: (values: T) => string,
  preferredLimit?: string
) {
  const location = useLocation();
  const navigate = useNavigate();
  const requestSearch = appendDefaultLimit(location.search, preferredLimit);
  const source = new URLSearchParams(location.search).has('limit')
    ? 'explicit'
    : 'preferred';
  const parsed = useMemo(
    () => parse(new URLSearchParams(location.search)),
    [location.search, parse]
  );
  const [draft, setDraft] = useState(parsed.values);
  const [submittedErrors, setSubmittedErrors] = useState<
    Record<string, string>
  >({});
  useEffect(() => {
    setDraft(parsed.values);
    setSubmittedErrors({});
  }, [parsed, location.key]);
  const serializeUrl = (values: T, limitSource: LimitSource = source) => {
    const serialized = serialize(values);
    if (!preferredLimit) return serialized;
    const query = new URLSearchParams(serialized);
    if (limitSource === 'explicit') query.set('limit', values.limit);
    else query.delete('limit');
    return query.toString();
  };
  const commit = (draft: T, limitSource: LimitSource = source) => {
    const values =
      preferredLimit && limitSource === 'preferred'
        ? { ...draft, limit: preferredLimit }
        : draft;
    const query = serializeUrl(values, limitSource);
    const checked = parse(
      new URLSearchParams(appendDefaultLimit(query, preferredLimit))
    );
    setDraft(values);
    setSubmittedErrors(checked.fields);
    if (Object.keys(checked.fields).length) return false;
    const target = `${path}${query ? `?${query}` : ''}`;
    if (target !== location.pathname + location.search) void navigate(target);
    return true;
  };
  const withPreferredLimit = (values: T): T =>
    preferredLimit && source === 'preferred' && values.limit !== preferredLimit
      ? { ...values, limit: preferredLimit }
      : values;
  return {
    values: withPreferredLimit(parsed.values),
    draft: withPreferredLimit(draft),
    setDraft,
    fields: { ...parsed.fields, ...submittedErrors },
    valid: Object.keys(parsed.fields).length === 0,
    commit,
    serializeUrl,
    search: location.search,
    requestSearch,
    navigationKey: location,
  };
}
