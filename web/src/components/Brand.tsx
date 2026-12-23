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
        <path fill="#172f58" d="M11 21Q5 6 20 5Q33 4 29 21L25 13Q21 16 13 14Z" />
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
