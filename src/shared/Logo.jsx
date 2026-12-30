export const Logo = ({ size = 20 }) => (
  <svg className="logo" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect width="16" height="16" rx="3.5" fill="#14181f" />
    <path d="M4 13V8M8 13V4M12 13V9.5" strokeWidth="1.7" stroke="#fff" />
    <circle cx="4" cy="7" r="1.9" fill="#338ced" /><circle cx="8" cy="4" r="1.9" fill="#e76624" /><circle cx="12" cy="9" r="1.9" fill="#00a888" />
  </svg>
);
