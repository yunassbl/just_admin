/** @vitest-environment node */
import { renderToString } from 'react-dom/server';
import { SIDEBAR_MOBILE_QUERY, useMediaQuery } from './useMediaQuery';

function Probe({ fallback = false }) {
  return <span>{String(useMediaQuery(SIDEBAR_MOBILE_QUERY, fallback))}</span>;
}

test('renders without window using the requested server fallback', () => {
  expect(typeof window).toBe('undefined');
  expect(renderToString(<Probe />)).toContain('false');
  expect(renderToString(<Probe fallback />)).toContain('true');
});
