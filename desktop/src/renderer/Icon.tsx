import type { ReactNode } from 'react'

/** Drawn on a 20 × 20 grid. */
const ICONS = {
  bookmark: <path d="M5.5 3.5h9v13L10 13l-4.5 3.5z" />,
  bookmarked: <path d="M5.5 3.5h9v13L10 13l-4.5 3.5z" fill="currentColor" />,
  list: <path d="M3.5 5.5h.01M7 5.5h9.5M3.5 10h.01M7 10h9.5M3.5 14.5h.01M7 14.5h9.5" />,
  later: <><circle cx="10" cy="10" r="6.75" /><path d="M10 6.25V10l2.5 1.75" /></>,
  close: <path d="m5.5 5.5 9 9m0-9-9 9" />,
  back: <path d="M7.5 4.5 4 8l3.5 3.5M4.25 8H12a4 4 0 0 1 0 8H8.5" />,
  forward: <path d="M12.5 4.5 16 8l-3.5 3.5M15.75 8H8a4 4 0 0 0 0 8h3.5" />,
  more: <path d="M5 10h.01M10 10h.01M15 10h.01" strokeWidth="2.2" />,
  erase: <path d="m8 16-4.2-4.2a1.2 1.2 0 0 1 0-1.7l6.3-6.3a1.2 1.2 0 0 1 1.7 0l4.4 4.4a1.2 1.2 0 0 1 0 1.7L10 16zm-1.3-9 6.3 6.3M8 16h8.5" />,
  comment: <path d="M5 4h10a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 15 13h-4.5L7 16.25V13H5a1.5 1.5 0 0 1-1.5-1.5v-6A1.5 1.5 0 0 1 5 4zM7 7.25h6M7 9.75h4" />,
  find: <><circle cx="8.75" cy="8.75" r="5" /><path d="m12.5 12.5 4 4" /></>,
  minus: <path d="M5 10h10" />,
  plus: <path d="M5 10h10M10 5v10" />,
  up: <path d="m5.5 12 4.5-4.5 4.5 4.5" />,
  down: <path d="m5.5 8 4.5 4.5L14.5 8" />,
  save: <path d="M10 3.5v9m-3.5-3.25L10 12.75l3.5-3.5M4 13.5v2A1.25 1.25 0 0 0 5.25 16.75h9.5A1.25 1.25 0 0 0 16 15.5v-2" />,
  saved: <><circle cx="10" cy="10" r="6.75" /><path d="m7 10.25 2.1 2.1L13.2 8" /></>,
  browser: <><circle cx="10" cy="10" r="6.75" /><path d="M3.25 10h13.5M10 3.25c2 2 2.9 4.25 2.9 6.75S12 14.75 10 16.75C8 14.75 7.1 12.5 7.1 10S8 5.25 10 3.25z" /></>,
  pane: <><rect x="3" y="4" width="14" height="12" rx="2" /><path d="M12.25 4v12" /></>,
  note: <path d="M11 3.5H5.5A1.5 1.5 0 0 0 4 5v10a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 16 15V9M8.5 11.5l.5-2.5 6-6 2 2-6 6z" />,
  quote: <path d="M8 6C5.5 6.5 4.5 8.25 4.5 10.5V14H8.5v-3.75H6.25M15.5 6c-2.5.5-3.5 2.25-3.5 4.5V14h4v-3.75h-2.25" />,
  folder: <path d="M3 6a1.5 1.5 0 0 1 1.5-1.5H8l1.75 2h5.75A1.5 1.5 0 0 1 17 8v6a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14z" />,
  sun: <><circle cx="10" cy="10" r="3.25" /><path d="M10 2.75v1.5M10 15.75v1.5M2.75 10h1.5M15.75 10h1.5M4.9 4.9l1 1M14.1 14.1l1 1M15.1 4.9l-1 1M5.9 14.1l-1 1" /></>,
  moon: <path d="M16 11.75A6.5 6.5 0 1 1 8.25 4a5.25 5.25 0 0 0 7.75 7.75z" />,
  gem: <path d="m7 3.5 6 1.5 2.5 5.5-3 6-5.5-1L4.5 9.5zM7 3.5l2 6-2 6M13 5 9 9.5l3.5 7" />,
  refresh: <path d="M15.75 8A6.25 6.25 0 1 0 16.25 11M16 4.25V8h-3.75" />,
  settings: <path d="M3.5 6.5h7M14.5 6.5h2M3.5 13.5h2M9.5 13.5h7M12.5 4.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM7.5 11.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4z" />,
} satisfies Record<string, ReactNode>

export function Icon({ name }: { name: keyof typeof ICONS }) {
  return <svg className="icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONS[name]}</svg>
}

/** MarkIcon in App/Views/WebAndPDF.swift: "Ab" under a highlighter, or over a wavy line. */
export function MarkIcon({ kind, color }: { kind: 'highlight' | 'underline'; color: string }) {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden>
      {kind === 'highlight' ? <rect x="0.5" y="3" width="19" height="14" rx="3" fill={color} />
        : <path d="M1.5 16.5q2.1-2.4 4.25 0t4.25 0 4.25 0 4.25 0" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" />}
      <text x="10" y="14" textAnchor="middle" fontSize="12" fontWeight="600" fill={kind === 'highlight' ? '#1a1d24' : 'currentColor'}>Ab</text>
    </svg>
  )
}

/** ViewModeIcon: a page with two columns; in column view only the left one is lit. */
export function ColumnsIcon({ on }: { on: boolean }) {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden>
      <rect x="3" y="2.25" width="14" height="15.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5.75 5h3.25v10H5.75z" fill="currentColor" />
      <path d="M11 5h3.25v10H11z" fill="currentColor" opacity={on ? 0.25 : 1} />
    </svg>
  )
}
