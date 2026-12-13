import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, PublicApiClient } from '../../api/client';
import type { DataResponse, ExportJob } from '../../api/contracts';
import { EXPORT_DELAY_MS, validateExportInput } from '../../shared/exports';
import { serializeItemQuery } from '../../shared/items';
import type { ItemFilters } from '../../shared/items';
import { errorText, quiet } from '../../shared/ui/feedback';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { exportLabels as t } from './exportLabels';

export const EXPORT_URL_REVOKE_DELAY_MS = 60_000;

type Retry = 'create' | 'poll' | 'download';
interface State {
  phase: 'idle' | 'creating' | 'polling' | 'downloading' | 'complete' | 'error';
  job: ExportJob | null;
  retry: Retry | null;
  error: string;
  fields: Record<string, string>;
}
const idle = (): State => ({
  phase: 'idle',
  job: null,
  retry: null,
  error: '',
  fields: {},
});

/** Each open dialog owns one cancellable create/poll/download lifetime. */
export function useExportJob({
  api,
  filters,
  scope,
  enabled,
  onInvalidated,
}: {
  api: PublicApiClient;
  filters: ItemFilters;
  scope: string;
  enabled: boolean;
  onInvalidated: () => void;
}) {
  const mounted = useMountedRef();
  const current = useRef({ api, scope, enabled });
  current.current = { api, scope, enabled };
  const invalidated = useRef(onInvalidated);
  invalidated.current = onInvalidated;
  const [state, setState] = useState<State>(idle);
  const latest = useRef(state);
  latest.current = state;
  const operation = useRef(0);
  const pending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const session = useRef<(() => boolean) | null>(null);
  const clearTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const cancel = useCallback(() => {
    operation.current += 1;
    clearTimer();
    pending.current = false;
    session.current = null;
    setState(idle());
  }, [clearTimer]);
  useEffect(() => {
    cancel();
    return () => {
      operation.current += 1;
      clearTimer();
      pending.current = false;
      session.current = null;
    };
  }, [api, scope, enabled, cancel, clearTimer]);

  const run = async (step: Retry, reason = '') => {
    if (!enabled || pending.current) return;
    const job = latest.current.job;
    if (step !== 'create' && !job) return;
    if (step === 'create') session.current = api.captureSession();
    const sessionIsCurrent = session.current;
    if (!sessionIsCurrent) return;
    const request = ++operation.current;
    const active = () => {
      if (
        !mounted.current ||
        request !== operation.current ||
        current.current.api !== api ||
        current.current.scope !== scope ||
        !current.current.enabled
      )
        return false;
      if (sessionIsCurrent()) return true;
      cancel();
      invalidated.current();
      return false;
    };
    if (!active()) return;
    pending.current = true;
    let retry: Retry = step;
    let currentJob = job;
    const update = (phase: State['phase'], nextJob: ExportJob | null) =>
      setState({ phase, job: nextJob, retry: null, error: '', fields: {} });
    const download = async (ready: ExportJob) => {
      retry = 'download';
      update('downloading', ready);
      const blob = await api.download(`/exports/${ready.id}/file`);
      if (!active()) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      let handedOff = false;
      try {
        if (!active()) return;
        anchor.href = url;
        anchor.download = ready.fileName ?? 'just-admin_items.csv';
        document.body.appendChild(anchor);
        if (!active()) return;
        anchor.click();
        handedOff = true;
      } finally {
        anchor.remove();
        // Keep an initiated download alive across dialog close and unmount.
        if (handedOff)
          setTimeout(
            () => URL.revokeObjectURL(url),
            EXPORT_URL_REVOKE_DELAY_MS
          );
        else URL.revokeObjectURL(url);
      }
      if (active()) update('complete', ready);
    };
    const receive = async (nextJob: ExportJob) => {
      currentJob = nextJob;
      if (nextJob.status === 'FAILURE') {
        setState({
          phase: 'error',
          job: nextJob,
          retry: 'create',
          error: t.failed,
          fields: {},
        });
      } else if (nextJob.status === 'SUCCESS') await download(nextJob);
      else {
        retry = 'poll';
        update('polling', nextJob);
        timer.current = setTimeout(() => {
          timer.current = null;
          if (!active()) return;
          pending.current = false;
          void run('poll');
        }, EXPORT_DELAY_MS);
      }
    };
    try {
      if (step === 'create') {
        clearTimer();
        currentJob = null;
        update('creating', null);
        const selected = new URLSearchParams(serializeItemQuery(filters));
        selected.delete('page');
        selected.delete('limit');
        selected.set('sort', filters.sort);
        const body = {
          resource: 'items',
          filters: Object.fromEntries(selected),
          reason: reason.trim(),
        };
        const checked = validateExportInput(body);
        if (!checked.value)
          throw new ApiError(
            422,
            'VALIDATION_FAILED',
            '입력값을 확인해 주세요.',
            checked.fields
          );
        const response = await api.post<DataResponse<ExportJob>>(
          '/exports',
          body
        );
        if (!active()) return;
        await receive(response.data);
        if (!active()) return;
      } else if (step === 'poll') {
        retry = 'poll';
        update('polling', job);
        const response = await api.get<DataResponse<ExportJob>>(
          `/exports/${job!.id}`
        );
        if (!active()) return;
        await receive(response.data);
        if (!active()) return;
      } else {
        await download(job!);
        if (!active()) return;
      }
    } catch (reason) {
      if (!active()) return;
      if (quiet(reason)) {
        cancel();
        invalidated.current();
        return;
      }
      clearTimer();
      const fields = reason instanceof ApiError ? reason.fields ?? {} : {};
      const missingJob =
        step !== 'create' &&
        reason instanceof ApiError &&
        reason.status === 404 &&
        reason.code === 'NOT_FOUND';
      setState({
        phase: 'error',
        job: missingJob ? null : currentJob,
        retry: missingJob ? 'create' : retry,
        fields,
        error: missingJob ? t.expired : fields.reason ? '' : errorText(reason),
      });
    } finally {
      if (active()) pending.current = false;
    }
  };
  return {
    ...state,
    working: ['creating', 'polling', 'downloading'].includes(state.phase),
    start: (reason: string) => void run('create', reason),
    retryJob: () => {
      if (
        latest.current.retry === 'poll' ||
        latest.current.retry === 'download'
      )
        void run(latest.current.retry);
    },
    cancel,
    clearError: () =>
      setState((prior) => ({ ...prior, error: '', fields: {} })),
  };
}
