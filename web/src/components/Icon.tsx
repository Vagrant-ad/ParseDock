const ICONS = {
  menu: "M4 5h16M4 12h16M4 19h16",
  plus: "M12 5v14M5 12h14",
  docs: "M3 6h7l2 3h9v11H3zM3 6V4h7l2 2h7v3",
  tasks: "M9 6h12M9 12h12M9 18h12M3 6l1 1 2-3M3 12l1 1 2-3M3 18l1 1 2-3",
  work: "M3 4h18v16H3zM12 4v16M6 8h3M6 12h3M15 8h3M15 12h3",
  api: "M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16",
  trace: "M3 12a9 9 0 1 0 3-6L3 9M3 4v5h5M12 7v5l4 2",
  evals: "M4 4v16h17M9 16v-5M14 16V6M19 16v-8",
  users: "M15 20v-2a6 5 0 0 0-12 0v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M17 4q6 3 0 6M18 14q4 1 3 6",
  ops: "M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10M9 4h4v4H9zM14 10h4v4h-4zM6 16h4v4H6z",
  down: "M6 9l6 6 6-6",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  upload: "M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5",
  exit: "M10 4H4v16h6M10 12h11m-4-4 4 4-4 4",
  close: "M6 6l12 12M6 18 18 6",
  back: "M15 5l-7 7 7 7",
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

export function BrandLogo() {
  return (
    <div className="brand">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="#235bca" />
        <path d="M8 8h12l4 4v12H8z" fill="white" />
        <path d="M12 13h8m-8 4h8m-8 4h4" stroke="#235bca" strokeWidth="2" />
      </svg>
      <span>ParseDock</span>
    </div>
  );
}

export function AvatarMark() {
  return (
    <span className="avatar" aria-hidden="true">
      <svg viewBox="0 0 40 40">
        <circle cx="20" cy="20" r="20" fill="#c7ddff" />
        <path fill="#2455af" d="M4 40Q5 26 20 26T36 40" />
        <path fill="#ffcc9e" d="M16 23h8v7q-4 5-8 0z" />
        <ellipse cx="20" cy="18" rx="9" ry="10" fill="#ffdab8" />
        <path
          fill="#172f58"
          d="M11 21Q5 6 20 5Q33 4 29 21L25 13Q21 16 13 14Z"
        />
        <path
          stroke="#493935"
          fill="none"
          strokeLinecap="round"
          d="M17 19v1m6-1v1m-5 3q2 2 4 0"
        />
      </svg>
    </span>
  );
}