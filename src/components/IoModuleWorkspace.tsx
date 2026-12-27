import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Play, Power, PowerOff, RefreshCw, RotateCcw, Square, Zap } from 'lucide-react';
import {
  FaultMode,
  SnifferEntry,
  VirtualIoModuleState,
  parseUint16,
  simulateIoPoll,
  simulateIoWriteAllCoils,
  simulateIoWriteCoil,
} from '../lib/modbusSim';

interface IoModuleWorkspaceProps {
  connected: boolean;
  faultMode: FaultMode;
  timeoutMs: number;
  ioRef: React.MutableRefObject<VirtualIoModuleState>;
  logs: SnifferEntry[];
  onPushLogs: (items: Array<Omit<SnifferEntry, 'id' | 'timestamp'>>) => void;
}

type IoPresetKey = 'ebyte_m31' | 'oven_mk110' | 'oven_mu110' | 'oven_mv110_8a' | 'universal_8io';
type AiScaleKey = 'ma_0_20' | 'ma_4_20' | 'v_0_10' | 'pct_0_100' | 'float_direct' | 'raw_u16';
type AiFormatKey = 'UINT16' | 'INT16' | 'FLOAT32_ABCD' | 'FLOAT32_CDAB';

interface IoPresetDef {
  name: string;
  slaveId: number;
  doCount: number;
  diCount: number;
  aiCount: number;
  doStart: string;
  diStart: string;
  aiStart: string;
  aiFunc: '03' | '04';
  aiFormat: AiFormatKey;
  aiScale: AiScaleKey;
}

const IO_PRESETS: Record<IoPresetKey, IoPresetDef> = {
  ebyte_m31: {
    name: 'Ebyte M31-AAAX4440G',
    slaveId: 1,
    doCount: 4,
    diCount: 4,
    aiCount: 4,
    doStart: '0x0000',
    diStart: '0x0000',
    aiStart: '0x0000',
    aiFunc: '04',
    aiFormat: 'UINT16',
    aiScale: 'ma_0_20',
  },
  oven_mk110: {
    name: 'ОВЕН МК110-224.8Д.4Р',
    slaveId: 16,
    doCount: 4,
    diCount: 8,
    aiCount: 0,
    doStart: '0x0000',
    diStart: '0x0000',
    aiStart: '0x0000',
    aiFunc: '03',
    aiFormat: 'UINT16',
    aiScale: 'raw_u16',
  },
  oven_mu110: {
    name: 'ОВЕН МУ110-8Р',
    slaveId: 16,
    doCount: 8,
    diCount: 0,
    aiCount: 0,
    doStart: '0x0000',
    diStart: '0x0000',
    aiStart: '0x0000',
    aiFunc: '03',
    aiFormat: 'UINT16',
    aiScale: 'raw_u16',
  },
  oven_mv110_8a: {
    name: 'ОВЕН МВ110-8А',
    slaveId: 16,
    doCount: 0,
    diCount: 0,
    aiCount: 8,
    doStart: '0x0000',
    diStart: '0x0000',
    aiStart: '0x0004',
    aiFunc: '03',
    aiFormat: 'FLOAT32_CDAB',
    aiScale: 'float_direct',
  },
  universal_8io: {
    name: 'Универсальный I/O (8/8/4)',
    slaveId: 1,
    doCount: 8,
    diCount: 8,
    aiCount: 4,
    doStart: '0x0000',
    diStart: '0x0000',
    aiStart: '0x0000',
    aiFunc: '04',
    aiFormat: 'UINT16',
    aiScale: 'ma_0_20',
  },
};

const DEFAULT_DO_NAMES = ['Насос №1', 'Клапан воды', 'Вентилятор', 'Освещение', 'Нагрев', 'Клапан №2', 'Сирена', 'Резерв'];
const DEFAULT_DI_NAMES = ['Датчик потока', 'Уровень MAX', 'Уровень MIN', 'Кнопка ПУСК', 'Авария/Стоп', 'Концевик 1', 'Концевик 2', 'Реле давления'];
const DEFAULT_AI_NAMES = ['Давление линии', 'Уровень бака', 'Температура', 'Расход воды', 'Канал AI5', 'Канал AI6', 'Канал AI7', 'Канал AI8'];
const LABELS_KEY = 'modbus_io_channel_labels_v1';

function fmtHex4(v: number): string {
  return `0x${(v & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
}

function parseAddr(raw: string): number {
  const p = parseUint16(raw);
  return p.ok ? p.value : 0;
}

function scaleAi(rawVal: number, mode: AiScaleKey): { text: string; unit: string; pct: number } {
  const v = Number(rawVal) || 0;
  if (mode === 'ma_0_20') {
    const eng = v / 1000;
    return { text: eng.toFixed(2), unit: 'мА', pct: Math.max(0, Math.min(100, (eng / 20) * 100)) };
  }
  if (mode === 'ma_4_20') {
    const ma = v / 1000;
    return { text: ma.toFixed(2), unit: 'мА', pct: Math.max(0, Math.min(100, ((ma - 4) / 16) * 100)) };
  }
  if (mode === 'v_0_10') {
    const eng = v / 1000;
    return { text: eng.toFixed(2), unit: 'В', pct: Math.max(0, Math.min(100, (eng / 10) * 100)) };
  }
  if (mode === 'pct_0_100') {
    const eng = v / 10;
    return { text: eng.toFixed(1), unit: '%', pct: Math.max(0, Math.min(100, eng)) };
  }
  if (mode === 'float_direct') {
    return { text: v.toFixed(2), unit: 'ед.', pct: Math.max(0, Math.min(100, Math.abs(v))) };
  }
  return { text: String(Math.round(v)), unit: 'raw', pct: Math.max(0, Math.min(100, (v / 65535) * 100)) };
}

function loadLabels(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LABELS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function IoModuleWorkspace({
  connected,
  faultMode,
  timeoutMs,
  ioRef,
  logs,
  onPushLogs,
}: IoModuleWorkspaceProps) {
  const [preset, setPreset] = useState<IoPresetKey>('ebyte_m31');
  const [slaveId, setSlaveId] = useState(1);
  const [doCount, setDoCount] = useState(4);
  const [diCount, setDiCount] = useState(4);
  const [aiCount, setAiCount] = useState(4);
  const [doStart, setDoStart] = useState('0x0000');
  const [diStart, setDiStart] = useState('0x0000');
  const [aiStart, setAiStart] = useState('0x0000');
  const [aiFunc, setAiFunc] = useState<'03' | '04'>('04');
  const [aiFormat, setAiFormat] = useState<AiFormatKey>('UINT16');
  const [aiScale, setAiScale] = useState<AiScaleKey>('ma_0_20');
  const [autoPoll, setAutoPoll] = useState(true);
  const [pollMs, setPollMs] = useState<250 | 500 | 1000 | 2000>(500);

  const [doStates, setDoStates] = useState<boolean[]>(() => ioRef.current.doStates.slice(0, 4));
  const [diStates, setDiStates] = useState<boolean[]>(() => ioRef.current.diStates.slice(0, 4));
  const [diCounters, setDiCounters] = useState<number[]>([1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const [aiRaw, setAiRaw] = useState<number[]>([12450, 8320, 16180, 4560, 10200, 14800, 6100, 18400]);
  const [aiValues, setAiValues] = useState<number[]>([12450, 8320, 16180, 4560, 10200, 14800, 6100, 18400]);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>('Ожидание опроса');
  const [diag, setDiag] = useState<{ text: string; tone: 'idle' | 'ok' | 'err' }>({
    text: 'Панель модулей I/O готова. Нажимайте на реле DO для проверки потока или на входы DI для имитации контакта.',
    tone: 'ok',
  });
  const [labels, setLabels] = useState<Record<string, string>>(loadLabels);
  const [chasing, setChasing] = useState(false);

  const prevDiRef = useRef<boolean[]>(ioRef.current.diStates.slice());
  const chaseIdxRef = useRef(0);

  const getLabel = (type: 'do' | 'di' | 'ai', idx: number) => {
    const custom = labels[`${type}_${idx}`];
    if (custom !== undefined && custom !== '') return custom;
    if (type === 'do') return DEFAULT_DO_NAMES[idx] ?? `Реле DO_${idx + 1}`;
    if (type === 'di') return DEFAULT_DI_NAMES[idx] ?? `Вход DI_${idx + 1}`;
    return DEFAULT_AI_NAMES[idx] ?? `Аналог AI_${idx + 1}`;
  };

  const updateLabel = (type: 'do' | 'di' | 'ai', idx: number, value: string) => {
    setLabels((prev) => {
      const next = { ...prev, [`${type}_${idx}`]: value };
      try {
        localStorage.setItem(LABELS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const applyPreset = (key: IoPresetKey) => {
    const p = IO_PRESETS[key];
    setPreset(key);
    setSlaveId(p.slaveId);
    setDoCount(p.doCount);
    setDiCount(p.diCount);
    setAiCount(p.aiCount);
    setDoStart(p.doStart);
    setDiStart(p.diStart);
    setAiStart(p.aiStart);
    setAiFunc(p.aiFunc);
    setAiFormat(p.aiFormat);
    setAiScale(p.aiScale);
    setChasing(false);
  };

  const pollNow = useCallback(
    (logFrames = false) => {
      if (!connected) {
        setDiag({ text: 'Нет подключения. Откройте RS-485 / TCP / Симуляция в верхнем меню.', tone: 'err' });
        return;
      }
      const res = simulateIoPoll({
        io: ioRef.current,
        slaveId,
        doStart: parseAddr(doStart),
        doCount,
        diStart: parseAddr(diStart),
        diCount,
        aiStart: parseAddr(aiStart),
        aiCount,
        aiFunc,
        aiFormat,
        faultMode,
        timeoutMs,
      });
      if (logFrames && res.logs.length > 0) {
        onPushLogs(res.logs);
      }
      setLatencyMs(res.latencyMs);
      if (!res.ok) {
        setDiag({ text: res.error ?? 'Ошибка опроса модуля I/O.', tone: 'err' });
        return;
      }
      setDoStates(res.do);
      setDiStates(res.di);
      setDiCounters((prev) => {
        const next = [...prev];
        res.di.forEach((v, i) => {
          if (v && !prevDiRef.current[i]) {
            next[i] = (next[i] ?? 0) + 1;
          }
        });
        prevDiRef.current = res.di.slice();
        return next;
      });
      setAiRaw(res.aiRaw);
      setAiValues(res.aiValues);
      setLastUpdated(new Date().toLocaleTimeString('ru-RU'));
      if (logFrames) {
        setDiag({ text: `Опрос I/O выполнен успешно (${res.latencyMs} мс).`, tone: 'ok' });
      }
    },
    [aiCount, aiFormat, aiFunc, aiStart, connected, diCount, diStart, doCount, doStart, faultMode, ioRef, onPushLogs, slaveId, timeoutMs]
  );

  useEffect(() => {
    if (!autoPoll || !connected) return;
    pollNow(false);
    const id = window.setInterval(() => pollNow(false), pollMs);
    return () => window.clearInterval(id);
  }, [autoPoll, connected, pollMs, pollNow]);

  useEffect(() => {
    if (!chasing) return;
    if (!connected || doCount <= 0) {
      setChasing(false);
      return;
    }
    const runStep = () => {
      const states = Array.from({ length: doCount }, (_, i) => i === chaseIdxRef.current % doCount);
      const res = simulateIoWriteAllCoils({
        io: ioRef.current,
        slaveId,
        startAddr: parseAddr(doStart),
        states,
        faultMode,
        timeoutMs,
      });
      if (res.ok) {
        setDoStates(states);
        setLatencyMs(res.latencyMs);
      }
      chaseIdxRef.current = (chaseIdxRef.current + 1) % doCount;
    };
    runStep();
    const id = window.setInterval(runStep, 600);
    return () => window.clearInterval(id);
  }, [chasing, connected, doCount, doStart, faultMode, ioRef, slaveId, timeoutMs]);

  const handleToggleDo = (idx: number) => {
    if (!connected) {
      setDiag({ text: 'Нет подключения к модулю I/O.', tone: 'err' });
      return;
    }
    setChasing(false);
    const nextState = !doStates[idx];
    const startNum = parseAddr(doStart);
    const res = simulateIoWriteCoil({
      io: ioRef.current,
      slaveId,
      startAddr: startNum,
      index: idx,
      state: nextState,
      faultMode,
      timeoutMs,
    });
    onPushLogs(res.logs);
    setLatencyMs(res.latencyMs);
    if (res.ok) {
      setDoStates((prev) => {
        const copy = [...prev];
        copy[idx] = nextState;
        return copy;
      });
      setDiag({
        text: `DO_${idx + 1} (${fmtHex4(startNum + idx)}) → ${nextState ? 'ВКЛ · ПОТОК (0xFF00)' : 'ВЫКЛ · СТОП (0x0000)'} за ${res.latencyMs} мс.`,
        tone: 'ok',
      });
    } else {
      setDiag({ text: res.error ?? 'Ошибка FC 05.', tone: 'err' });
    }
  };

  const handleSetAllDo = (state: boolean) => {
    if (!connected || doCount <= 0) return;
    setChasing(false);
    const states = Array.from({ length: doCount }, () => state);
    const res = simulateIoWriteAllCoils({
      io: ioRef.current,
      slaveId,
      startAddr: parseAddr(doStart),
      states,
      faultMode,
      timeoutMs,
    });
    onPushLogs(res.logs);
    setLatencyMs(res.latencyMs);
    if (res.ok) {
      setDoStates(states);
      setDiag({
        text: state ? `Все ${doCount} реле DO включены (FC 15, ${res.latencyMs} мс).` : `Все ${doCount} реле DO отключены (FC 15, ${res.latencyMs} мс).`,
        tone: 'ok',
      });
    } else {
      setDiag({ text: res.error ?? 'Ошибка FC 15.', tone: 'err' });
    }
  };

  const handleToggleSimDi = (idx: number) => {
    const nextVal = !ioRef.current.diStates[idx];
    ioRef.current.diStates[idx] = nextVal;
    setDiStates((prev) => {
      const copy = [...prev];
      copy[idx] = nextVal;
      return copy;
    });
    if (nextVal) {
      setDiCounters((prev) => {
        const copy = [...prev];
        copy[idx] = (copy[idx] ?? 0) + 1;
        return copy;
      });
    }
    prevDiRef.current[idx] = nextVal;
    onPushLogs([
      {
        kind: 'INFO',
        text: `[SIM] Вход DI_${idx + 1} (${fmtHex4(parseAddr(diStart) + idx)}) → ${nextVal ? 'АКТИВЕН (1)' : 'РАЗОМКНУТ (0)'}`,
      },
    ]);
  };

  const doOnCount = doStates.slice(0, doCount).filter(Boolean).length;
  const diOnCount = diStates.slice(0, diCount).filter(Boolean).length;
  const doStartNum = parseAddr(doStart);
  const diStartNum = parseAddr(diStart);
  const aiStartNum = parseAddr(aiStart);
  const aiAddrStep = aiFormat === 'FLOAT32_ABCD' || aiFormat === 'FLOAT32_CDAB' ? 2 : 1;
  const arcLen = 219.91;
  const recentLogs = logs.slice(-6).reverse();

  return (
    <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-4 px-3 py-4 md:px-6 lg:grid-cols-[310px_1fr]">
      {/* Левая колонка: настройки модуля I/O */}
      <aside className="flex flex-col gap-3">
        <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-3.5">
          <div className="mb-3 flex items-center justify-between border-b border-[#1d2a3d] pb-2">
            <h2 className="text-[13px] font-bold tracking-tight text-slate-100">Модуль ввода-вывода (I/O)</h2>
            <button
              type="button"
              onClick={() => pollNow(true)}
              className="inline-flex items-center gap-1 rounded border border-[#2b3d58] bg-[#142033] px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-cyan-400/70 hover:text-cyan-200"
            >
              <RefreshCw className="h-3 w-3" />
              Опросить
            </button>
          </div>

          <div className="space-y-2.5">
            <div>
              <label htmlFor="webIoPreset" className="mb-1 block text-[11px] font-medium text-slate-400">
                Пресет модуля
              </label>
              <select
                id="webIoPreset"
                value={preset}
                onChange={(e) => applyPreset(e.target.value as IoPresetKey)}
                className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 text-xs text-slate-100"
              >
                <option value="ebyte_m31">Ebyte M31-AAAX4440G (4 DI / 4 DO / 4 AI)</option>
                <option value="oven_mk110">ОВЕН МК110-224.8Д.4Р (8 DI / 4 DO)</option>
                <option value="oven_mu110">ОВЕН МУ110-8Р (8 DO реле)</option>
                <option value="oven_mv110_8a">ОВЕН МВ110-8А (8 AI, Float32 CDAB)</option>
                <option value="universal_8io">Универсальный I/O (8 DI / 8 DO / 4 AI)</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="webIoSlaveId" className="mb-1 block text-[11px] text-slate-400">
                  Slave / Unit ID
                </label>
                <input
                  id="webIoSlaveId"
                  type="number"
                  min={1}
                  max={247}
                  value={slaveId}
                  onChange={(e) => setSlaveId(Math.max(1, Math.min(247, Number(e.target.value) || 1)))}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="webIoPollMs" className="mb-1 block text-[11px] text-slate-400">
                  Интервал
                </label>
                <select
                  id="webIoPollMs"
                  value={pollMs}
                  onChange={(e) => setPollMs(Number(e.target.value) as 250 | 500 | 1000 | 2000)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                >
                  <option value={250}>250 мс</option>
                  <option value={500}>500 мс</option>
                  <option value={1000}>1 сек</option>
                  <option value={2000}>2 сек</option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between rounded border border-[#1e2d42] bg-[#090e17] px-2.5 py-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={autoPoll}
                  onChange={(e) => setAutoPoll(e.target.checked)}
                  className="accent-sky-400"
                />
                <span>Живой опрос DI / DO / AI</span>
              </label>
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                {latencyMs !== null ? `${latencyMs} мс` : '— мс'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">DO кол-во</label>
                <input
                  type="number"
                  min={0}
                  max={16}
                  value={doCount}
                  onChange={(e) => setDoCount(Math.max(0, Math.min(16, Number(e.target.value) || 0)))}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">DI кол-во</label>
                <input
                  type="number"
                  min={0}
                  max={16}
                  value={diCount}
                  onChange={(e) => setDiCount(Math.max(0, Math.min(16, Number(e.target.value) || 0)))}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">AI кол-во</label>
                <input
                  type="number"
                  min={0}
                  max={8}
                  value={aiCount}
                  onChange={(e) => setAiCount(Math.max(0, Math.min(8, Number(e.target.value) || 0)))}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">DO старт</label>
                <input
                  value={doStart}
                  onChange={(e) => setDoStart(e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">DI старт</label>
                <input
                  value={diStart}
                  onChange={(e) => setDiStart(e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">AI старт</label>
                <input
                  value={aiStart}
                  onChange={(e) => setAiStart(e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">AI функция</label>
                <select
                  value={aiFunc}
                  onChange={(e) => setAiFunc(e.target.value as '03' | '04')}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                >
                  <option value="04">FC 04 (Input)</option>
                  <option value="03">FC 03 (Holding)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">AI формат</label>
                <select
                  value={aiFormat}
                  onChange={(e) => setAiFormat(e.target.value as AiFormatKey)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                >
                  <option value="UINT16">UINT16</option>
                  <option value="INT16">INT16</option>
                  <option value="FLOAT32_ABCD">Float32 ABCD</option>
                  <option value="FLOAT32_CDAB">Float32 CDAB</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Шкала аналоговых входов (AI)</label>
              <select
                value={aiScale}
                onChange={(e) => setAiScale(e.target.value as AiScaleKey)}
                className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 text-xs text-slate-100"
              >
                <option value="ma_0_20">0 .. 20 мА (0..20000 raw)</option>
                <option value="ma_4_20">4 .. 20 мА (4000..20000 raw)</option>
                <option value="v_0_10">0 .. 10 В (0..10000 raw)</option>
                <option value="pct_0_100">0 .. 100 % (0..1000 raw)</option>
                <option value="float_direct">Прямое значение (Float / ОВЕН)</option>
                <option value="raw_u16">Сырое число (raw 0..65535)</option>
              </select>
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSetAllDo(true)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md border border-sky-400/70 bg-sky-500 px-2.5 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-sky-400"
                >
                  <Power className="h-3.5 w-3.5" />
                  Вкл. все DO
                </button>
                <button
                  type="button"
                  onClick={() => handleSetAllDo(false)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md border border-rose-500/60 bg-rose-950/60 px-2.5 py-2 text-xs font-bold text-rose-200 transition-colors hover:bg-rose-900/70"
                >
                  <PowerOff className="h-3.5 w-3.5" />
                  Выкл. все DO
                </button>
              </div>
              <button
                type="button"
                onClick={() => setChasing((prev) => !prev)}
                className={`inline-flex w-full items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-xs font-semibold transition-colors ${
                  chasing
                    ? 'border-amber-400/70 bg-amber-950/50 text-amber-200 hover:bg-amber-950/80'
                    : 'border-[#2b3d58] bg-[#142033] text-slate-200 hover:border-sky-400/60'
                }`}
              >
                {chasing ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {chasing ? 'Остановить бегущий тест' : 'Бегущий тест реле (1 → N)'}
              </button>
              <button
                type="button"
                onClick={() => setDiCounters(new Array<number>(16).fill(0))}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#233248] bg-[#0c1422] px-3 py-1.5 text-[11px] font-medium text-slate-300 hover:border-slate-500"
              >
                <RotateCcw className="h-3 w-3" />
                Сбросить счётчики DI
              </button>
            </div>

            <div
              className={`rounded-md border px-2.5 py-2 text-[11.5px] leading-relaxed ${
                diag.tone === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-950/25 text-emerald-200'
                  : diag.tone === 'err'
                  ? 'border-rose-500/50 bg-rose-950/30 text-rose-200'
                  : 'border-[#1f2e44] bg-[#0b1220] text-slate-300'
              }`}
            >
              {diag.text}
            </div>
          </div>
        </section>
      </aside>

      {/* Правая область: Анимированные панели DO / DI / AI */}
      <div className="flex min-w-0 flex-col gap-4">
        {/* Верхняя сводная телеметрия */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#1e2d42] bg-[#0d1523] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 font-mono text-xs tabular-nums text-slate-300">
            <span>
              Модуль: <strong className="text-slate-50">{IO_PRESETS[preset].name}</strong>
            </span>
            <span>
              ID: <strong className="text-slate-50">{slaveId}</strong>
            </span>
            <span className="text-sky-400">
              DO активны: <strong className="text-sky-200">{doOnCount} / {doCount}</strong>
            </span>
            <span className="text-emerald-400">
              DI активны: <strong className="text-emerald-200">{diOnCount} / {diCount}</strong>
            </span>
            <span className="text-amber-400">
              AI каналов: <strong className="text-amber-200">{aiCount}</strong>
            </span>
          </div>
          <span className="font-mono text-[11px] text-slate-400">Обновлено: {lastUpdated}</span>
        </div>

        {/* Блок DO: Реле + анимированный поток воды/тока */}
        {doCount > 0 && (
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a3d] pb-2">
              <div className="flex items-center gap-2 text-[13px] font-bold text-slate-100">
                <Zap className="h-4 w-4 text-sky-400" />
                <span>Дискретные выходы — Реле (DO)</span>
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                FC 01 чтение · FC 05 запись (0xFF00 / 0x0000) · FC 15 группа
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {Array.from({ length: doCount }, (_, i) => {
                const on = Boolean(doStates[i]);
                const addr = doStartNum + i;
                return (
                  <div
                    key={`do_${i}`}
                    className={`flex flex-col gap-2.5 rounded-xl border p-3 transition-all duration-300 ${
                      on
                        ? 'border-sky-400/75 bg-gradient-to-b from-[#0e2438] to-[#081524] shadow-[0_0_24px_rgba(14,165,233,0.18)]'
                        : 'border-[#1f2e44] bg-gradient-to-b from-[#111b2b] to-[#0b1220]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className={`font-mono text-xs font-bold tracking-wide ${on ? 'text-sky-300' : 'text-slate-400'}`}>
                        DO_{i + 1}
                      </span>
                      <span className="font-mono text-[10.5px] text-slate-500">{fmtHex4(addr)} · FC05</span>
                    </div>

                    <input
                      value={getLabel('do', i)}
                      onChange={(e) => updateLabel('do', i, e.target.value)}
                      className="w-full rounded border border-transparent bg-slate-900/45 px-2 py-1 text-xs font-semibold text-slate-100 outline-none transition-colors hover:border-[#2a3e5c] focus:border-sky-400 focus:bg-[#09111f]"
                    />

                    {/* Анимированный контактор + трубопровод с потоком */}
                    <div
                      className={`flex items-center gap-2.5 rounded-lg border px-2.5 py-2 transition-colors ${
                        on ? 'border-sky-500/40 bg-[#05111f]' : 'border-[#1d2c42] bg-[#070d18]'
                      }`}
                    >
                      <svg className="h-11 w-14 shrink-0" viewBox="0 0 54 44" aria-hidden="true">
                        {on && (
                          <rect
                            className="io-coil-pulse"
                            x="3"
                            y="30"
                            width="48"
                            height="10"
                            rx="4"
                            fill="rgba(56,189,248,0.25)"
                          />
                        )}
                        <rect
                          x="6"
                          y="32"
                          width="42"
                          height="6"
                          rx="2"
                          fill={on ? '#0ea5e9' : '#1e293b'}
                          stroke={on ? '#7dd3fc' : '#334155'}
                          strokeWidth="1.2"
                        />
                        <line x1="2" y1="24" x2="14" y2="24" stroke={on ? '#38bdf8' : '#475569'} strokeWidth="2.4" strokeLinecap="round" />
                        <line x1="40" y1="24" x2="52" y2="24" stroke={on ? '#38bdf8' : '#475569'} strokeWidth="2.4" strokeLinecap="round" />
                        <circle cx="14" cy="24" r="3" fill={on ? '#7dd3fc' : '#475569'} />
                        <circle cx="40" cy="24" r="3" fill={on ? '#7dd3fc' : '#475569'} />
                        <line
                          x1="14"
                          y1="24"
                          x2="40"
                          y2="24"
                          stroke={on ? '#38bdf8' : '#94a3b8'}
                          strokeWidth="2.8"
                          strokeLinecap="round"
                          style={{
                            transformOrigin: '14px 24px',
                            transform: on ? 'rotate(0deg)' : 'rotate(-22deg)',
                            transition: 'transform 0.28s cubic-bezier(0.16, 1, 0.3, 1)',
                          }}
                        />
                        <path d="M27 29v-4" stroke={on ? '#38bdf8' : '#334155'} strokeWidth="1.5" strokeDasharray="2 2" />
                      </svg>

                      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <svg className="block h-[18px] w-full" viewBox="0 0 120 18" preserveAspectRatio="none" aria-hidden="true">
                          <rect
                            x="0"
                            y="3"
                            width="120"
                            height="12"
                            rx="6"
                            fill="#0d1829"
                            stroke={on ? '#0284c7' : '#25354c'}
                            strokeWidth="1.2"
                          />
                          <line
                            x1="6"
                            y1="9"
                            x2="114"
                            y2="9"
                            stroke={on ? 'rgba(56,189,248,0.28)' : '#1a273a'}
                            strokeWidth="6"
                            strokeLinecap="round"
                          />
                          {on && (
                            <>
                              <line
                                className="io-flow-stream"
                                x1="6"
                                y1="9"
                                x2="114"
                                y2="9"
                                stroke="#38bdf8"
                                strokeWidth="5"
                                strokeLinecap="round"
                              />
                              <line
                                className="io-flow-spark"
                                x1="6"
                                y1="9"
                                x2="114"
                                y2="9"
                                stroke="#e0f2fe"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                              />
                            </>
                          )}
                        </svg>
                        <div className="flex items-center justify-between font-mono text-[10.5px] tabular-nums">
                          <span className={`font-bold ${on ? 'text-sky-300' : 'text-slate-500'}`}>
                            {on ? 'ВКЛ · ПОТОК' : 'ВЫКЛ · СТОП'}
                          </span>
                          <span className="text-slate-500">{on ? '0xFF00' : '0x0000'}</span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleDo(i)}
                      className={`w-full rounded-lg border px-3 py-2 text-xs font-bold transition-all active:scale-[0.98] ${
                        on
                          ? 'border-sky-300/80 bg-gradient-to-r from-sky-600 to-sky-400 text-slate-950 hover:from-sky-500 hover:to-sky-300'
                          : 'border-[#2a3d5a] bg-[#132034] text-slate-200 hover:border-sky-400/70 hover:bg-[#1a2d47]'
                      }`}
                    >
                      {on ? 'Отключить реле' : 'Включить реле'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Блок DI: Дискретные входы + анимированный контакт и импульс */}
        {diCount > 0 && (
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a3d] pb-2">
              <div className="flex items-center gap-2 text-[13px] font-bold text-slate-100">
                <Activity className="h-4 w-4 text-emerald-400" />
                <span>Дискретные входы — Контакты (DI)</span>
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                FC 02 · Нажмите на карточку, чтобы сымитировать замыкание контакта
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {Array.from({ length: diCount }, (_, i) => {
                const on = Boolean(diStates[i]);
                const addr = diStartNum + i;
                return (
                  <div
                    key={`di_${i}`}
                    onClick={() => handleToggleSimDi(i)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleToggleSimDi(i);
                      }
                    }}
                    className={`flex cursor-pointer flex-col gap-2 rounded-xl border p-3 transition-all duration-300 ${
                      on
                        ? 'border-emerald-400/75 bg-gradient-to-b from-[#0b2721] to-[#081718] shadow-[0_0_20px_rgba(16,185,129,0.18)]'
                        : 'border-[#1f2e44] bg-gradient-to-b from-[#101927] to-[#0b111e] hover:border-emerald-500/45'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className={`font-mono text-xs font-bold tracking-wide ${on ? 'text-emerald-300' : 'text-slate-400'}`}>
                        DI_{i + 1}
                      </span>
                      <span className="font-mono text-[10.5px] text-slate-500">{fmtHex4(addr)} · FC02</span>
                    </div>

                    <input
                      value={getLabel('di', i)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => updateLabel('di', i, e.target.value)}
                      className="w-full rounded border border-transparent bg-slate-900/45 px-2 py-1 text-xs font-semibold text-slate-100 outline-none hover:border-[#2a3e5c] focus:border-emerald-400 focus:bg-[#09111f]"
                    />

                    <div
                      className={`flex items-center gap-2.5 rounded-lg border px-2.5 py-2 ${
                        on ? 'border-emerald-500/40 bg-[#051615]' : 'border-[#1d2c42] bg-[#070d18]'
                      }`}
                    >
                      <svg className="h-11 w-14 shrink-0" viewBox="0 0 56 44" aria-hidden="true">
                        {on && (
                          <circle
                            className="io-di-ripple"
                            cx="28"
                            cy="22"
                            r="14"
                            fill="none"
                            stroke="#34d399"
                            strokeWidth="2"
                          />
                        )}
                        <line x1="2" y1="22" x2="14" y2="22" stroke={on ? '#34d399' : '#475569'} strokeWidth="2.4" strokeLinecap="round" />
                        <line x1="42" y1="22" x2="54" y2="22" stroke={on ? '#34d399' : '#475569'} strokeWidth="2.4" strokeLinecap="round" />
                        {on && (
                          <line
                            className="io-di-stream"
                            x1="2"
                            y1="22"
                            x2="54"
                            y2="22"
                            stroke="#a7f3d0"
                            strokeWidth="2"
                            strokeLinecap="round"
                          />
                        )}
                        <circle cx="14" cy="22" r="3" fill={on ? '#6ee7b7' : '#475569'} />
                        <circle cx="42" cy="22" r="3" fill={on ? '#6ee7b7' : '#475569'} />
                        <line
                          x1="14"
                          y1="22"
                          x2="42"
                          y2="22"
                          stroke={on ? '#34d399' : '#94a3b8'}
                          strokeWidth="2.8"
                          strokeLinecap="round"
                          style={{
                            transformOrigin: '14px 22px',
                            transform: on ? 'rotate(0deg)' : 'rotate(-28deg)',
                            transition: 'transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
                          }}
                        />
                      </svg>
                      <div className="min-w-0">
                        <div className={`font-mono text-xs font-bold ${on ? 'text-emerald-300' : 'text-slate-500'}`}>
                          {on ? 'АКТИВЕН · 1' : 'РАЗОМКНУТ · 0'}
                        </div>
                        <div className="font-mono text-[10.5px] tabular-nums text-slate-400">
                          Срабатываний: {diCounters[i] ?? 0}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Блок AI: Аналоговые приборы с полукруглой шкалой и уровнем */}
        {aiCount > 0 && (
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a3d] pb-2">
              <div className="flex items-center gap-2 text-[13px] font-bold text-slate-100">
                <svg className="h-4 w-4 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M3 12h4l3-9 4 18 3-9h4" />
                </svg>
                <span>Аналоговые входы — Приборы (AI)</span>
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                FC {aiFunc} · {aiFormat}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {Array.from({ length: aiCount }, (_, i) => {
                const raw = aiRaw[i] ?? 0;
                const val = aiValues[i] ?? 0;
                const sc = scaleAi(val, aiScale);
                const isHigh = sc.pct >= 82;
                const offset = arcLen * (1 - sc.pct / 100);
                const angleDeg = -90 + (sc.pct / 100) * 180;
                const addr = aiStartNum + i * aiAddrStep;
                const strokeColor = isHigh ? '#f59e0b' : sc.pct >= 45 ? '#34d399' : '#38bdf8';

                return (
                  <div
                    key={`ai_${i}`}
                    className={`flex flex-col gap-2 rounded-xl border p-3 transition-colors ${
                      isHigh
                        ? 'border-amber-500/65 bg-gradient-to-b from-[#171d29] to-[#0b1220] shadow-[0_0_18px_rgba(245,158,11,0.12)]'
                        : 'border-[#1f2e44] bg-gradient-to-b from-[#111b2b] to-[#0b1220]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-amber-300">AI_{i + 1}</span>
                      <span className="font-mono text-[10.5px] text-slate-500">
                        {fmtHex4(addr)} · FC{aiFunc}
                      </span>
                    </div>

                    <input
                      value={getLabel('ai', i)}
                      onChange={(e) => updateLabel('ai', i, e.target.value)}
                      className="w-full rounded border border-transparent bg-slate-900/45 px-2 py-1 text-xs font-semibold text-slate-100 outline-none hover:border-[#2a3e5c] focus:border-amber-400 focus:bg-[#09111f]"
                    />

                    <div className="flex flex-col items-center pt-1">
                      <svg className="h-[100px] w-[176px] overflow-visible" viewBox="0 0 180 102" aria-hidden="true">
                        <path
                          d="M 20 86 A 70 70 0 0 1 160 86"
                          fill="none"
                          stroke="#1b293e"
                          strokeWidth="11"
                          strokeLinecap="round"
                        />
                        <path
                          d="M 20 86 A 70 70 0 0 1 160 86"
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth="11"
                          strokeLinecap="round"
                          strokeDasharray={arcLen}
                          strokeDashoffset={offset}
                          style={{ transition: 'stroke-dashoffset 0.38s cubic-bezier(0.16, 1, 0.3, 1), stroke 0.25s ease' }}
                        />
                        <g
                          style={{
                            transformOrigin: '90px 86px',
                            transform: `rotate(${angleDeg.toFixed(1)}deg)`,
                            transition: 'transform 0.38s cubic-bezier(0.16, 1, 0.3, 1)',
                          }}
                        >
                          <line x1="90" y1="86" x2="90" y2="26" stroke="#f8fafc" strokeWidth="2.4" strokeLinecap="round" />
                          <circle cx="90" cy="86" r="5" fill={strokeColor} stroke="#0b1220" strokeWidth="2" />
                        </g>
                        <text x="16" y="99" fill="#64748b" fontFamily="monospace" fontSize="9">
                          0%
                        </text>
                        <text x="82" y="13" fill="#64748b" fontFamily="monospace" fontSize="9">
                          50%
                        </text>
                        <text x="142" y="99" fill="#64748b" fontFamily="monospace" fontSize="9">
                          100%
                        </text>
                      </svg>
                    </div>

                    <div className="-mt-1 flex items-baseline justify-between gap-2">
                      <div className="font-mono tabular-nums">
                        <span className="text-xl font-bold text-slate-50">{sc.text}</span>
                        <span className="ml-1 text-xs font-semibold text-sky-400">{sc.unit}</span>
                      </div>
                      <span className="font-mono text-[10.5px] tabular-nums text-slate-400">
                        {Math.round(sc.pct)}% · {fmtHex4(raw)}
                      </span>
                    </div>

                    <div className="h-[7px] overflow-hidden rounded border border-[#1e2d42] bg-[#070d18]">
                      <div
                        className={`h-full rounded-sm transition-all duration-300 ${
                          isHigh
                            ? 'bg-gradient-to-r from-sky-500 via-amber-500 to-rose-500'
                            : 'bg-gradient-to-r from-sky-600 via-sky-400 to-emerald-400'
                        }`}
                        style={{ width: `${sc.pct.toFixed(1)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Компактный журнал последних Modbus-пакетов I/O */}
        <section className="rounded-lg border border-[#1e2c40] bg-[#0d141f] p-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11.5px] font-semibold text-slate-300">Последние пакеты Modbus (HEX Sniffer)</span>
            <span className="font-mono text-[10.5px] text-slate-500">FC 01 / 02 / 04 / 05 / 15</span>
          </div>
          <div className="space-y-1 font-mono text-[11px]">
            {recentLogs.length === 0 ? (
              <div className="text-slate-500">Нажмите «Опросить» или включите реле DO, чтобы увидеть HEX-кадры обмена.</div>
            ) : (
              recentLogs.map((l) => (
                <div
                  key={l.id}
                  className={`truncate ${
                    l.kind === 'TX'
                      ? 'text-sky-300'
                      : l.kind === 'RX'
                      ? 'text-emerald-300'
                      : l.kind === 'ERR'
                      ? 'text-rose-300'
                      : 'text-slate-300'
                  }`}
                >
                  <span className="text-slate-500">[{l.timestamp}]</span> {l.kind}: {l.text}
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
