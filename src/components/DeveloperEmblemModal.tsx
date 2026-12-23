import { useEffect, useState } from 'react';
import { Check, Copy, MessageCircle, Phone, Send, X } from 'lucide-react';

interface DeveloperEmblemSvgProps {
  className?: string;
  compact?: boolean;
}

export function DeveloperEmblemSvg({ className = 'w-full h-auto', compact = false }: DeveloperEmblemSvgProps) {
  const uid = compact ? 'devSm' : 'devLg';
  return (
    <svg
      viewBox="0 0 420 230"
      className={className}
      role="img"
      aria-label="Разработчик: ИП Моисеев"
    >
      <defs>
        <radialGradient id={`${uid}Bg`} cx="50%" cy="48%" r="65%">
          <stop offset="0%" stopColor="#162844" />
          <stop offset="58%" stopColor="#0b1526" />
          <stop offset="100%" stopColor="#060c17" />
        </radialGradient>
        <linearGradient id={`${uid}Gold`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fef3c7" />
          <stop offset="45%" stopColor="#f5c056" />
          <stop offset="100%" stopColor="#b47b22" />
        </linearGradient>
        <linearGradient id={`${uid}GoldStroke`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fbbf24" />
          <stop offset="50%" stopColor="#fde68a" />
          <stop offset="100%" stopColor="#d97706" />
        </linearGradient>
        <radialGradient id={`${uid}Glow`} cx="50%" cy="46%" r="36%">
          <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.28" />
          <stop offset="65%" stopColor="#38bdf8" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#060c17" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Карточка эмблемы */}
      <rect x="4" y="4" width="412" height="222" rx="14" fill={`url(#${uid}Bg)`} stroke={`url(#${uid}GoldStroke)`} strokeWidth="3.5" />
      <rect x="11" y="11" width="398" height="208" rx="9" fill="none" stroke="#f59e0b" strokeOpacity="0.28" strokeWidth="1" />
      <rect x="11" y="11" width="398" height="208" rx="9" fill={`url(#${uid}Glow)`} />

      {/* Декоративные дорожки печатной платы справа и слева */}
      <g stroke="#38bdf8" strokeOpacity="0.32" strokeWidth="1.4" fill="none" strokeLinecap="round">
        <path d="M 330 18 L 352 40 L 395 40" />
        <path d="M 315 36 L 340 61 L 395 61" />
        <path d="M 346 82 L 366 62 L 395 62" />
        <path d="M 326 112 L 358 112 L 376 94 L 398 94" />
        <path d="M 24 185 L 58 151 L 96 151" />
        <path d="M 24 202 L 66 160 L 106 160" />
        <path d="M 34 148 L 62 120 L 82 120" />
      </g>
      <g fill="#7dd3fc" fillOpacity="0.7">
        <circle cx="330" cy="18" r="2.4" />
        <circle cx="315" cy="36" r="2.2" />
        <circle cx="346" cy="82" r="2.2" />
        <circle cx="326" cy="112" r="2.2" />
        <circle cx="96" cy="151" r="2.4" />
        <circle cx="106" cy="160" r="2.2" />
        <circle cx="82" cy="120" r="2.2" />
      </g>
      <g fill="#fde68a" fillOpacity="0.65">
        <circle cx="56" cy="168" r="2.5" />
        <circle cx="72" cy="182" r="1.8" />
        <circle cx="364" cy="48" r="2" />
      </g>

      {/* Шестерёнка с микросхемой по центру */}
      <g transform="translate(210 108)">
        {/* Зубья шестерёнки (12 шт.) */}
        <g fill={`url(#${uid}Gold)`} fillOpacity="0.88">
          {Array.from({ length: 12 }).map((_, i) => (
            <rect
              key={i}
              x="-7"
              y="-66"
              width="14"
              height="16"
              rx="2.5"
              transform={`rotate(${i * 30})`}
            />
          ))}
        </g>
        <circle cx="0" cy="0" r="54" fill="#0c182c" stroke={`url(#${uid}Gold)`} strokeWidth="7" />
        <circle cx="0" cy="0" r="44" fill="#091324" stroke="#f59e0b" strokeOpacity="0.45" strokeWidth="1.5" />

        {/* Дорожки внутри шестерёнки */}
        <g stroke={`url(#${uid}Gold)`} strokeOpacity="0.55" strokeWidth="1.8" fill="none" strokeLinecap="round">
          <path d="M 0 -41 L 0 -24" />
          <path d="M -16 -36 L -16 -24 L -9 -18" />
          <path d="M 16 -36 L 16 -24 L 9 -18" />
          <path d="M 0 41 L 0 24" />
          <path d="M -15 36 L -15 24 L -8 18" />
          <path d="M 15 36 L 15 24 L 8 18" />
        </g>
        <g fill="#fde68a" fillOpacity="0.85">
          <circle cx="0" cy="-23" r="2.4" />
          <circle cx="-9" cy="-18" r="2" />
          <circle cx="9" cy="-18" r="2" />
          <circle cx="0" cy="23" r="2.4" />
          <circle cx="-8" cy="18" r="2" />
          <circle cx="8" cy="18" r="2" />
        </g>
      </g>

      {/* Затемнённая полоса за текстом для идеальной читаемости */}
      <rect x="64" y="76" width="292" height="62" rx="8" fill="#07101f" fillOpacity="0.82" />

      {/* Текст эмблемы */}
      <text
        x="210"
        y="97"
        textAnchor="middle"
        fill="#f8d889"
        fontFamily="IBM Plex Sans, Segoe UI, sans-serif"
        fontSize={compact ? '18' : '16'}
        fontWeight="600"
        letterSpacing="0.8"
      >
        Разработчик:
      </text>
      <text
        x="210"
        y="129"
        textAnchor="middle"
        fill={`url(#${uid}Gold)`}
        fontFamily="IBM Plex Sans, Segoe UI, sans-serif"
        fontSize={compact ? '36' : '34'}
        fontWeight="800"
        letterSpacing="0.6"
      >
        ИП Моисеев
      </text>

      {/* Нижняя подпись */}
      <line x1="106" y1="192" x2="146" y2="192" stroke="#f59e0b" strokeOpacity="0.55" strokeWidth="1.2" />
      <text
        x="210"
        y="196"
        textAnchor="middle"
        fill="#cbd5e1"
        fontFamily="JetBrains Mono, Consolas, monospace"
        fontSize="11.5"
        fontWeight="600"
        letterSpacing="1.6"
      >
        АСУ ТП · MODBUS LAB
      </text>
      <line x1="274" y1="192" x2="314" y2="192" stroke="#f59e0b" strokeOpacity="0.55" strokeWidth="1.2" />
    </svg>
  );
}

interface DeveloperEmblemButtonProps {
  onClick: () => void;
}

export function DeveloperEmblemButton({ onClick }: DeveloperEmblemButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Разработчик: ИП Моисеев — Связь с техподдержкой"
      className="group inline-flex items-center gap-2 rounded-md border border-amber-500/75 bg-[#09111e] px-2 py-1 text-left shadow-[0_0_12px_rgba(245,158,11,0.16)] transition-all hover:border-amber-400 hover:shadow-[0_0_16px_rgba(245,158,11,0.3)] whitespace-nowrap shrink-0"
    >
      <div className="w-11 shrink-0 overflow-hidden rounded-[4px]">
        <DeveloperEmblemSvg compact className="block w-full h-auto" />
      </div>
      <div className="hidden xl:flex flex-col leading-tight pr-0.5">
        <span className="text-[11px] font-bold text-amber-300 group-hover:text-amber-200">ИП Моисеев</span>
        <span className="text-[9.5px] font-medium text-amber-400/80">Техподдержка</span>
      </div>
    </button>
  );
}

interface DeveloperSupportModalProps {
  open: boolean;
  onClose: () => void;
}

const PHONE_DISPLAY_RAW = '87760014411';
const PHONE_DISPLAY_FMT = '+7 (776) 001-44-11';
const PHONE_TEL = '+77760014411';
const WHATSAPP_URL = 'https://wa.me/77760014411';
const TELEGRAM_URL = 'https://t.me/+77760014411';

export function DeveloperSupportModal({ open, onClose }: DeveloperSupportModalProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopyPhone = async () => {
    try {
      await navigator.clipboard.writeText(PHONE_DISPLAY_FMT);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = PHONE_DISPLAY_FMT;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm overflow-y-auto"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dev-modal-title"
    >
      <div
        className="w-full max-w-[660px] space-y-3.5 my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Верхняя карточка: Эмблема и описание проекта */}
        <div className="overflow-hidden rounded-xl border border-amber-500/80 bg-[#08101d] shadow-[0_0_32px_rgba(245,158,11,0.14)]">
          <div className="flex items-center justify-between border-b border-amber-500/30 px-5 py-3">
            <div className="flex items-center gap-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_#f59e0b]" />
              <span
                id="dev-modal-title"
                className="font-mono text-xs font-bold tracking-wider text-slate-100 uppercase"
              >
                РАЗРАБОТЧИК · MODBUS VFD &amp; SENSOR LAB
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть окно"
              className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-col items-center px-6 py-6 text-center">
            <div className="w-full max-w-[380px] rounded-2xl border border-amber-500/75 bg-[#060c17] p-2 shadow-[0_0_26px_rgba(245,158,11,0.18)]">
              <DeveloperEmblemSvg className="block w-full h-auto" />
            </div>

            <h2 className="mt-5 text-lg font-extrabold tracking-wide text-amber-400 sm:text-xl">
              ИП МОИСЕЕВ • MODBUS VFD &amp; SENSOR LAB
            </h2>

            <p className="mt-2 max-w-[520px] text-xs leading-relaxed text-slate-300 sm:text-sm">
              Профессиональный программный стенд для пусконаладки и диагностики частотных
              преобразователей (ЧРП), эталонных датчиков давления и кориолисовых расходомеров
              по промышленной шине RS-485.
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2 font-mono text-[11px] text-sky-300">
              <span className="rounded-md border border-sky-500/40 bg-sky-950/35 px-3 py-1">
                Modbus RTU · RS-485 (FC 03/04/06/10)
              </span>
              <span className="rounded-md border border-sky-500/40 bg-sky-950/35 px-3 py-1">
                ЧРП: ONI, Delta, Веспер
              </span>
              <span className="rounded-md border border-sky-500/40 bg-sky-950/35 px-3 py-1">
                Датчики: LFT2800, Кориолис (Sure / KROHNE / ЭМИС)
              </span>
            </div>
          </div>
        </div>

        {/* Нижняя карточка: Техподдержка и каналы связи */}
        <div className="rounded-xl border border-amber-500/80 bg-[#08101d] p-5 shadow-[0_0_28px_rgba(245,158,11,0.12)]">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-amber-500/75 bg-amber-500/10 text-amber-400">
                <Phone className="h-5 w-5" />
              </div>
              <div>
                <div className="font-mono text-[10.5px] font-bold tracking-wider text-slate-300 uppercase">
                  ТЕХПОДДЕРЖКА РАЗРАБОТЧИКА:
                </div>
                <div className="mt-0.5 flex items-center gap-2">
                  <span className="font-mono text-2xl font-extrabold tracking-wide text-amber-400 tabular-nums">
                    {PHONE_DISPLAY_RAW}
                  </span>
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-emerald-500/60 bg-emerald-500/15 text-emerald-400">
                    <Phone className="h-3 w-3" />
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-amber-500 px-6 py-2.5 text-xs font-extrabold tracking-wider text-slate-950 uppercase transition-colors hover:bg-amber-400"
            >
              ЗАКРЫТЬ
            </button>
          </div>

          <div className="my-4 border-t border-amber-500/25" />

          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
            <span className="font-bold tracking-wider text-amber-400 uppercase">
              КАНАЛЫ СВЯЗИ С ТЕХПОДДЕРЖКОЙ:
            </span>
            <span className="text-slate-300 tabular-nums">{PHONE_DISPLAY_FMT}</span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {/* Телефон */}
            <a
              href={`tel:${PHONE_TEL}`}
              className="flex items-center justify-between gap-3 rounded-lg border border-[#1f314a] bg-[#0b1526] px-3.5 py-2.5 transition-colors hover:border-emerald-500/60 hover:bg-[#0f1d33]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/45 bg-emerald-500/10 text-emerald-400">
                  <Phone className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-100 truncate">Телефон / Звонок</div>
                  <div className="text-[11px] text-slate-400 truncate">Открыть приложение набора</div>
                </div>
              </div>
              <span className="shrink-0 rounded border border-emerald-500/50 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                Вызов
              </span>
            </a>

            {/* WhatsApp */}
            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-3 rounded-lg border border-[#1f314a] bg-[#0b1526] px-3.5 py-2.5 transition-colors hover:border-emerald-500/60 hover:bg-[#0f1d33]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/45 bg-emerald-500/10 text-emerald-400">
                  <MessageCircle className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-100 truncate">WhatsApp</div>
                  <div className="text-[11px] text-slate-400 truncate">Открыть чат или звонок</div>
                </div>
              </div>
              <span className="shrink-0 rounded border border-emerald-500/50 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                Мессенджер
              </span>
            </a>

            {/* Telegram */}
            <a
              href={TELEGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-3 rounded-lg border border-[#1f314a] bg-[#0b1526] px-3.5 py-2.5 transition-colors hover:border-sky-500/60 hover:bg-[#0f1d33]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-500/45 bg-sky-500/10 text-sky-400">
                  <Send className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-100 truncate">Telegram</div>
                  <div className="text-[11px] text-slate-400 truncate">Написать разработчику</div>
                </div>
              </div>
              <span className="shrink-0 rounded border border-sky-500/50 bg-sky-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-sky-300">
                Telegram
              </span>
            </a>

            {/* Скопировать номер */}
            <button
              type="button"
              onClick={handleCopyPhone}
              className="flex items-center justify-between gap-3 rounded-lg border border-[#1f314a] bg-[#0b1526] px-3.5 py-2.5 text-left transition-colors hover:border-amber-500/60 hover:bg-[#0f1d33]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-500/45 bg-amber-500/10 text-amber-400">
                  {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-100 truncate">
                    {copied ? 'Номер скопирован' : 'Скопировать номер'}
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 truncate tabular-nums">
                    {PHONE_DISPLAY_FMT}
                  </div>
                </div>
              </div>
              <span className="shrink-0 rounded border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-300">
                {copied ? 'Готово' : 'Буфер'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
