import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Radar, Search, Square } from 'lucide-react';
import {
  AppConfig,
  FaultMode,
  SnifferEntry,
  VirtualVfdState,
  bytesToHex,
  parseUint16,
  simulateModbusExchange,
} from '../lib/modbusSim';
import { BusScanHit } from './ScanSummaryModal';

interface ScanRegItem {
  address: number;
  addrHex: string;
  funcCode: 3 | 4;
  value: number;
  valueHex: string;
  prevValue?: number;
  changed: boolean;
}

interface ScanSlaveItem {
  slaveId: number;
  latencyMs: number;
  status: string;
  sampleValue: string;
}

interface ScannerWorkspaceProps {
  cfg: AppConfig;
  connected: boolean;
  faultMode: FaultMode;
  vfdRef: React.MutableRefObject<VirtualVfdState>;
  busScanHits: BusScanHit[];
  onPushLogs: (items: Array<Omit<SnifferEntry, 'id' | 'timestamp'>>) => void;
  onApplyFreqRegister: (addrHex: string, fc: '03' | '04') => void;
  onApplySlaveId: (slaveId: number) => void;
  onApplySensorSlaveId: (slaveId: number) => void;
  onGoToSensorParams: () => void;
  onGoToHmi: () => void;
}

const PRESETS = [
  { label: 'Монитор ONI (0x3000–0x301F)', start: '0x3000', end: '0x301F' },
  { label: 'Статус ONI (0x2100–0x210F)', start: '0x2100', end: '0x210F' },
  { label: 'Управление (0x2000–0x200F)', start: '0x2000', end: '0x200F' },
  { label: 'Базовые P0 / LFT2800 (0x0000–0x001F)', start: '0x0000', end: '0x001F' },
];

export function ScannerWorkspace({
  cfg,
  connected,
  faultMode,
  vfdRef,
  busScanHits,
  onPushLogs,
  onApplyFreqRegister,
  onApplySlaveId,
  onApplySensorSlaveId,
  onGoToSensorParams,
  onGoToHmi,
}: ScannerWorkspaceProps) {
  const [mode, setMode] = useState<'registers' | 'slaves'>('registers');

  // Параметры сканирования регистров
  const [scanFunc, setScanFunc] = useState<3 | 4>(3);
  const [startAddr, setStartAddr] = useState('0x3000');
  const [endAddr, setEndAddr] = useState('0x301F');
  const [onlyNonZero, setOnlyNonZero] = useState(false);

  // Параметры поиска Slave ID
  const [slaveStart, setSlaveStart] = useState(1);
  const [slaveEnd, setSlaveEnd] = useState(16);
  const [slaveTestAddr, setSlaveTestAddr] = useState('0x3000');

  // Состояние процесса сканирования
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [total, setTotal] = useState(0);
  const [statusLine, setStatusLine] = useState<{ text: string; tone: 'idle' | 'run' | 'ok' | 'err' }>({
    text: 'Готов к сканированию. Выберите пресет или диапазон адресов и нажмите «Сканировать».',
    tone: 'idle',
  });

  const [regResults, setRegResults] = useState<ScanRegItem[]>([]);
  const [slaveResults, setSlaveResults] = useState<ScanSlaveItem[]>([]);

  const lastSnapRef = useRef<Map<number, number>>(new Map());
  const abortRef = useRef(false);

  useEffect(() => {
    return () => {
      abortRef.current = true;
    };
  }, []);

  const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

  const handleStop = () => {
    abortRef.current = true;
    setRunning(false);
    setStatusLine({ text: 'Сканирование остановлено пользователем.', tone: 'idle' });
    onPushLogs([{ kind: 'INFO', text: 'Сканирование остановлено пользователем.' }]);
  };

  const handleStartRegScan = async () => {
    if (!connected) {
      setStatusLine({ text: 'COM-порт отключен. Подключите порт на экране «Управление ЧРП».', tone: 'err' });
      return;
    }
    const sParsed = parseUint16(startAddr);
    if (!sParsed.ok) {
      setStatusLine({ text: `Начальный адрес: ${sParsed.error}`, tone: 'err' });
      return;
    }
    const eParsed = parseUint16(endAddr);
    if (!eParsed.ok) {
      setStatusLine({ text: `Конечный адрес: ${eParsed.error}`, tone: 'err' });
      return;
    }
    if (eParsed.value < sParsed.value) {
      setStatusLine({ text: 'Конечный адрес меньше начального.', tone: 'err' });
      return;
    }
    const count = eParsed.value - sParsed.value + 1;
    if (count > 2048) {
      setStatusLine({ text: 'За один проход рекомендуется сканировать не более 2048 регистров.', tone: 'err' });
      return;
    }

    abortRef.current = false;
    setRunning(true);
    setRegResults([]);
    setProgress(0);
    setTotal(count);
    setStatusLine({
      text: `Сканирование FC 0${scanFunc}: 0x${sParsed.value.toString(16).toUpperCase().padStart(4, '0')}..0x${eParsed.value
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')}...`,
      tone: 'run',
    });

    onPushLogs([
      {
        kind: 'INFO',
        text: `Сканирование регистров FC 0${scanFunc}: 0x${sParsed.value
          .toString(16)
          .toUpperCase()
          .padStart(4, '0')}..0x${eParsed.value.toString(16).toUpperCase().padStart(4, '0')} (${count} адр.)`,
      },
    ]);

    const batchSize = 8;
    const newSnap = new Map<number, number>();
    const foundList: ScanRegItem[] = [];
    let consecutiveTimeouts = 0;

    const record = (addr: number, val: number) => {
      newSnap.set(addr, val);
      const prev = lastSnapRef.current.get(addr);
      const item: ScanRegItem = {
        address: addr,
        addrHex: `0x${addr.toString(16).toUpperCase().padStart(4, '0')}`,
        funcCode: scanFunc,
        value: val,
        valueHex: `0x${val.toString(16).toUpperCase().padStart(4, '0')}`,
        prevValue: prev,
        changed: prev !== undefined && prev !== val,
      };
      foundList.push(item);
      setRegResults([...foundList]);
    };

    let cur = sParsed.value;
    const end = eParsed.value;
    let stoppedByTimeout = false;

    while (cur <= end) {
      if (abortRef.current) break;
      const qty = Math.min(batchSize, end - cur + 1);
      const blockLabel = `0x${cur.toString(16).toUpperCase().padStart(4, '0')}..0x${(cur + qty - 1)
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')}`;
      setStatusLine({ text: `Опрос блока ${blockLabel}...`, tone: 'run' });

      await sleep(30);
      if (abortRef.current) break;

      const res = simulateModbusExchange({
        slaveId: cfg.slaveId,
        expectedSlaveId: cfg.slaveId,
        strictMap: true,
        funcCode: scanFunc,
        address: cur,
        quantity: qty,
        faultMode,
        timeoutMs: cfg.timeoutMs,
        vfd: vfdRef.current,
        regMap: cfg.registers,
      });

      if (res.ok && res.values) {
        consecutiveTimeouts = 0;
        res.values.forEach((v, idx) => record(cur + idx, v));
        cur += qty;
        setProgress(cur - sParsed.value);
        continue;
      }

      // Умный откат: если в блоке из 8 адресов попалась «дырка» (Exception 0x02), проверяем по одному
      if (qty > 1 && res.exceptionCode !== undefined) {
        for (let off = 0; off < qty; off++) {
          if (abortRef.current) break;
          const addr = cur + off;
          setStatusLine({
            text: `Уточнение адреса 0x${addr.toString(16).toUpperCase().padStart(4, '0')}...`,
            tone: 'run',
          });
          await sleep(18);
          if (abortRef.current) break;

          const sRes = simulateModbusExchange({
            slaveId: cfg.slaveId,
            expectedSlaveId: cfg.slaveId,
            strictMap: true,
            funcCode: scanFunc,
            address: addr,
            quantity: 1,
            faultMode,
            timeoutMs: cfg.timeoutMs,
            vfd: vfdRef.current,
            regMap: cfg.registers,
          });
          if (sRes.ok && sRes.values) {
            consecutiveTimeouts = 0;
            record(addr, sRes.values[0]);
          } else if (!sRes.rxFrame) {
            consecutiveTimeouts++;
            if (consecutiveTimeouts >= 3) {
              stoppedByTimeout = true;
              break;
            }
          }
          setProgress(cur + off + 1 - sParsed.value);
        }
        if (stoppedByTimeout) break;
        cur += qty;
        continue;
      }

      if (!res.rxFrame) {
        consecutiveTimeouts++;
        onPushLogs([
          { kind: 'TX', text: bytesToHex(res.txFrame) },
          { kind: 'ERR', text: res.error ?? 'Таймаут ответа' },
        ]);
        if (consecutiveTimeouts >= 3) {
          stoppedByTimeout = true;
          break;
        }
      }
      cur += qty;
      setProgress(cur - sParsed.value);
    }

    for (const [k, v] of newSnap.entries()) {
      lastSnapRef.current.set(k, v);
    }

    setRunning(false);
    if (stoppedByTimeout) {
      setStatusLine({
        text: 'Нет ответа от ЧРП (3 таймаута подряд) — сканирование остановлено. Проверьте линию RS-485.',
        tone: 'err',
      });
    } else if (!abortRef.current) {
      const changedCount = foundList.filter((r) => r.changed).length;
      setStatusLine({
        text:
          changedCount > 0
            ? `Готово: найдено ${foundList.length} рег. (изменилось: ${changedCount}).`
            : `Готово: найдено ${foundList.length} отвечающих регистров из ${count} проверенных.`,
        tone: 'ok',
      });
      onPushLogs([{ kind: 'INFO', text: `Сканирование завершено: найдено ${foundList.length} регистров.` }]);
    }
  };

  const handleStartSlaveScan = async () => {
    if (!connected) {
      setStatusLine({ text: 'COM-порт отключен. Подключите порт на экране «Управление ЧРП».', tone: 'err' });
      return;
    }
    const sId = Math.max(1, Math.min(247, slaveStart));
    const eId = Math.max(1, Math.min(247, slaveEnd));
    if (eId < sId) {
      setStatusLine({ text: 'Конечный Slave ID меньше начального.', tone: 'err' });
      return;
    }
    const addrParsed = parseUint16(slaveTestAddr);
    const probeAddr = addrParsed.ok ? addrParsed.value : 0x3000;

    abortRef.current = false;
    setRunning(true);
    setSlaveResults([]);
    setProgress(0);
    setTotal(eId - sId + 1);
    onPushLogs([{ kind: 'INFO', text: `Поиск устройств Modbus RTU: Slave ID ${sId}..${eId}` }]);

    const discovered: ScanSlaveItem[] = [];
    for (let id = sId; id <= eId; id++) {
      if (abortRef.current) break;
      setStatusLine({ text: `Опрос Slave ID ${id}...`, tone: 'run' });
      await sleep(35);
      if (abortRef.current) break;

      const res = simulateModbusExchange({
        slaveId: id,
        expectedSlaveId: cfg.slaveId,
        strictMap: true,
        funcCode: 3,
        address: probeAddr,
        quantity: 1,
        faultMode,
        timeoutMs: Math.min(cfg.timeoutMs, 180),
        vfd: vfdRef.current,
        regMap: cfg.registers,
      });

      if (res.ok && res.values) {
        const val = res.values[0];
        discovered.push({
          slaveId: id,
          latencyMs: res.latencyMs,
          status: 'Ответил (OK)',
          sampleValue: `${val} (0x${val.toString(16).toUpperCase().padStart(4, '0')})`,
        });
        setSlaveResults([...discovered]);
      } else if (res.exceptionCode !== undefined) {
        discovered.push({
          slaveId: id,
          latencyMs: res.latencyMs,
          status: `Устройство отвечает (Exception 0x0${res.exceptionCode})`,
          sampleValue: '—',
        });
        setSlaveResults([...discovered]);
      }

      setProgress(id - sId + 1);
    }

    setRunning(false);
    if (!abortRef.current) {
      setStatusLine({
        text:
          discovered.length > 0
            ? `Поиск завершён: найдено устройств — ${discovered.length}.`
            : `В диапазоне ID ${sId}..${eId} устройства не ответили.`,
        tone: discovered.length > 0 ? 'ok' : 'err',
      });
    }
  };

  const visibleRegs = onlyNonZero ? regResults.filter((r) => r.value !== 0) : regResults;
  const pct = total > 0 ? Math.min(100, Math.round((progress / total) * 100)) : 0;

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-4 sm:px-6">
      <div className="flex flex-col gap-4">
        {/* Компактная панель управления сканером */}
        <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-[#1d2a3d] pb-3">
            <div className="flex items-center gap-1 rounded-md border border-[#1e2c40] bg-[#080d15] p-1">
              <button
                type="button"
                onClick={() => !running && setMode('registers')}
                className={`rounded px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'registers'
                    ? 'bg-[#1a2940] text-slate-50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Поиск регистров
              </button>
              <button
                type="button"
                onClick={() => !running && setMode('slaves')}
                className={`rounded px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'slaves'
                    ? 'bg-[#1a2940] text-slate-50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Поиск Slave ID
              </button>
            </div>

            <div className="flex items-center gap-3 text-xs font-mono">
              <span className={connected ? 'text-emerald-400' : 'text-red-400'}>
                {connected ? `● ${cfg.port} · ${cfg.baudRate} · ID ${cfg.slaveId}` : '○ Порт не подключен'}
              </span>
              {!connected && (
                <button
                  type="button"
                  onClick={onGoToHmi}
                  className="rounded border border-[#2b3e59] bg-[#162233] px-2.5 py-1 font-sans text-xs text-slate-200 hover:bg-[#1f3047]"
                >
                  К подключению
                </button>
              )}
            </div>
          </div>

          {mode === 'registers' ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[190px_130px_130px_1fr_auto] sm:items-end">
                <div>
                  <label htmlFor="scanFunc" className="mb-1 block text-xs text-slate-400">
                    Функция
                  </label>
                  <select
                    id="scanFunc"
                    value={scanFunc}
                    disabled={running}
                    onChange={(e) => setScanFunc(Number(e.target.value) as 3 | 4)}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  >
                    <option value={3}>FC 03 — Holding</option>
                    <option value={4}>FC 04 — Input</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="scanStart" className="mb-1 block text-xs text-slate-400">
                    От адреса
                  </label>
                  <input
                    id="scanStart"
                    type="text"
                    disabled={running}
                    value={startAddr}
                    onChange={(e) => setStartAddr(e.target.value)}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                <div>
                  <label htmlFor="scanEnd" className="mb-1 block text-xs text-slate-400">
                    До адреса
                  </label>
                  <input
                    id="scanEnd"
                    type="text"
                    disabled={running}
                    value={endAddr}
                    onChange={(e) => setEndAddr(e.target.value)}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                <label className="inline-flex h-9 cursor-pointer items-center gap-2 text-xs text-slate-200 select-none">
                  <input
                    type="checkbox"
                    checked={onlyNonZero}
                    onChange={(e) => setOnlyNonZero(e.target.checked)}
                    className="h-4 w-4 rounded accent-cyan-400"
                  />
                  <span>Только ненулевые значения</span>
                </label>

                {running ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-red-800 bg-red-950/70 px-5 py-2 text-xs font-bold text-red-200 transition-colors hover:bg-red-900/70 whitespace-nowrap shrink-0"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Стоп
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartRegScan}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-cyan-500/80 bg-cyan-600 px-5 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-500 whitespace-nowrap shrink-0"
                  >
                    <Radar className="h-4 w-4" />
                    Сканировать
                  </button>
                )}
              </div>

              {/* Пресеты ЧРП — 1 клик без перегрузки экрана */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-500">Пресеты ONI A650:</span>
                  {PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      disabled={running}
                      onClick={() => {
                        setStartAddr(p.start);
                        setEndAddr(p.end);
                      }}
                      className="rounded border border-[#22324a] bg-[#0e1624] px-2.5 py-1 font-mono text-[11px] text-sky-300 transition-colors hover:border-[#354f73] hover:bg-[#152236] disabled:opacity-50"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <span className="text-xs text-slate-500">
                  Повторный скан подсветит изменившиеся регистры (было → стало)
                </span>
              </div>
            </>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[120px_120px_150px_1fr_auto] sm:items-end">
              <div>
                <label htmlFor="slaveStart" className="mb-1 block text-xs text-slate-400">
                  Slave ID от
                </label>
                <input
                  id="slaveStart"
                  type="number"
                  min={1}
                  max={247}
                  disabled={running}
                  value={slaveStart}
                  onChange={(e) => setSlaveStart(Number(e.target.value) || 1)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                />
              </div>

              <div>
                <label htmlFor="slaveEnd" className="mb-1 block text-xs text-slate-400">
                  Slave ID до
                </label>
                <input
                  id="slaveEnd"
                  type="number"
                  min={1}
                  max={247}
                  disabled={running}
                  value={slaveEnd}
                  onChange={(e) => setSlaveEnd(Number(e.target.value) || 16)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                />
              </div>

              <div>
                <label htmlFor="slaveTestAddr" className="mb-1 block text-xs text-slate-400">
                  Пробный регистр
                </label>
                <input
                  id="slaveTestAddr"
                  type="text"
                  disabled={running}
                  value={slaveTestAddr}
                  onChange={(e) => setSlaveTestAddr(e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                />
              </div>

              <p className="pb-2 text-xs text-slate-400">
                Живое устройство (ЧРП или датчик) определяется даже при ответе с Exception. После поиска выберите, куда отправить ID — в ЧРП или в датчик.
              </p>

              {running ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center justify-center gap-2 rounded-md border border-red-800 bg-red-950/70 px-5 py-2 text-xs font-bold text-red-200 transition-colors hover:bg-red-900/70 whitespace-nowrap shrink-0"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Стоп
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStartSlaveScan}
                  className="inline-flex items-center justify-center gap-2 rounded-md border border-cyan-500/80 bg-cyan-600 px-5 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-500 whitespace-nowrap shrink-0"
                >
                  <Search className="h-4 w-4" />
                  Найти устройства
                </button>
              )}
            </div>
          )}

          {/* Прогресс и статус */}
          <div className="mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-[#070b12] border border-[#1d2a3d]">
            <div
              className="h-full bg-cyan-400 transition-[width] duration-150"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
            <span
              className={
                statusLine.tone === 'ok'
                  ? 'text-emerald-400'
                  : statusLine.tone === 'err'
                  ? 'text-red-400'
                  : statusLine.tone === 'run'
                  ? 'text-sky-400'
                  : 'text-slate-400'
              }
            >
              {statusLine.text}
            </span>
            {total > 0 && (
              <span className="tabular-nums text-slate-500">
                {progress} / {total} ({pct}%)
              </span>
            )}
          </div>
        </section>

        {/* Таблица найденных регистров или устройств */}
        <section className="overflow-hidden rounded-lg border border-[#1e2c40] bg-[#101722]">
          <div className="flex items-center justify-between border-b border-[#1d2a3d] px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-100">
              {mode === 'registers' ? 'Найденные регистры ЧРП' : 'Найденные устройства на шине RS-485'}
            </h2>
            <span className="font-mono text-xs tabular-nums text-slate-400">
              {mode === 'registers'
                ? `Показано ${visibleRegs.length} из ${regResults.length}`
                : `Найдено: ${slaveResults.length}`}
            </span>
          </div>

          <div className="max-h-[480px] overflow-auto bg-[#070b12]">
            {mode === 'registers' ? (
              visibleRegs.length === 0 ? (
                <div className="px-6 py-12 text-center text-sm text-slate-400">
                  {regResults.length > 0
                    ? 'Все найденные регистры равны 0. Снимите галочку «Только ненулевые значения», чтобы увидеть их.'
                    : 'Нажмите «Сканировать», чтобы автоматически найти отвечающие регистры. Сканер читает блоками по 8 адресов и сам обходит пустые пропуски в карте ЧРП.'}
                </div>
              ) : (
                <table className="w-full border-collapse font-mono text-xs">
                  <thead>
                    <tr className="sticky top-0 border-b border-[#1e2c40] bg-[#0e1623] text-left font-sans text-[11px] font-semibold text-slate-400">
                      <th className="px-4 py-2.5">Адрес (HEX / DEC)</th>
                      <th className="px-4 py-2.5">Значение (DEC)</th>
                      <th className="px-4 py-2.5">HEX</th>
                      <th className="px-4 py-2.5">÷100 (Гц / В / А)</th>
                      <th className="px-4 py-2.5">Изменение</th>
                      <th className="px-4 py-2.5 text-right">Подставить в HMI</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRegs.map((row) => (
                      <tr
                        key={row.address}
                        className={`border-b border-[#131d2d] transition-colors hover:bg-[#0f1827] ${
                          row.changed ? 'bg-amber-500/10' : ''
                        }`}
                      >
                        <td className="px-4 py-2 tabular-nums">
                          <span className="font-semibold text-slate-100">{row.addrHex}</span>{' '}
                          <span className="text-slate-500">({row.address})</span>
                        </td>
                        <td className="px-4 py-2 tabular-nums text-slate-100">{row.value}</td>
                        <td className="px-4 py-2 tabular-nums text-slate-400">{row.valueHex}</td>
                        <td className="px-4 py-2 tabular-nums text-cyan-400">{(row.value / 100).toFixed(2)}</td>
                        <td className="px-4 py-2 tabular-nums">
                          {row.changed && row.prevValue !== undefined ? (
                            <span className="font-semibold text-amber-400">
                              {row.prevValue} → {row.value}
                            </span>
                          ) : row.prevValue !== undefined ? (
                            <span className="text-slate-500">без изм.</span>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onApplyFreqRegister(row.addrHex, row.funcCode === 4 ? '04' : '03')}
                              className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-[#132234] px-2.5 py-1 font-sans text-[11px] font-medium text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-[#19304a] whitespace-nowrap"
                            >
                              В ЧРП (частота)
                              <ArrowRight className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={onGoToSensorParams}
                              className="inline-flex items-center gap-1 rounded border border-emerald-500/50 bg-[#0e2620] px-2.5 py-1 font-sans text-[11px] font-medium text-emerald-200 transition-colors hover:border-emerald-400 hover:bg-[#13352c] whitespace-nowrap"
                            >
                              В регистры датчика
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : slaveResults.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-400">
                Нажмите «Найти устройства», чтобы просканировать диапазон Slave ID на шине RS-485.
              </div>
            ) : (
              <table className="w-full border-collapse font-mono text-xs">
                <thead>
                  <tr className="sticky top-0 border-b border-[#1e2c40] bg-[#0e1623] text-left font-sans text-[11px] font-semibold text-slate-400">
                    <th className="px-4 py-2.5">Slave ID</th>
                    <th className="px-4 py-2.5">Статус ответа / Подсказка</th>
                    <th className="px-4 py-2.5">Задержка</th>
                    <th className="px-4 py-2.5">Пробный регистр</th>
                    <th className="px-4 py-2.5 text-right">Назначить устройство</th>
                  </tr>
                </thead>
                <tbody>
                  {slaveResults.map((s) => {
                    const knownHit = busScanHits.find((h) => h.slaveId === s.slaveId);
                    const isKnownSensor = knownHit?.recognizedKind === 'sensor';
                    const isKnownVfd = knownHit?.recognizedKind === 'vfd';
                    return (
                      <tr key={s.slaveId} className="border-b border-[#131d2d] hover:bg-[#0f1827]">
                        <td className="px-4 py-2.5 font-semibold text-cyan-400 tabular-nums">ID {s.slaveId}</td>
                        <td className="px-4 py-2.5 font-sans">
                          <span className="text-emerald-300">{s.status}</span>
                          {knownHit && (
                            <span
                              className={`ml-2 text-[11px] font-semibold ${
                                isKnownSensor
                                  ? 'text-emerald-400'
                                  : isKnownVfd
                                  ? 'text-sky-400'
                                  : 'text-slate-400'
                              }`}
                            >
                              · {isKnownSensor ? 'Датчик' : isKnownVfd ? 'ЧРП' : 'Устройство'}
                              {knownHit.recognizedName ? `: ${knownHit.recognizedName}` : ''}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-slate-300">{s.latencyMs} мс</td>
                        <td className="px-4 py-2.5 tabular-nums text-slate-300">{s.sampleValue}</td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onApplySlaveId(s.slaveId)}
                              title="Назначить как Slave ID частотного преобразователя (ЧРП)"
                              className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-[#132234] px-2.5 py-1 font-sans text-[11px] font-semibold text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-[#19304a] whitespace-nowrap"
                            >
                              В ЧРП
                              <ArrowRight className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onApplySensorSlaveId(s.slaveId)}
                              title="Назначить как независимый Slave ID датчика"
                              className="inline-flex items-center gap-1 rounded border border-emerald-500/60 bg-[#0e2620] px-2.5 py-1 font-sans text-[11px] font-semibold text-emerald-200 transition-colors hover:border-emerald-400 hover:bg-[#13352c] whitespace-nowrap"
                            >
                              В датчик
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
