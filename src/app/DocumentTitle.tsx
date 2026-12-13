import { useEffect } from 'react';
import { branding } from '../config/app';

export function DocumentTitle({ title }: { title: string }) {
  useEffect(() => {
    document.title = `${title} · ${branding.name}`;
  }, [title]);

  return null;
}
