const menuIcons = new Map([
  ['dashboard', 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
  ['box', 'm12 3 9 5v8l-9 5-9-5V8l9-5Zm0 18v-9m-9-4 9 4 9-4M7.5 5.5l9 4.5'],
  [
    'folder',
    'M3 7a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  ],
  ['layers', 'm12 3 9 5-9 5-9-5 9-5Zm9 9-9 5-9-5m18 4-9 5-9-5'],
  ['megaphone', 'M3 9h5l11-5v16L8 15H3V9Zm5 0v6l2 5h3l-2-4m11-6v4'],
  ['chart', 'M3 3v18h18M8 17v-4m5 4V7m5 10v-7'],
  ['activity', 'M2 12h5l3-7 4 14 3-7h5'],
  [
    'users',
    'M15 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m15-6a4 4 0 0 1 3 4v2M12 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm4-3a3 3 0 0 1 0 6',
  ],
  ['history', 'M3 4v5h5m-5 0a9 9 0 1 1 1 8m8-10v5l4 2'],
  [
    'account',
    'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-6-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm-9 8a6 6 0 0 1 12 0',
  ],
  [
    'sliders',
    'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h5m4 0h9M8 4v4m4-4v4m2 2v4m4-4v4m-10 2v4m4-4v4',
  ],
]);
const defaultIcon = 'M5 5h14v14H5zM9 10h6m-6 4h6';

export function MenuIcon({ name }: { name?: string }) {
  return (
    <svg
      className="ja-nav-icon"
      aria-hidden="true"
      focusable="false"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={(name && menuIcons.get(name)) || defaultIcon} />
    </svg>
  );
}
