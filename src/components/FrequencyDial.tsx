import { useRef } from 'react';

interface FrequencyDialProps {
  value: number;
  maxHz: number;
  onChange: (hz: number) => void;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = Math.abs(endAngle - startAngle) <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export function FrequencyDial({ value, maxHz, onChange }: FrequencyDialProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef(false);

  const safeMax = Math.max(5, maxHz || 50);
  const clamped = Math.max(0, Math.min(safeMax, value));
  const ratio = clamped / safeMax;
  const angle = -135 + ratio * 270;

  const bgPath = describeArc(80, 80, 58, -135, 135);
  const activePath = ratio > 0.002 ? describeArc(80, 80, 58, -135, angle) : '';
  const pStart = polarToCartesian(80, 80, 26, angle);
  const pEnd = polarToCartesian(80, 80, 42, angle);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let deg = (Math.atan2(clientY - cy, clientX - cx) * 180) / Math.PI + 90;
    if (deg > 180) deg -= 360;
    if (deg < -135 && deg > -180) deg = -135;
    if (deg > 135) deg = 135;
    const nextRatio = (deg + 135) / 270;
    const snapped = Math.round(nextRatio * safeMax * 10) / 10;
    onChange(Math.max(0, Math.min(safeMax, snapped)));
  };

  return (
    <div
      className="flex flex-col items-center gap-1.5"
      title="Вращайте мышью или крутите колёсико мыши (Shift = ±0.1 Гц, Ctrl = ±2 Гц)"
    >
      <svg
        ref={svgRef}
        viewBox="0 0 160 160"
        className="h-[144px] w-[144px] cursor-grab select-none touch-none active:cursor-grabbing"
        onPointerDown={(e) => {
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          draggingRef.current = false;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            // ignore
          }
        }}
        onWheel={(e) => {
          e.preventDefault();
          const step = e.shiftKey ? 0.1 : e.ctrlKey ? 2.0 : 0.5;
          const dir = e.deltaY < 0 ? 1 : -1;
          const next = Math.round((clamped + dir * step) * 100) / 100;
          onChange(Math.max(0, Math.min(safeMax, next)));
        }}
      >
        <defs>
          <radialGradient id="reactKnobGrad" cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#2a3a52" />
            <stop offset="65%" stopColor="#131c2b" />
            <stop offset="100%" stopColor="#090e17" />
          </radialGradient>
        </defs>

        <path d={bgPath} fill="none" stroke="#1b293f" strokeWidth="10" strokeLinecap="round" />
        {activePath && (
          <path d={activePath} fill="none" stroke="#22d3ee" strokeWidth="10" strokeLinecap="round" />
        )}

        {Array.from({ length: 11 }, (_, i) => {
          const deg = -135 + i * 27;
          const major = i % 2 === 0;
          const t1 = polarToCartesian(80, 80, major ? 69 : 66, deg);
          const t2 = polarToCartesian(80, 80, 74, deg);
          return (
            <line
              key={i}
              x1={t1.x}
              y1={t1.y}
              x2={t2.x}
              y2={t2.y}
              stroke={major ? '#64748b' : '#334155'}
              strokeWidth={major ? 1.8 : 1.2}
            />
          );
        })}

        <circle cx="80" cy="80" r="46" fill="url(#reactKnobGrad)" stroke="#334a6b" strokeWidth="2" />
        <circle cx="80" cy="80" r="39" fill="none" stroke="#1e2d44" strokeWidth="1" strokeDasharray="3 3" />

        <line
          x1={pStart.x}
          y1={pStart.y}
          x2={pEnd.x}
          y2={pEnd.y}
          stroke="#22d3ee"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <circle cx="80" cy="80" r="24" fill="#070c14" stroke="#22354f" strokeWidth="1.5" />
        <text
          x="80"
          y="79"
          textAnchor="middle"
          fill="#e2f8ff"
          fontFamily="Consolas, monospace"
          fontSize="14"
          fontWeight="700"
        >
          {clamped.toFixed(1)}
        </text>
        <text x="80" y="93" textAnchor="middle" fill="#7dd3fc" fontFamily="Consolas, monospace" fontSize="9">
          Гц
        </text>
      </svg>

      <div className="flex items-center gap-1">
        {[-1, -0.1, 0.1, 1].map((delta) => (
          <button
            key={delta}
            type="button"
            onClick={() => {
              const next = Math.round((clamped + delta) * 100) / 100;
              onChange(Math.max(0, Math.min(safeMax, next)));
            }}
            className="rounded border border-[#2a3c57] bg-[#141f30] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-200 transition-colors hover:bg-[#1e2f47]"
          >
            {delta > 0 ? `+${delta}` : delta}
          </button>
        ))}
      </div>
    </div>
  );
}
