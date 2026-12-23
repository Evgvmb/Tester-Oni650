import { useEffect, useRef } from 'react';

interface LiveCoriolisSensorProps {
  massFlow: number | null;
  massUnit: string;
  density: number | null;
  densityUnit: string;
  temperature: number | null;
  maxFlow: number;
  modelTag: string;
  commPulse: 'idle' | 'ok' | 'err';
}

export function LiveCoriolisSensor({
  massFlow,
  massUnit,
  density,
  densityUnit,
  temperature,
  maxFlow,
  modelTag,
  commPulse,
}: LiveCoriolisSensorProps) {
  const safeMax = Math.max(0.1, maxFlow || 60);
  const flowVal = massFlow !== null && Number.isFinite(massFlow) ? Math.max(0, massFlow) : 0;
  const flowRatio = Math.max(0, Math.min(1, flowVal / safeMax));

  const flowPathRef = useRef<SVGPathElement | null>(null);
  const flowRatioRef = useRef(flowRatio);

  useEffect(() => {
    flowRatioRef.current = flowRatio;
  }, [flowRatio]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    let rafId = 0;
    let offset = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      const ratio = flowRatioRef.current;
      if (ratio > 0.005 && flowPathRef.current) {
        const speedPxPerSec = 18 + ratio * 72;
        offset = (offset - speedPxPerSec * dt) % 24;
        flowPathRef.current.setAttribute('stroke-dashoffset', offset.toFixed(1));
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const massText =
    massFlow === null || !Number.isFinite(massFlow)
      ? '--.--'
      : `${massFlow >= 0 ? '+' : ''}${Math.abs(massFlow) >= 100 ? massFlow.toFixed(1) : massFlow.toFixed(2)}`;

  const tempText =
    temperature === null || !Number.isFinite(temperature) ? '--.-°C' : `${temperature.toFixed(1)}°C`;

  const densText =
    density === null || !Number.isFinite(density)
      ? '----'
      : Math.abs(density) >= 100
      ? density.toFixed(1)
      : density.toFixed(3);

  const ledColor = commPulse === 'ok' ? '#22c55e' : commPulse === 'err' ? '#ef4444' : '#334155';
  const flowActive = flowRatio > 0.005;

  return (
    <div className="flex flex-col items-center justify-center rounded-md border border-[#24364f] bg-[radial-gradient(circle_at_50%_38%,#111c2d_0%,#070b12_82%)] p-2">
      <svg
        className="h-[252px] w-[224px] drop-shadow-[0_6px_14px_rgba(0,0,0,0.65)]"
        viewBox="0 0 240 262"
        aria-label="Живой кориолисовый массовый расходомер Modbus"
      >
        <defs>
          {/* Матовая нержавеющая сталь U-корпуса */}
          <linearGradient id="corSteelVert" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#cbd5e1" />
            <stop offset="28%" stopColor="#94a3b8" />
            <stop offset="68%" stopColor="#475569" />
            <stop offset="100%" stopColor="#1e293b" />
          </linearGradient>
          <linearGradient id="corSteelHoriz" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="25%" stopColor="#94a3b8" />
            <stop offset="52%" stopColor="#e2e8f0" />
            <stop offset="78%" stopColor="#64748b" />
            <stop offset="100%" stopColor="#1e293b" />
          </linearGradient>
          <linearGradient id="corFlange" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#e2e8f0" />
            <stop offset="45%" stopColor="#64748b" />
            <stop offset="100%" stopColor="#1e293b" />
          </linearGradient>
          {/* Задняя часть корпуса трансмиттера */}
          <linearGradient id="corRearBody" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#cbd5e1" />
            <stop offset="45%" stopColor="#94a3b8" />
            <stop offset="100%" stopColor="#475569" />
          </linearGradient>
          {/* Фирменный синий безель головы (Krohne / промышленный кориолис) */}
          <linearGradient id="corBlueBezel" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#3b82f6" />
            <stop offset="42%" stopColor="#1d4ed8" />
            <stop offset="100%" stopColor="#172554" />
          </linearGradient>
          <radialGradient id="corHeadInner" cx="46%" cy="38%" r="62%">
            <stop offset="0%" stopColor="#1e3a8a" />
            <stop offset="72%" stopColor="#0f1f4b" />
            <stop offset="100%" stopColor="#09132e" />
          </radialGradient>
          <linearGradient id="corFlowGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#0ea5e9" />
            <stop offset="50%" stopColor="#22d3ee" />
            <stop offset="100%" stopColor="#38bdf8" />
          </linearGradient>
        </defs>

        {/* === ТРАНСМИТТЕР (ГОЛОВА ПРИБОРА) === */}
        {/* Два кабельных гермоввода слева (RS-485 + питание 24В) */}
        <g>
          <rect x="44" y="34" width="14" height="10" rx="2" fill="#e2e8f0" stroke="#475569" strokeWidth="1" />
          <rect x="57" y="32" width="12" height="14" rx="1.5" fill="url(#corSteelVert)" stroke="#334155" strokeWidth="1" />
          <rect x="44" y="64" width="14" height="10" rx="2" fill="#e2e8f0" stroke="#475569" strokeWidth="1" />
          <rect x="57" y="62" width="12" height="14" rx="1.5" fill="url(#corSteelVert)" stroke="#334155" strokeWidth="1" />
        </g>

        {/* Серая литая задняя часть корпуса трансмиттера */}
        <path
          d="M 68 25 L 122 18 L 122 92 L 68 85 Q 64 55 68 25 Z"
          fill="url(#corRearBody)"
          stroke="#334155"
          strokeWidth="1.2"
        />
        {/* Синяя задняя крышка (правая кромка за головой) */}
        <ellipse cx="152" cy="56" rx="34" ry="39" fill="#1e3a8a" stroke="#1e40af" strokeWidth="1.2" />

        {/* Передняя круглая синяя голова трансмиттера */}
        <circle cx="134" cy="56" r="42" fill="url(#corBlueBezel)" stroke="#60a5fa" strokeWidth="1.2" strokeOpacity="0.55" />
        {/* Болты по окружности синего безеля */}
        <circle cx="101" cy="36" r="2.2" fill="#0f172a" stroke="#60a5fa" strokeWidth="0.6" />
        <circle cx="167" cy="36" r="2.2" fill="#0f172a" stroke="#60a5fa" strokeWidth="0.6" />
        <circle cx="101" cy="76" r="2.2" fill="#0f172a" stroke="#60a5fa" strokeWidth="0.6" />
        <circle cx="167" cy="76" r="2.2" fill="#0f172a" stroke="#60a5fa" strokeWidth="0.6" />

        {/* Внутренняя лицевая панель головы */}
        <circle cx="134" cy="56" r="33" fill="url(#corHeadInner)" stroke="#3b82f6" strokeWidth="1" strokeOpacity="0.6" />

        {/* Светодиод связи RS-485 на голове */}
        <circle cx="134" cy="29" r="2.6" fill={ledColor} />

        {/* Цифровой LCD/OLED-экран расходомера */}
        <rect x="108" y="35" width="52" height="30" rx="3" fill="#061221" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.65" />
        {/* Основная строка: массовый расход */}
        <text
          x="134"
          y="48.5"
          textAnchor="middle"
          fill="#22d3ee"
          fontFamily="ui-monospace, Consolas, monospace"
          fontSize="11.5"
          fontWeight="700"
        >
          {massText}
        </text>
        {/* Единицы и температура */}
        <text
          x="134"
          y="57.5"
          textAnchor="middle"
          fill="#93c5fd"
          fontFamily="ui-monospace, Consolas, monospace"
          fontSize="6.6"
        >
          {massUnit || 'кг/мин'} · {tempText}
        </text>
        {/* Мини-полоска загрузки шкалы расхода */}
        <rect x="112" y="60.5" width="44" height="2.4" rx="1" fill="#0f2540" />
        <rect
          x="112"
          y="60.5"
          width={Math.max(0, Math.min(44, flowRatio * 44))}
          height="2.4"
          rx="1"
          fill="#22d3ee"
        />

        {/* 4 функциональные кнопки под экраном (как на реальном приборе) */}
        <circle cx="120.5" cy="72.5" r="2.8" fill="#1e293b" stroke="#93c5fd" strokeWidth="0.8" />
        <circle cx="129.5" cy="72.5" r="2.8" fill="#1e293b" stroke="#93c5fd" strokeWidth="0.8" />
        <circle cx="138.5" cy="72.5" r="2.8" fill="#1e293b" stroke="#93c5fd" strokeWidth="0.8" />
        <circle cx="147.5" cy="72.5" r="2.8" fill="#1e293b" stroke="#93c5fd" strokeWidth="0.8" />

        {/* === ШЕЙКА ДАТЧИКА === */}
        <rect x="111" y="96" width="24" height="7" rx="1.5" fill="url(#corSteelHoriz)" stroke="#1e293b" strokeWidth="1" />
        <rect x="114" y="103" width="18" height="40" fill="url(#corSteelHoriz)" stroke="#1e293b" strokeWidth="1" />
        {/* Переходной раструб шейки в измерительный корпус */}
        <path
          d="M 114 139 Q 112 149 98 152 L 148 152 Q 134 149 132 139 Z"
          fill="url(#corSteelVert)"
          stroke="#1e293b"
          strokeWidth="1"
        />

        {/* === ИЗМЕРИТЕЛЬНЫЙ U-КОРПУС И ФЛАНЦЫ === */}
        {/* Горизонтальный патрубок сквозной трубы */}
        <rect x="24" y="152" width="192" height="22" fill="url(#corSteelVert)" stroke="#1e293b" strokeWidth="1.2" />

        {/* Нижняя изогнутая дуга кориолисовых трубок (U-корпус) */}
        <path
          d="M 48 172 C 56 226, 90 248, 123 248 C 156 248, 190 226, 198 172 Z"
          fill="url(#corSteelVert)"
          stroke="#1e293b"
          strokeWidth="1.4"
        />
        {/* Блик объёма на корпусе */}
        <path
          d="M 60 176 C 68 216, 95 234, 123 234 C 151 234, 178 216, 186 176"
          fill="none"
          stroke="#e2e8f0"
          strokeOpacity="0.22"
          strokeWidth="2.5"
        />

        {/* Анимация потока внутри магистрали и U-петли */}
        <path
          d="M 28 163 L 58 163 C 66 210, 94 228, 123 228 C 152 228, 180 210, 188 163 L 212 163"
          fill="none"
          stroke="#0c4a6e"
          strokeWidth="4.5"
          strokeOpacity="0.55"
        />
        <path
          ref={flowPathRef}
          d="M 28 163 L 58 163 C 66 210, 94 228, 123 228 C 152 228, 180 210, 188 163 L 212 163"
          fill="none"
          stroke="url(#corFlowGrad)"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeDasharray="10 14"
          strokeOpacity={flowActive ? 0.95 : 0.18}
        />

        {/* Стрелка направления потока */}
        <polygon points="118,159 128,163 118,167" fill={flowActive ? '#38bdf8' : '#64748b'} />

        {/* Шильдик модели на корпусе */}
        <rect x="83" y="186" width="80" height="20" rx="3" fill="#0b1526" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.65" />
        <text
          x="123"
          y="199"
          textAnchor="middle"
          fill="#e0f2fe"
          fontFamily="ui-monospace, Consolas, monospace"
          fontSize="8.2"
          fontWeight="700"
          letterSpacing="0.6"
        >
          {modelTag.slice(0, 12)}
        </text>

        {/* Подпись плотности на нижней кромке */}
        <text
          x="123"
          y="218"
          textAnchor="middle"
          fill="#cbd5e1"
          fontFamily="ui-monospace, Consolas, monospace"
          fontSize="7.4"
        >
          ρ: {densText} {densityUnit}
        </text>

        {/* Левый фланец с отверстиями под болты */}
        <g>
          <rect x="10" y="137" width="15" height="52" rx="3" fill="url(#corFlange)" stroke="#1e293b" strokeWidth="1.2" />
          <ellipse cx="17.5" cy="144" rx="2.6" ry="2.2" fill="#090d14" stroke="#475569" strokeWidth="0.7" />
          <ellipse cx="17.5" cy="182" rx="2.6" ry="2.2" fill="#090d14" stroke="#475569" strokeWidth="0.7" />
          <rect x="25" y="147" width="7" height="32" rx="1" fill="url(#corSteelVert)" stroke="#1e293b" strokeWidth="1" />
        </g>

        {/* Правый фланец с отверстиями под болты */}
        <g>
          <rect x="215" y="137" width="15" height="52" rx="3" fill="url(#corFlange)" stroke="#1e293b" strokeWidth="1.2" />
          <ellipse cx="222.5" cy="144" rx="2.6" ry="2.2" fill="#090d14" stroke="#475569" strokeWidth="0.7" />
          <ellipse cx="222.5" cy="182" rx="2.6" ry="2.2" fill="#090d14" stroke="#475569" strokeWidth="0.7" />
          <rect x="208" y="147" width="7" height="32" rx="1" fill="url(#corSteelVert)" stroke="#1e293b" strokeWidth="1" />
        </g>
      </svg>
    </div>
  );
}
