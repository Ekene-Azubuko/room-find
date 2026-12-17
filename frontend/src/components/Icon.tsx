import type { CSSProperties } from "react";

const paths = {
  roomFind: (
    <>
      <path d="m2 10 8-7 8 7M4 9v11h7M8 20v-6h3" />
      <circle cx="16" cy="15" r="4" />
      <path d="m19 18 3 3" />
    </>
  ),
  person: <><circle cx="12" cy="7" r="4" /><path d="M4 22v-3a8 8 0 0 1 16 0v3" /></>,
  camera: <><path d="m8 5 2-3h4l2 3h5v16H3V5Z" /><circle cx="12" cy="13" r="4" /></>,
  birthday: <><path d="M4 13h16v8H4zM4 16q4 4 8 0 4 4 8 0M8 13V9m4 4V9m4 4V9M8 5v1m4-3v3m4-1v1" /></>,
  graduation: <><path d="m2 8 10-5 10 5-10 5ZM6 10v7q6 5 12 0v-7m4-2v9" /></>,
  briefcase: <><rect x="3" y="7" width="18" height="14" rx="2" /><path d="M8 7V3h8v4M3 12q9 6 18 0m-9 1v4" /></>,
  text: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8m-8 4h5" /></>,
  volume: <><path d="m11 4-6 5H2v6h3l6 5Zm4 4a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" /></>,
  moon: <path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z" />,
  paw: <><ellipse cx="12" cy="16" rx="6" ry="5" /><ellipse cx="4" cy="9" rx="2" ry="3" /><ellipse cx="9" cy="5" rx="2" ry="3" /><ellipse cx="15" cy="5" rx="2" ry="3" /><ellipse cx="20" cy="9" rx="2" ry="3" /></>,
  people: <><circle cx="9" cy="7" r="3" /><path d="M2 21v-3a7 7 0 0 1 14 0v3M16 4a3 3 0 0 1 0 6m3 4a6 6 0 0 1 3 5v2" /></>,
  smoking: <><path d="M3 15h18v5H3Zm13 0v5m3-5v5M8 11c-5-4 5-3 0-8m7 8c-5-4 5-3 0-8" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2" /></>,
  bed: <><path d="M3 21V7m18 14V11H3m0 6h18M6 11V6h6v5" /></>,
  search: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="m15 15 6 6" />
    </>
  ),
  close: <path d="m6 6 12 12M6 18 18 6" />,
  home: (
    <>
      <path d="m3 10 9-8 9 8M5 9v12h14V9" />
      <path d="M9 21v-8h6v8" />
    </>
  ),
  arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
  back: <path d="m14 5-7 7 7 7" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  check: <path d="m4 12 5 5L20 6" />,
  sparkles: (
    <>
      <path d="m15 2 1.7 5.3L22 9l-5.3 1.7L15 16l-1.7-5.3L8 9l5.3-1.7L15 2ZM5 14l1.2 3.8L10 19l-3.8 1.2L5 24l-1.2-3.8L0 19l3.8-1.2L5 14Z" />
    </>
  ),
  pin: (
    <>
      <path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  money: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M16 7c-6-4-10 3-4 5s2 9-4 5m4-13v16" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="17" rx="2" />
      <path d="M7 2v6m10-6v6M3 11h18" />
    </>
  ),
  heart: (
    <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" />
  ),
  edit: (
    <>
      <path d="m15 4 5 5M3 21l5-1L21 7a3.5 3.5 0 0 0-5-5L3 15v6ZM13 21h8" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V6a4 4 0 0 1 8 0v4m-4 5v2" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  construction: (
    <>
      <path d="M4 21v-6m16 6v-6M3 7h18v8H3zM3 7l8 8m0-8 8 8M7 2h10M9 2v5m6-5V2" />
    </>
  ),
};
export type IconName = keyof typeof paths;

/** Render the small shared line icons used throughout the reference designs. */
export function Icon({
  name,
  className = "",
  style,
}: {
  name: IconName;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      className={`icon ${className}`}
      style={style}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
