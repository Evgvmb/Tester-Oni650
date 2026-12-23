export function BrandVfdIcon({ className = 'h-7 w-7 shrink-0' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="reactBrandVfdBody" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#2b3d57" />
          <stop offset="100%" stopColor="#0f1726" />
        </linearGradient>
      </defs>
      <rect
        x="4"
        y="2"
        width="28"
        height="32"
        rx="4"
        fill="url(#reactBrandVfdBody)"
        stroke="#38bdf8"
        strokeWidth="1.5"
      />
      <rect x="8" y="6" width="20" height="9" rx="1.5" fill="#060c14" stroke="#1e3a5f" strokeWidth="1" />
      <text
        x="18"
        y="13"
        textAnchor="middle"
        fill="#22d3ee"
        fontFamily="ui-monospace, Consolas, monospace"
        fontSize="6.8"
        fontWeight="700"
      >
        50.0
      </text>
      <circle cx="10.5" cy="19" r="1.6" fill="#22c55e" />
      <circle cx="15.5" cy="19" r="1.6" fill="#38bdf8" />
      <circle cx="20.5" cy="19" r="1.6" fill="#475569" />
      <circle cx="25.5" cy="19" r="2.2" fill="#1e293b" stroke="#38bdf8" strokeWidth="0.9" />
      <line x1="9" y1="24.5" x2="27" y2="24.5" stroke="#334155" strokeWidth="1.3" strokeLinecap="round" />
      <line x1="9" y1="27.5" x2="27" y2="27.5" stroke="#334155" strokeWidth="1.3" strokeLinecap="round" />
      <line x1="9" y1="30.5" x2="27" y2="30.5" stroke="#334155" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}
