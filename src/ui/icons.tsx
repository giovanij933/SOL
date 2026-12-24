/** Minimal line icons (24 × 24, currentColor). Decorative: always aria-hidden. */

import type { ReactElement } from 'react';

const paths: Record<string, ReactElement> = {
  play: <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none" />,
  pause: (
    <g fill="currentColor" stroke="none">
      <rect x="6.5" y="5.5" width="4" height="13" rx="0.8" />
      <rect x="13.5" y="5.5" width="4" height="13" rx="0.8" />
    </g>
  ),
  reverse: <path d="M11 6.5 4.5 12l6.5 5.5M19.5 6.5 13 12l6.5 5.5" />,
  slower: <path d="M15 6.5 9.5 12l5.5 5.5" />,
  faster: <path d="m9 6.5 5.5 5.5L9 17.5" />,
  now: (
    <g>
      <circle cx="12" cy="12" r="7.5" />
      <path d="M12 8v4.2l2.8 1.8" />
    </g>
  ),
  search: (
    <g>
      <circle cx="10.5" cy="10.5" r="5.5" />
      <path d="m15 15 4.5 4.5" />
    </g>
  ),
  info: (
    <g>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 11v5M12 7.6v.4" />
    </g>
  ),
  close: <path d="m6.5 6.5 11 11m0-11-11 11" />,
  help: (
    <g>
      <circle cx="12" cy="12" r="8" />
      <path d="M9.6 9.6a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1.1.9-1.1 1.6v.5M12 16.6v.4" />
    </g>
  ),
  pin: (
    <g>
      <path d="M12 20.5s-6-5.6-6-10.5a6 6 0 0 1 12 0c0 4.9-6 10.5-6 10.5z" />
      <circle cx="12" cy="10" r="2.2" />
    </g>
  ),
  locate: (
    <g>
      <circle cx="12" cy="12" r="6" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
    </g>
  ),
  /** A phone held up, its top towards the sky. */
  point: (
    <g>
      <rect x="8" y="7" width="8" height="13" rx="1.6" />
      <path d="M12 2.5v2.5M9.5 4 12 2.5 14.5 4" />
    </g>
  ),
  layers: <path d="m12 4.5 8 4-8 4-8-4zM4 12.5l8 4 8-4M4 16.5l8 4 8-4" />,
  bookmark: <path d="M7 4.5h10v15l-5-3.6-5 3.6z" />,
  calendar: (
    <g>
      <rect x="4.5" y="6" width="15" height="13.5" rx="2" />
      <path d="M4.5 10.5h15M8.5 4v4M15.5 4v4" />
    </g>
  ),
  more: (
    <g fill="currentColor" stroke="none">
      <circle cx="6" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="18" cy="12" r="1.6" />
    </g>
  ),
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[name]}
    </svg>
  );
}
