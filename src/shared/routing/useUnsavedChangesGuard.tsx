import { useEffect, useLayoutEffect } from 'react';
import { useBlocker } from 'react-router';
import { installUnsavedChangesGuard } from './unsavedChanges';

export function useUnsavedChangesGuard(when: boolean) {
  useLayoutEffect(() => {
    if (!when) return;
    return installUnsavedChangesGuard().retain();
  }, [when]);
}

export function UnsavedChangesPrompt({
  when,
  message,
}: {
  when: boolean;
  message: string;
}) {
  useUnsavedChangesGuard(when);
  // Unmounting releases the blocker before save effects navigate, and leaves
  // clean pages free to follow links even from outside the router.
  return when ? <RoutePrompt message={message} /> : null;
}

function RoutePrompt({ message }: { message: string }) {
  const blocker = useBlocker(true);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm(message)) blocker.proceed();
    else blocker.reset();
  }, [blocker, message]);

  return null;
}
