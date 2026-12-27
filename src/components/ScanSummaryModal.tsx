import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';

export interface BusScanHit {
  slaveId: number;
  funcCode: 'FC 03' | 'FC 04';
  latencyMs: number;
  baudRate: number;
  sampleValue?: string;
  recognizedKind?: 'vfd' | 'sensor' | 'io' | '';
  recognizedProfileId?: string;
  recognizedName?: string;
  confidence?: number;
  idSource?: string;
  deviceVendor?: string;
  deviceProduct?: string;
}

export function countBusScanHits(hits: BusScanHit[]): {
  vfd: number;
  sensor: number;
  unknown: number;
  total: number;
} {
  let vfd = 0;
  let sensor = 0;
  let unknown = 0;
  for (const h of hits) {
    if (h.recognizedKind === 'vfd') vfd++;
    else if (h.recognizedKind === 'sensor') sensor++;
    else unknown++;
  }
  return { vfd, sensor, unknown, total: hits.length };
}

export function formatBusHitOption(h: BusScanHit): string {
  const kindTxt = h.recognizedKind === 'vfd' ? 'ЧРП' : h.recognizedKind === 'sensor' ? 'Датчик' : 'Неизв.';
  const nameTxt = h.recognizedName || [h.deviceVendor, h.deviceProduct].filter(Boolean).join(' ') || h.funcCode;
  return `ID ${h.slaveId} · ${kindTxt} · ${nameTxt} · ${h.baudRate}`;
}

interface ScanSummaryModalProps {
  open: boolean;
  hits: BusScanHit[];
  vfdProfileOptions?: Array<{ id: string; label: string }>;
  defaultVfdProfileId?: string;
  onClose: () => void;
  onSelectHit: (hit: BusScanHit, overrideProfileId?: string) => void;
  onAddToDb: (hit: BusScanHit) => void;
}

export function ScanSummaryModal({
  open,
  hits,
  vfdProfileOptions,
  defaultVfdProfileId = 'oni_a650',
  onClose,
  onSelectHit,
  onAddToDb,
}: ScanSummaryModalProps) {
  const [filter, setFilter] = useState<'all' | 'vfd' | 'sensor' | 'unknown'>('all');
  const [profileOverrides, setProfileOverrides] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setFilter('all');
      setProfileOverrides({});
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const counts = countBusScanHits(hits);
  const filtered = hits.filter((h) => {
    if (filter === 'all') return true;
    if (filter === 'unknown') return h.recognizedKind !== 'vfd' && h.recognizedKind !== 'sensor';
    return h.recognizedKind === filter;
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#263c5a] bg-[#0b1424] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1e2f47] bg-[#0f1b2f] px-4 py-3">
          <div>
            <h3 className="text-sm font-bold text-slate-100">Итоги сканирования шины RS-485</h3>
            <p className="text-[11px] text-slate-400">
              {counts.total > 0
                ? `Всего найдено на шине: ${counts.total} (ЧРП: ${counts.vfd}, датчиков: ${counts.sensor}, неизвестных: ${counts.unknown})`
                : 'Сканирование завершено — ответивших устройств не найдено'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[#2a3c57] bg-[#162235] p-1 text-slate-300 hover:bg-[#1f314d]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto p-4">
          {/* 3 счётчика по типам устройств */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-lg border border-sky-500/45 bg-sky-950/25 px-3 py-2.5">
              <div className="font-mono text-2xl font-extrabold leading-none text-sky-400">{counts.vfd}</div>
              <div className="mt-1 text-[11px] font-semibold text-slate-300">ЧРП на шине</div>
            </div>
            <div className="rounded-lg border border-emerald-500/45 bg-emerald-950/25 px-3 py-2.5">
              <div className="font-mono text-2xl font-extrabold leading-none text-emerald-400">{counts.sensor}</div>
              <div className="mt-1 text-[11px] font-semibold text-slate-300">Датчиков на шине</div>
            </div>
            <div className="rounded-lg border border-amber-500/45 bg-amber-950/20 px-3 py-2.5">
              <div className="font-mono text-2xl font-extrabold leading-none text-amber-400">{counts.unknown}</div>
              <div className="mt-1 text-[11px] font-semibold text-slate-300">Неизвестных</div>
            </div>
          </div>

          {/* Фильтр по типу */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: `Все (${counts.total})` },
                { id: 'vfd', label: `ЧРП (${counts.vfd})` },
                { id: 'sensor', label: `Датчики (${counts.sensor})` },
                { id: 'unknown', label: `Неизвестные (${counts.unknown})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`rounded border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  filter === f.id
                    ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                    : 'border-[#253751] bg-[#101a2c] text-slate-300 hover:bg-[#17253d]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Список найденных приборов */}
          <div className="max-h-80 space-y-1.5 overflow-y-auto pr-0.5">
            {filtered.length === 0 ? (
              <div className="rounded-lg border border-[#1d2c42] bg-[#08101c] px-4 py-6 text-center text-xs text-slate-400">
                {counts.total === 0
                  ? 'На указанном диапазоне адресов устройства не ответили. Проверьте A/B RS-485, питание или включите «Автоперебор скоростей».'
                  : 'В выбранной категории устройств нет.'}
              </div>
            ) : (
              filtered.map((h, idx) => {
                const rowKey = `${h.baudRate}-${h.slaveId}-${h.recognizedKind || 'u'}-${idx}`;
                const kind = h.recognizedKind === 'vfd' ? 'vfd' : h.recognizedKind === 'sensor' ? 'sensor' : 'unknown';
                const kindLabel = kind === 'vfd' ? 'ЧРП' : kind === 'sensor' ? 'Датчик' : 'Неизвестный';
                const kindCls =
                  kind === 'vfd'
                    ? 'border-sky-500/50 bg-sky-500/20 text-sky-300'
                    : kind === 'sensor'
                    ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                    : 'border-amber-500/50 bg-amber-500/20 text-amber-300';
                const recLabel = h.recognizedName || [h.deviceVendor, h.deviceProduct].filter(Boolean).join(' ').trim();
                const passport = [h.deviceVendor, h.deviceProduct].filter(Boolean).join(' ').trim();
                const allowVfdChoice = Boolean(vfdProfileOptions && vfdProfileOptions.length > 0 && kind !== 'sensor');
                const selectedProf =
                  profileOverrides[rowKey] ??
                  (h.recognizedProfileId && vfdProfileOptions?.some((o) => o.id === h.recognizedProfileId)
                    ? h.recognizedProfileId
                    : defaultVfdProfileId);

                return (
                  <div
                    key={rowKey}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[#1e2f48] bg-[#0a1220] px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11.5px] text-slate-200">
                        <strong className="text-emerald-400">ID {h.slaveId}</strong>
                        <span className={`rounded border px-1.5 py-0 font-sans text-[10px] font-bold ${kindCls}`}>
                          {kindLabel}
                        </span>
                        <span className="text-slate-400">
                          {h.funcCode} · {h.baudRate} бод · {h.latencyMs} мс
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className={recLabel ? 'font-semibold text-cyan-300' : 'text-slate-400'}>
                          {recLabel || `Неизвестная модель (RAW: ${h.sampleValue || '—'})`}
                        </span>
                        {h.idSource && (
                          <span className="rounded border border-cyan-500/40 bg-cyan-950/50 px-1.5 py-0 font-mono text-[10px] text-cyan-200">
                            {h.idSource} {h.confidence ? `${h.confidence}%` : ''}
                          </span>
                        )}
                      </div>
                      {passport && passport !== recLabel && (
                        <div className="mt-0.5 font-mono text-[10px] text-slate-400">Паспорт: {passport}</div>
                      )}
                      {allowVfdChoice && vfdProfileOptions && (
                        <div className="mt-1.5 flex items-center gap-2">
                          <span className="text-[10px] text-slate-400 whitespace-nowrap">Профиль ЧРП:</span>
                          <select
                            value={selectedProf}
                            onChange={(e) =>
                              setProfileOverrides((prev) => ({ ...prev, [rowKey]: e.target.value }))
                            }
                            className="max-w-[260px] flex-1 rounded border border-[#2b3d58] bg-[#070b12] px-2 py-0.5 text-[11px] text-slate-100"
                          >
                            {vfdProfileOptions.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectHit(h, allowVfdChoice ? selectedProf : undefined);
                          onClose();
                        }}
                        className="rounded border border-cyan-500/70 bg-cyan-950/60 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-900/70"
                      >
                        Выбрать
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onAddToDb(h);
                        }}
                        className="inline-flex items-center gap-0.5 rounded border border-[#2a3c57] bg-[#162235] px-2 py-1 text-[11px] font-semibold text-slate-200 hover:bg-[#1f314d]"
                        title="Сохранить этот прибор в личную базу"
                      >
                        <Plus className="h-3 w-3" />
                        В базу
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[#1e2f47] bg-[#0f1b2f] px-4 py-2.5">
          <span className="text-[11px] text-slate-400">
            Нажмите «Выбрать» для опроса регистров нужного ID или «+ В базу» для сохранения прибора.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[#2a3c57] bg-[#162235] px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-[#1f314d]"
          >
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}
