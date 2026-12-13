import { useContext, useEffect, useState } from 'react';
import { ApiError, PublicApiClient } from '../../api/client';
import { errorText, quiet } from './feedback';
import { ReadPauseContext } from './ReadPauseContext';

interface ReadResult<T> {
  data?: T;
  dataQuery?: string;
  error?: string;
  errorStatus?: number;
  loading: boolean;
}

export function useRead<T>(
  api: PublicApiClient,
  path: string,
  query: string,
  reload: number,
  enabled = true,
  keepPreviousData = false
): ReadResult<T> {
  const paused = useContext(ReadPauseContext);
  const key = path + query;
  const [state, setState] = useState<
    ReadResult<T> & { key?: string; api?: PublicApiClient; path?: string }
  >({ loading: true });
  useEffect(() => {
    if (paused || !enabled) return;
    let active = true;
    setState((previous) => {
      const retain =
        keepPreviousData && previous.api === api && previous.path === path;
      return {
        loading: true,
        key,
        api,
        path,
        data: retain ? previous.data : undefined,
        dataQuery: retain ? previous.dataQuery : undefined,
      };
    });
    api
      .get<T>(key)
      .then((data) => {
        if (active)
          setState({ data, dataQuery: query, loading: false, key, api, path });
      })
      .catch((reason) => {
        if (active && !quiet(reason))
          setState({
            error: errorText(reason),
            errorStatus: reason instanceof ApiError ? reason.status : undefined,
            loading: false,
            key,
            api,
            path,
          });
      });
    return () => {
      active = false;
    };
  }, [api, path, key, query, reload, paused, enabled, keepPreviousData]);
  if (!enabled) return { loading: false };
  if (state.api !== api || state.path !== path) return { loading: true };
  if (state.key !== key)
    return keepPreviousData ? { ...state, loading: true } : { loading: true };
  return state;
}
