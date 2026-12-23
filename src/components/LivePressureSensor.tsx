import { useEffect, useMemo, useRef } from 'react';

interface LivePressureSensorProps {
  value: number | null;
  maxVal: number;
  title: string;
  unit: string;
  commPulse: 'idle' | 'ok' | 'err';
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = Math.abs(endAngle - startAngle) <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export function LivePressureSensor({ value, maxVal, title, unit, commPulse }: LivePressureSensorProps) {
  const safeMax = Math.max(0.1, maxVal || 10);
  const ratio = value === null || Number.isNaN(value) ? 0 : Math.max(0, Math.min(1, value / safeMax));
  const targetAngle = -135 + ratio * 270;

  const needleRef = useRef<SVGGElement | null>(null);
  const curAngleRef = useRef(-135);
  const targetAngleRef = useRef(targetAngle);

  useEffect(() => {
    targetAngleRef.current = targetAngle;
  }, [targetAngle]);

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      const diff = targetAngleRef.current - curAngleRef.current;
      if (Math.abs(diff) > 0.1) {
        curAngleRef.current += diff * Math.min(1, dt * 10);
        if (needleRef.current) {
          needleRef.current.setAttribute('transform', `rotate(${curAngleRef.current.toFixed(2)} 110 112)`);
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const ticks = useMemo(() => {
    return Array.from({ length: 21 }, (_, i) => {
      const deg = -135 + i * 13.5;
      const major = i % 4 === 0;
      const p1 = polarToCartesian(110, 112, major ? 54 : 58, deg);
      const p2 = polarToCartesian(110, 112, 64, deg);
      return { i, major, p1, p2, warn: i >= 16 };
    });
  }, []);

  const bgArc = useMemo(() => describeArc(110, 112, 59, -135, 135), []);
  const valArc = ratio > 0.004 ? describeArc(110, 112, 59, -135, targetAngle) : '';
  const displayVal =
    value === null || Number.isNaN(value) ? '--.--' : Math.abs(value) >= 100 ? value.toFixed(1) : value.toFixed(2);
  const ledColor = commPulse === 'ok' ? '#22c55e' : commPulse === 'err' ? '#ef4444' : '#334155';

  return (
    <div className="flex flex-col items-center justify-center rounded-md border border-[#24364f] bg-[radial-gradient(circle_at_50%_35%,#111c2d_0%,#070b12_80%)] p-2">
      <svg
        className="h-[252px] w-[212px] drop-shadow-[0_6px_14px_rgba(0,0,0,0.6)]"
        viewBox="0 0 220 262"
        aria-label="Живой датчик давления Modbus"
      >
        <defs>
          <linearGradient id="reactSteelBody" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="28%" stopColor="#94a3b8" />
            <stop offset="52%" stopColor="#cbd5e1" />
            <stop offset="78%" stopColor="#64748b" />
            <stop offset="100%" stopColor="#1e293b" />
          </linearGradient>
          <linearGradient id="reactBrassNut" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#475569" />
            <stop offset="30%" stopColor="#cbd5e1" />
            <stop offset="60%" stopColor="#94a3b8" />
            <stop offset="100%" stopColor="#334155" />
          </linearGradient>
          <linearGradient id="reactBezelRing" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#94a3b8" />
            <stop offset="45%" stopColor="#334155" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          <radialGradient id="reactDialFace" cx="50%" cy="42%" r="60%">
            <stop offset="0%" stopColor="#111d30" />
            <stop offset="85%" stopColor="#070c15" />
            <stop offset="100%" stopColor="#04070d" />
          </radialGradient>
          <linearGradient id="reactArcGrad" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor="#22d3ee" />
            <stop offset="45%" stopColor="#22c55e" />
            <stop offset="78%" stopColor="#f59e0b" />
            <stop offset="100%" stopColor="#ef4444" />
          </linearGradient>
        </defs>

        {/* Кабель RS-485 и гермоввод M12 */}
        <rect x="104" y="0" width="12" height="14" rx="2" fill="#0f172a" stroke="#334155" strokeWidth="1" />
        <rect x="97" y="12" width="26" height="12" rx="2" fill="url(#reactSteelBody)" stroke="#1e293b" strokeWidth="1" />
        <rect x="92" y="23" width="36" height="10" rx="2" fill="#1e293b" stroke="#475569" strokeWidth="1" />
        <circle cx="110" cy="28" r="3" fill={ledColor} />

        {/* Корпус манометра */}
        <circle cx="110" cy="112" r="78" fill="url(#reactBezelRing)" stroke="#475569" strokeWidth="1.5" />
        <circle cx="110" cy="112" r="70" fill="url(#reactDialFace)" stroke="#1e304a" strokeWidth="1.5" />

        {/* Дуги шкалы */}
        <path d={bgArc} fill="none" stroke="#182538" strokeWidth="9" strokeLinecap="round" />
        {valArc && <path d={valArc} fill="none" stroke="url(#reactArcGrad)" strokeWidth="9" strokeLinecap="round" />}

        {/* Риски */}
        <g>
          {ticks.map((t) => (
            <line
              key={t.i}
              x1={t.p1.x.toFixed(1)}
              y1={t.p1.y.toFixed(1)}
              x2={t.p2.x.toFixed(1)}
              y2={t.p2.y.toFixed(1)}
              stroke={t.warn ? '#f87171' : t.major ? '#94a3b8' : '#334155'}
              strokeWidth={t.major ? 2 : 1.1}
            />
          ))}
        </g>

        <text x="62" y="160" textAnchor="middle" fill="#64748b" fontFamily="ui-monospace, Consolas, monospace" fontSize="8.5">
          0
        </text>
        <text x="110" y="61" textAnchor="middle" fill="#94a3b8" fontFamily="ui-monospace, Consolas, monospace" fontSize="8.5">
          {(safeMax / 2).toFixed(safeMax < 5 ? 1 : 0)}
        </text>
        <text x="158" y="160" textAnchor="middle" fill="#f87171" fontFamily="ui-monospace, Consolas, monospace" fontSize="8.5">
          {safeMax.toFixed(safeMax < 5 ? 1 : 0)}
        </text>

        {/* Встроенный цифровой OLED-экран */}
        <rect x="66" y="128" width="88" height="32" rx="4" fill="#04080f" stroke="#1f3552" strokeWidth="1.2" />
        <text
          x="110"
          y="144"
          textAnchor="middle"
          fill="#22d3ee"
          fontFamily="ui-monospace, Consolas, monospace"
          fontSize="14"
          fontWeight="700"
        >
          {displayVal}
        </text>
        <text x="110" y="155" textAnchor="middle" fill="#7dd3fc" fontFamily="system-ui, sans-serif" fontSize="8.5">
          {unit}
        </text>

        <text x="110" y="88" textAnchor="middle" fill="#94a3b8" fontFamily="system-ui, sans-serif" fontSize="8.5" fontWeight="600">
          {title.toUpperCase().slice(0, 16)}
        </text>

        {/* Живая стрелка */}
        <g ref={needleRef} transform="rotate(-135 110 112)">
          <polygon points="107.5,118 112.5,118 111.2,54 108.8,54" fill="#f97316" />
          <polygon points="108.8,54 111.2,54 110,48" fill="#fb923c" />
        </g>
        <circle cx="110" cy="112" r="8" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.6" />
        <circle cx="110" cy="112" r="3" fill="#38bdf8" />

        {/* Шейка, шестигранник и резьба G1/2 */}
        <rect x="96" y="188" width="28" height="13" fill="url(#reactSteelBody)" stroke="#1e293b" strokeWidth="1" />
        <polygon points="84,201 136,201 139,216 81,216" fill="url(#reactBrassNut)" stroke="#1e293b" strokeWidth="1.2" />
        <line x1="97" y1="201" x2="96" y2="216" stroke="#334155" strokeWidth="1" />
        <line x1="123" y1="201" x2="124" y2="216" stroke="#334155" strokeWidth="1" />

        <rect x="94" y="216" width="32" height="34" rx="2" fill="url(#reactSteelBody)" stroke="#1e293b" strokeWidth="1" />
        <line x1="94" y1="222" x2="126" y2="224" stroke="#1e293b" strokeWidth="1.4" />
        <line x1="94" y1="228" x2="126" y2="230" stroke="#1e293b" strokeWidth="1.4" />
        <line x1="94" y1="234" x2="126" y2="236" stroke="#1e293b" strokeWidth="1.4" />
        <line x1="94" y1="240" x2="126" y2="242" stroke="#1e293b" strokeWidth="1.4" />
        <line x1="94" y1="246" x2="126" y2="248" stroke="#1e293b" strokeWidth="1.4" />
        <rect x="98" y="250" width="24" height="6" rx="1.5" fill="#1e293b" />
      </svg>
    </div>
  );
}
