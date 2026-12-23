import type { ReactNode } from 'react'

const FILLED = { fill: 'currentColor', stroke: 'none', fillRule: 'evenodd' } as const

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
  share: <path d="M10 12.5V3m-3.250 3L10 2.750 13.250 6M7 8.500H5.500A1.500 1.500 0 0 0 4 10v5.500A1.500 1.500 0 0 0 5.500 17h9a1.500 1.500 0 0 0 1.500-1.500V10a1.500 1.500 0 0 0-1.500-1.500H13" />,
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
  // Filled ones, for the sidebar, the types and row states. Drawn here: Apple's symbols may only be used on Apple's systems.
  weekly: <g {...FILLED}><path d="M7.5 3h9A1.5 1.5 0 0 1 18 4.5v11a1.5 1.5 0 0 1-1.5 1.5H5.6A2.6 2.6 0 0 0 6 15.5v-11A1.5 1.5 0 0 1 7.5 3zM8.5 5.5v3h7v-3zM8.5 10.4v1.3h7v-1.3zM8.5 13.2v1.3h7v-1.3z" /><path d="M5 6v9.5a1.5 1.5 0 0 1-3 0v-8A1.5 1.5 0 0 1 3.5 6z" /></g>,
  book: <path {...FILLED} d="M6.25 2h9.25a.5.5 0 0 1 .5.5V14H6.5a1.25 1.25 0 0 0 0 2.5H16v1a.5.5 0 0 1-.5.5h-9A2.5 2.5 0 0 1 4 15.5V4.25A2.25 2.25 0 0 1 6.25 2z" />,
  books: <g {...FILLED}><path d="M2.4 4.5h2.7a.6.6 0 0 1 .6.6v11.3a.6.6 0 0 1-.6.6H2.4a.6.6 0 0 1-.6-.6V5.1a.6.6 0 0 1 .6-.6zM1.8 7v1.1h3.9V7zM7.3 2.5h3.1a.6.6 0 0 1 .6.6v13.3a.6.6 0 0 1-.6.6H7.3a.6.6 0 0 1-.6-.6V3.1a.6.6 0 0 1 .6-.6zM6.7 5v1.1H11V5zM6.7 13.4v1.1H11v-1.1z" /><path d="m12.4 4.6 2.6-.7a.6.6 0 0 1 .7.4l2.9 11a.6.6 0 0 1-.4.7l-2.6.7a.6.6 0 0 1-.7-.4L12 5.3a.6.6 0 0 1 .4-.7z" /></g>,
  page: <g {...FILLED}><path d="M5.5 2H10v4.75A1.75 1.75 0 0 0 11.75 8.5H16v8a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 16.5v-13A1.5 1.5 0 0 1 5.5 2zM6.75 10.75v1.2h6.5v-1.2zM6.75 13.5v1.2h6.5v-1.2z" /><path d="M11.3 2.1 15.9 7.2h-4.1a.5.5 0 0 1-.5-.5z" /></g>,
  plainPage: <path {...FILLED} d="M5.5 2h9A1.5 1.5 0 0 1 16 3.5v13a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 16.5v-13A1.5 1.5 0 0 1 5.5 2zM6.75 5v1.2h6.5V5zM6.75 7.9v1.2h6.5V7.9zM6.75 10.8V12h4v-1.2z" />,
  medical: <path {...FILLED} d="M7 5V3.75A1.75 1.75 0 0 1 8.75 2h2.5A1.75 1.75 0 0 1 13 3.75V5h3.5A1.5 1.5 0 0 1 18 6.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 15.5v-9A1.5 1.5 0 0 1 3.5 5zM8.4 5h3.2V3.9a.5.5 0 0 0-.5-.5H8.9a.5.5 0 0 0-.5.5zM9.1 7.7V10.1H6.7v1.8h2.4v2.4h1.8v-2.4h2.4v-1.8h-2.4V7.7z" />,
  collections: <path {...FILLED} d="M6 2h8a1 1 0 0 1 1 1v14.2a.5.5 0 0 1-.8.4L10 14.2l-4.2 3.4a.5.5 0 0 1-.8-.4V3a1 1 0 0 1 1-1z" />,
  checklist: <><circle {...FILLED} cx="4.5" cy="5.5" r="3" /><path d="m3.2 5.6 1 1 1.7-2.2" stroke="var(--sidebar, #fff)" strokeWidth="1.1" /><circle cx="4.5" cy="14" r="2.3" /><path d="M10 5.5h8M10 14h8" strokeWidth="1.7" /></>,
  notes: <><rect x="2" y="3.5" width="16" height="13" rx="2" strokeWidth="1.6" /><path {...FILLED} d="M2 7V5.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2V7z" /><path d="M5.5 10h9M5.5 13h6" /></>,
  quotes: <path {...FILLED} d="M8.6 5.2c.4.3.3.8-.1 1C6.9 7 6 8 5.8 9.3a2.9 2.9 0 1 1-2.9 3c0-3.7 1.5-6 4.6-7.3a1 1 0 0 1 1.1.2zM17.6 5.2c.4.3.3.8-.1 1-1.6.8-2.5 1.8-2.7 3.1a2.9 2.9 0 1 1-2.9 3c0-3.7 1.5-6 4.6-7.3a1 1 0 0 1 1.1.2z" />,
  check: <path d="m4.5 10.5 3.5 3.5 7.5-8.5" strokeWidth="2" />,
  zoomOut: <><circle cx="8.75" cy="8.75" r="6" /><path d="m13.25 13.25 4 4M6 8.75h5.5" /></>,
  zoomIn: <><circle cx="8.75" cy="8.75" r="6" /><path d="m13.25 13.25 4 4M6 8.75h5.5M8.75 6v5.5" /></>,
  compass: <><circle cx="10" cy="10" r="7.25" /><path d="m13.5 6.5-2.2 4.8-4.8 2.2 2.2-4.8z" /></>,
  circle: <circle cx="10" cy="10" r="7.25" />,
  gear: <><circle cx="10" cy="10" r="5.6" /><circle cx="10" cy="10" r="2" /><circle cx="10" cy="10" r="7.1" strokeWidth="1.7" strokeLinecap="butt" strokeDasharray="2.3 3.276" /></>,
  flask: <path {...FILLED} d="M7 2h6a.7.7 0 0 1 0 1.4h-.5v4.2l4.3 7.7A1.8 1.8 0 0 1 15.2 18H4.8a1.8 1.8 0 0 1-1.6-2.7l4.3-7.7V3.4H7A.7.7 0 0 1 7 2z" />,
  bubble: <path {...FILLED} d="M4.5 3h11A2.5 2.5 0 0 1 18 5.5v6a2.5 2.5 0 0 1-2.5 2.5H9.5L6 17.5V14H4.5A2.5 2.5 0 0 1 2 11.5v-6A2.5 2.5 0 0 1 4.5 3zM5.75 6.3v1.2h8.5V6.3zM5.75 9.3v1.2h6V9.3z" />,
  imports: <g {...FILLED}><path d="M9.2 2h1.6v6.2l2-2 1.1 1.1-3.9 3.9-3.9-3.9 1.1-1.1 2 2z" /><path d="M4.5 9.5H6l4 4 4-4h1.5A1.5 1.5 0 0 1 17 11v5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 16v-5a1.5 1.5 0 0 1 1.5-1.5z" /></g>,
  popOut: <><path d="M8.5 4.500H5.500a1.500 1.500 0 0 0-1.500 1.500v8.500a1.500 1.500 0 0 0 1.500 1.500H14a1.500 1.500 0 0 0 1.500-1.500v-3" /><path d="M11.500 4h4.500v4.500M16 4l-6.500 6.500" /></>,
  putBack: <><path d="M11.500 4.500H14.500a1.500 1.500 0 0 1 1.500 1.500v8a1.500 1.500 0 0 1-1.500 1.500H6A1.500 1.500 0 0 1 4.500 14v-3" /><path d="M8.500 11.500H4V7M4 11.500l6.500-6.500" /></>,
  addPane: <><rect x="3" y="4.500" width="14" height="11" rx="2" /><path d="M10 4.500v11M13.500 8v4M11.500 10h4" /></>,
  clip: <path d="M13.8 6.2l-5.6 5.6a1.5 1.5 0 0 0 2.1 2.1l5.7-5.7a3 3 0 0 0-4.3-4.3L5.9 9.700a4.500 4.500 0 0 0 6.400 6.400l4.200-4.200" />,
  person: <g {...FILLED}><circle cx="10" cy="6.5" r="3.3" /><path d="M3.8 16.5c0-3.4 2.4-5.6 6.2-5.6s6.2 2.2 6.2 5.6z" /></g>,
  people: <g {...FILLED}><circle cx="13.2" cy="6.7" r="2.9" /><path d="M8.2 16c0-3 2-5 5-5s5 2 5 5z" /><circle cx="6" cy="7.3" r="2.3" /><path d="M1.5 15.5c0-2.7 1.7-4.5 4.5-4.5.8 0 1.5.15 2.1.4A6.3 6.3 0 0 0 6.8 15.5z" /></g>,
  question: <><circle cx="10" cy="10" r="7.25" /><path d="M7.9 8.1a2.15 2.15 0 1 1 3.3 1.8c-.8.5-1.2.9-1.2 1.7M10 13.9h.01" /></>,
  questioned: <><circle {...FILLED} cx="10" cy="10" r="8" /><path d="M7.9 8.1a2.15 2.15 0 1 1 3.3 1.8c-.8.5-1.2.9-1.2 1.7M10 13.9h.01" stroke="#fff" /></>,
  dismiss: <><circle cx="10" cy="10" r="7.25" /><path d="m7.4 7.4 5.2 5.2m0-5.2-5.2 5.2" /></>,
  bringBack: <><circle cx="10" cy="10" r="7.25" /><path d="M8.3 6.3 6.3 8.3l2 2M6.5 8.3h4.7a2.3 2.3 0 0 1 0 4.6H8.7" /></>,
  ticked: <><circle {...FILLED} cx="10" cy="10" r="8" /><path d="m6.6 10.3 2.3 2.3 4.4-5" stroke="var(--tick, #fff)" strokeWidth="1.7" /></>,
  envelope: <><rect x="2" y="4" width="16" height="12" rx="1.8" /><path d="m2.7 5 6.2 5.4a1.7 1.7 0 0 0 2.2 0L17.3 5M2.8 15.2l5-5M17.2 15.2l-5-5" strokeWidth="1.1" /></>,
  addToList: <><circle {...FILLED} cx="5" cy="5.5" r="3.2" /><path d="M5 3.9v3.2M3.4 5.5h3.2" stroke="var(--row, #fff)" strokeWidth="1.1" /><path d="M10.5 5.5h7M3 11h14.5M3 15.5h14.5" /></>,
  onList: <><circle {...FILLED} cx="5" cy="5.5" r="3.2" /><path d="m3.5 5.6 1.1 1.1 1.8-2.3" stroke="var(--row, #fff)" strokeWidth="1.1" /><path d="M10.5 5.5h7M3 11h14.5M3 15.5h14.5" /></>,
  sidebar: <><rect x="2.25" y="3.75" width="15.5" height="12.5" rx="2.5" /><path d="M8 3.75v12.5M4.5 7h1.25M4.5 9.5h1.25M4.5 12h1.25" /></>,
  number: <path d="M8 3.5 6.5 16.5M13.5 3.5 12 16.5M4 7.5h12.5M3.5 12.5H16" />,
  tag: <><path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h5.2l7 7a1.5 1.5 0 0 1 0 2.1l-4.6 4.6a1.5 1.5 0 0 1-2.1 0l-7-7z" /><path d="M6.6 6.6h.01" strokeWidth="2" /></>,
  chevron: <path d="m7.5 5 5 5-5 5" strokeWidth="1.9" />,
  text: <path d="M4 5.5V4h12v1.5M10 4v12M8 16h4" />,
  filter: <path d="M3 6h14M5.5 10h9M8 14h4" />,
  // Settings
  key: <><circle cx="10" cy="5.6" r="3.9" /><path d="M10 4.4h.01" strokeWidth="1.8" /><path d="M8.6 9.3v7.4l1.6 1.6 1.7-1.7-1.3-1.4 1.3-1.4-1.2-1.3 1-1.1V9.2" /></>,
  filterCircle: <><circle cx="10" cy="10" r="7.6" /><path d="M5.9 7.6h8.2M7.1 10.3h5.8M8.500 13h3" /></>,
  downloadCircle: <><circle cx="10" cy="10" r="7.6" /><path d="M10 6.200v7.400M7.200 11l2.800 2.800 2.800-2.800" /></>,
  booksLine: <path d="M2.200 4.800h3.300v12.200H2.200zM5.500 3h4.600v14H5.500zM7.200 5.400h1.300M7.200 14.600h1.300M11.600 4.300l3.100-.6 2.700 12.700-3.100.6z" />,
  peopleLine: <g transform="translate(10 10) scale(1.16) translate(-10 -10)"><circle cx="6.200" cy="6.600" r="2.200" /><circle cx="13.300" cy="6" r="2.500" /><path d="M8.300 15.800c0-2.900 2-4.700 5-4.700s5 1.800 5 4.700zM6.700 15.800H1.700c0-2.700 1.700-4.300 4.500-4.300.900 0 1.700.2 2.300.5" /></g>,
  rectangles: <g transform="translate(10 10) scale(1.06) translate(-10 -10)"><path d="M4.800 13H3.600A1.600 1.600 0 0 1 2 11.400V5.100a1.600 1.600 0 0 1 1.600-1.600h9.800A1.600 1.600 0 0 1 15 5.100v1" /><rect x="5.300" y="6.800" width="12.700" height="9.700" rx="1.600" /></g>,
  letters: <text x="10" y="15.200" textAnchor="middle" fontSize="15.500" fill="currentColor" stroke="none">Aa</text>,
  syncArrows: <g transform="translate(10 10) scale(1.16) translate(-10 -10)"><path d="M4 8.300a6.400 6.400 0 0 1 11.900-.5M16 11.700a6.400 6.400 0 0 1-11.900.5" /><path {...FILLED} d="M17.900 7.400h-4.200l2.300 3.200zM2.100 12.600h4.200L4 9.400z" /></g>,
  bookOpen: <path d="M10 5.300C8.700 4.200 6.800 3.700 4.300 3.700a1.800 1.800 0 0 0-1.800 1.800v10.300c3-.6 5.700-.3 7.500 1 1.800-1.300 4.500-1.600 7.500-1V5.500a1.800 1.800 0 0 0-1.800-1.800c-2.500 0-4.400.5-5.700 1.600zM10 5.300v11.500" />,
  sparkles: <g {...FILLED}><path d="M11.500 5.500c.700 3.900 1.800 5 5.700 5.700-3.900.700-5 1.800-5.700 5.700-.700-3.900-1.800-5-5.700-5.700 3.900-.700 5-1.800 5.700-5.700zM5 3c.3 1.800.8 2.300 2.600 2.600C5.800 5.900 5.300 6.400 5 8.200 4.700 6.400 4.200 5.900 2.400 5.600 4.200 5.300 4.700 4.800 5 3z" /></g>,
  calendar: <><rect x="2.500" y="3.500" width="15" height="13.500" rx="2" /><path d="M2.500 7.200h15" strokeWidth="2" /><path d="M6 10.500h.01M8.700 10.500h.01M11.300 10.500h.01M14 10.500h.01M6 13.600h.01M8.700 13.600h.01M11.300 13.600h.01" strokeWidth="1.600" /></>,
  richPage: <><rect x="4" y="2" width="12" height="16" rx="2" /><path d="M7 5.500h2M11 5.500h2.300M7 8.300h6.300M7 14.800v-3.300h6.300v3.300z" /></>,
  noteText: <><rect x="2" y="3.500" width="16" height="13" rx="2" /><path d="M2.200 6h15.600" strokeWidth="1.800" /><path d="M5.500 10h9M5.500 13h6" /></>,
  importBox: <path d="M7 7H5.500A1.500 1.500 0 0 0 4 8.500v7A1.500 1.500 0 0 0 5.500 17h9a1.500 1.500 0 0 0 1.500-1.500v-7A1.500 1.500 0 0 0 14.500 7H13M10 2.500v9.300M7.200 9.200 10 12l2.800-2.800" />,
  pencil: <path d="M16.500 3.500 6 14l-2.500 2.500" strokeWidth="2" />,
  archive: <path d="M2.500 4h15v3.500h-15zM3.800 7.500V15a1.500 1.500 0 0 0 1.500 1.500h9.400a1.500 1.500 0 0 0 1.500-1.500V7.500M8 10.500h4" />,
  minusCircle: <><circle cx="10" cy="10" r="8" /><path d="M6.500 10h7" /></>,
  plusCircle: <><circle cx="10" cy="10" r="8" /><path d="M6.500 10h7M10 6.500v7" /></>,
  updown: <path d="m6.500 8 3.500-3.500L13.500 8M6.500 12l3.500 3.500 3.500-3.500" strokeWidth="2" />,
  handle: <path d="M3 6.500h14M3 10h14M3 13.500h14" />,
  warning: <path d="M10 3 2 16.800h16zM10 8v4.300M10 14.500h.01" />,
  bulb: <path d="M7.500 14c0-1.700-2.500-3-2.500-6a5 5 0 0 1 10 0c0 3-2.500 4.300-2.500 6zM8 17h4" />,
  shield: <path d="M10 2.500 16.500 5v4.500c0 4-2.600 6.700-6.500 8-3.900-1.300-6.500-4-6.500-8V5zM7.200 10l2 2 3.700-4.300" />,
  personKey: <><circle cx="8" cy="6.500" r="2.800" /><path d="M12 16H2.500c0-3 2-5 5.500-5 1 0 2 .2 2.700.5" /><circle cx="15" cy="11.500" r="1.900" /><path d="M15 13.400V18" /></>,
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof ICONS

export function Icon({ name }: { name: IconName }) {
  return <svg className="icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONS[name]}</svg>
}

/** MarkIcon in App/Views/WebAndPDF.swift: "Ab" under a highlighter, or over a wavy line. */
export function MarkIcon({ kind }: { kind: 'highlight' | 'underline' }) {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden>
      {kind === 'highlight' ? <rect x="0.5" y="3" width="19" height="14" rx="3" fill="currentColor" opacity="0.42" />
        : <path d="M1.5 16.5q2.1-2.4 4.25 0t4.25 0 4.25 0 4.25 0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />}
      <text x="10" y="14" textAnchor="middle" fontSize="12" fontWeight="600" fill="currentColor">Ab</text>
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
