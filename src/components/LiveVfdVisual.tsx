import { useEffect, useRef } from 'react';

interface LiveVfdVisualProps {
  frequencyHz: number;
  maxFreqHz: number;
  running: boolean;
  reverse: boolean;
  fault: boolean;
  modelLabel?: string;
}

export function LiveVfdVisual({
  frequencyHz,
  maxFreqHz,
  running,
  reverse,
  fault,
  modelLabel = 'A650',
}: LiveVfdVisualProps) {
  const rotorRef = useRef<SVGGElement | null>(null);
  const angleRef = useRef(0);
  const stateRef = useRef({ frequencyHz, maxFreqHz, reverse });

  useEffect(() => {
    stateRef.current = { frequencyHz, maxFreqHz, reverse };
  }, [frequencyHz, maxFreqHz, reverse]);

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      const { frequencyHz: hz, maxFreqHz: maxF, reverse: rev } = stateRef.current;
      if (hz > 0.05 && rotorRef.current) {
        const degPerSec = 90 + (hz / Math.max(1, maxF)) * 540;
        const dir = rev ? -1 : 1;
        angleRef.current = (angleRef.current + dir * degPerSec * dt) % 360;
        rotorRef.current.setAttribute('transform', `rotate(${angleRef.current.toFixed(1)} 46 88.5)`);
      }
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const isRunning = (running || frequencyHz > 0.05) && !fault;
  const screenColor = fault ? '#f87171' : isRunning ? '#4ade80' : '#22d3ee';

  return (
    <svg
      className="h-[108px] w-[84px] shrink-0 drop-shadow-[0_4px_10px_rgba(0,0,0,0.55)]"
      viewBox="0 0 92 120"
      aria-label="Живая модель частотного преобразователя"
    >
      <defs>
        <linearGradient id="reactVfdChassis" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#27364d" />
          <stop offset="55%" stopColor="#141e2e" />
          <stop offset="100%" stopColor="#0b111c" />
        </linearGradient>
        <linearGradient id="reactVfdBezel" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1c293d" />
          <stop offset="100%" stopColor="#0c131f" />
        </linearGradient>
      </defs>

      {/* Крепёжные ушки */}
      <rect x="18" y="1" width="12" height="5" rx="1.5" fill="#334155" />
      <rect x="62" y="1" width="12" height="5" rx="1.5" fill="#334155" />
      <rect x="18" y="114" width="12" height="5" rx="1.5" fill="#334155" />
      <rect x="62" y="114" width="12" height="5" rx="1.5" fill="#334155" />

      {/* Корпус ЧРП */}
      <rect
        x="6"
        y="5"
        width="80"
        height="110"
        rx="6"
        fill="url(#reactVfdChassis)"
        stroke="#3b5274"
        strokeWidth="1.4"
      />

      {/* Шильдик */}
      <text x="14" y="16" fill="#38bdf8" fontFamily="system-ui, sans-serif" fontSize="7.5" fontWeight="800">
        ONI
      </text>
      <text
        x="78"
        y="16"
        textAnchor="end"
        fill="#64748b"
        fontFamily="ui-monospace, Consolas, monospace"
        fontSize="6.5"
      >
        {modelLabel}
      </text>

      {/* Панель оператора */}
      <rect x="12" y="20" width="68" height="44" rx="3.5" fill="url(#reactVfdBezel)" stroke="#293b56" strokeWidth="1" />

      {/* Цифровой LED-экран */}
      <rect x="16" y="24" width="60" height="18" rx="2" fill="#05080f" stroke="#1e293b" strokeWidth="1" />
      <text
        x="72"
        y="37"
        textAnchor="end"
        fill={screenColor}
        fontFamily="ui-monospace, Consolas, monospace"
        fontSize="12.5"
        fontWeight="700"
      >
        {fault ? 'Err!' : frequencyHz.toFixed(2)}
      </text>

      {/* Светодиоды RUN / REV / FLT */}
      <circle cx="21" cy="49" r="2.6" fill={isRunning ? '#22c55e' : '#1e293b'} />
      <text x="26" y="51.2" fill="#94a3b8" fontFamily="system-ui, sans-serif" fontSize="5.5">
        RUN
      </text>
      <circle cx="43" cy="49" r="2.6" fill={isRunning && reverse ? '#38bdf8' : '#1e293b'} />
      <text x="48" y="51.2" fill="#94a3b8" fontFamily="system-ui, sans-serif" fontSize="5.5">
        REV
      </text>
      <circle
        cx="64"
        cy="49"
        r="2.6"
        fill={fault ? '#ef4444' : '#1e293b'}
        className={fault ? 'animate-pulse' : ''}
      />
      <text x="69" y="51.2" fill="#94a3b8" fontFamily="system-ui, sans-serif" fontSize="5.5">
        FLT
      </text>

      {/* Декоративные кнопки пульта */}
      <rect x="17" y="55" width="14" height="5" rx="1" fill="#14532d" stroke="#22c55e" strokeWidth="0.6" />
      <rect x="35" y="55" width="14" height="5" rx="1" fill="#1e293b" stroke="#475569" strokeWidth="0.6" />
      <rect x="53" y="55" width="22" height="5" rx="1" fill="#7f1d1d" stroke="#ef4444" strokeWidth="0.6" />

      {/* Секция вентилятора / ротора */}
      <rect x="12" y="68" width="68" height="41" rx="3.5" fill="#090f19" stroke="#1f2e44" strokeWidth="1" />
      <circle cx="46" cy="88.5" r="16.5" fill="#060a12" stroke="#263852" strokeWidth="1.2" />

      <g ref={rotorRef} transform="rotate(0 46 88.5)">
        <path d="M46 88.5 C46 78 52 74 55 78 C57 81 51 86 46 88.5 Z" fill="#38bdf8" opacity="0.88" />
        <path d="M46 88.5 C56.5 88.5 60.5 94.5 56.5 97.5 C53.5 99.5 48.5 93.5 46 88.5 Z" fill="#0ea5e9" opacity="0.88" />
        <path d="M46 88.5 C46 99 40 103 37 99 C35 96 41 91 46 88.5 Z" fill="#38bdf8" opacity="0.88" />
        <path d="M46 88.5 C35.5 88.5 31.5 82.5 35.5 79.5 C38.5 77.5 43.5 83.5 46 88.5 Z" fill="#0ea5e9" opacity="0.88" />
        <circle cx="46" cy="88.5" r="4" fill="#1e293b" stroke="#7dd3fc" strokeWidth="1.2" />
      </g>

      <circle cx="46" cy="88.5" r="11" fill="none" stroke="#1e2d44" strokeWidth="0.7" opacity="0.7" />
      <circle cx="46" cy="88.5" r="16.5" fill="none" stroke="#334a6b" strokeWidth="1" />
    </svg>
  );
}
