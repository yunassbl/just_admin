import { fireEvent, screen, within } from '@testing-library/react';
import { labels as l } from '../config/labels';

export function confirmDemoReset() {
  fireEvent.click(screen.getByRole('button', { name: l.reset }));
  const dialog = screen.getByRole('dialog', { name: l.demoReset.title });
  fireEvent.click(
    within(dialog).getByRole('button', { name: l.demoReset.action })
  );
}
