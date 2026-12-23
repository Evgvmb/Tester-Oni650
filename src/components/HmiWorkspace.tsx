import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Plug,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Trash2,
  Unplug,
} from 'lucide-react';
import {
  AppConfig,
  DEFAULT_CONFIG,
  FaultMode,
  SnifferEntry,
  VirtualVfdState,
  bytesToHex,
  decodeVfdStatus,
  parseUint16,
  simulateModbusExchange,
} from '../lib/modbusSim';

const SIM_PORTS = ['COM1', 'COM3', 'COM4', 'COM12'];

interface HmiWorkspaceProps {
  cfg: AppConfig;
  setCfg: React.Dispatch<React.SetStateAction<AppConfig>>;
  connected: boolean;
  setConnected: React.Dispatch<React.SetStateAction<boolean>>;
  faultMode: FaultMode;
  setFaultMode: React.Dispatch<React.SetStateAction<FaultMode>>;
  vfdRef: React.MutableRefObject<VirtualVfdState>;
  vfdRunning: boolean;
  logs: SnifferEntry[];
  onPushLogs: (items: Array<Omit<SnifferEntry, 'id' | 'timestamp'>>) => void;
  onClearLogs: () => void;
  diag: { text: string; tone: 'idle' | 'ok' | 'err' };
  setDiag: React.Dispatch<React.SetStateAction<{ text: string; tone: 'idle' | 'ok' | 'err' }>>;
  onSaveConfig: (nextCfg: AppConfig, notify?: boolean) => boolean;
}

export function HmiWorkspace({
  cfg,
  setCfg,
  connected,
  setConnected,
  faultMode,
  setFaultMode,
  vfdRef,
  vfdRunning,
  logs,
  onPushLogs,
  onClearLogs,
  diag,
  setDiag,
  onSaveConfig,
}: HmiWorkspaceProps) {
  const [availablePorts, setAvailablePorts] = useState<string[]>(SIM_PORTS);

  const [currentFreq, setCurrentFreq] = useState<number | null>(0.0);
  const [rawFreqReg, setRawFreqReg] = useState<number | null>(0);
  const [statusRegVal, setStatusRegVal] = useState<number | null>(0x0003);
  const [freqSetpointInput, setFreqSetpointInput] = useState('25.00');
  const [autoPoll, setAutoPoll] = useState(false);

  const [rawFunc, setRawFunc] = useState<3 | 4 | 6 | 16>(3);
  const [rawAddr, setRawAddr] = useState('0x3000');
  const [rawValue, setRawValue] = useState('1');
  const [rawResult, setRawResult] = useState<{ text: string; isErr: boolean } | null>(null);
  const [copiedLog, setCopiedLog] = useState(false);

  const logBoxRef = useRef<HTMLDivElement | null>(null);
  const pushLogs = onPushLogs;
  const saveConfig = onSaveConfig;

  // Автопрокрутка консоли сниффера
  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [logs]);

  const handleRefreshPorts = () => {
    setAvailablePorts([...SIM_PORTS]);
    pushLogs([{ kind: 'INFO', text: `Обнаружены порты: ${SIM_PORTS.join(', ')}` }]);
  };

  const handleToggleConnect = () => {
    if (connected) {
      setConnected(false);
      setAutoPoll(false);
      setDiag({ text: 'COM-порт отключен.', tone: 'idle' });
      pushLogs([{ kind: 'INFO', text: `COM-порт ${cfg.port} закрыт.` }]);
      return;
    }
    if (!cfg.port.trim()) {
      setDiag({ text: 'Укажите COM-порт (например, COM3).', tone: 'err' });
      return;
    }
    saveConfig(cfg, false);
    setConnected(true);
    setDiag({
      text: `Подключено к ${cfg.port} (${cfg.baudRate}, ${cfg.dataBits}${cfg.parity}${cfg.stopBits}, Slave ID=${cfg.slaveId}).`,
      tone: 'ok',
    });
    pushLogs([
      {
        kind: 'INFO',
        text: `Подключено к ${cfg.port} (${cfg.baudRate}, ${cfg.dataBits}${cfg.parity}${cfg.stopBits}, Slave ID=${cfg.slaveId}, Timeout=${cfg.timeoutMs} мс)`,
      },
    ]);
  };

  const executeReadFrequency = useCallback(
    (mode: 'test' | 'read' | 'poll') => {
      if (!connected) {
        setDiag({ text: 'COM-порт не подключен. Нажмите «Подключиться».', tone: 'err' });
        return;
      }
      const addrParsed = parseUint16(cfg.registers.freqReadAddr);
      if (!addrParsed.ok) {
        setDiag({ text: `Адрес чтения частоты: ${addrParsed.error}`, tone: 'err' });
        return;
      }
      const fc: 3 | 4 = cfg.registers.freqReadFunc === '04' ? 4 : 3;
      const res = simulateModbusExchange({
        slaveId: cfg.slaveId,
        funcCode: fc,
        address: addrParsed.value,
        quantity: 1,
        faultMode,
        timeoutMs: cfg.timeoutMs,
        vfd: vfdRef.current,
        regMap: cfg.registers,
      });

      const entries: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [
        { kind: 'TX', text: bytesToHex(res.txFrame) },
      ];
      if (res.rxFrame) {
        entries.push({ kind: 'RX', text: bytesToHex(res.rxFrame) });
      }
      if (!res.ok) {
        entries.push({ kind: 'ERR', text: res.error ?? 'Ошибка обмена' });
        pushLogs(entries);
        setDiag({ text: res.error ?? 'Ошибка связи', tone: 'err' });
        return;
      }

      const rawVal = res.values?.[0] ?? 0;
      const freq = rawVal / (cfg.registers.freqReadScale || 100);
      setCurrentFreq(freq);
      setRawFreqReg(rawVal);

      // Дополнительно считываем регистр статуса ЧРП (по умолчанию 0x2100)
      let statusSummary = '';
      const statusAddrParsed = parseUint16(cfg.registers.statusReadAddr);
      if (statusAddrParsed.ok) {
        const statusFc: 3 | 4 = cfg.registers.statusReadFunc === '04' ? 4 : 3;
        const sRes = simulateModbusExchange({
          slaveId: cfg.slaveId,
          funcCode: statusFc,
          address: statusAddrParsed.value,
          quantity: 1,
          faultMode,
          timeoutMs: cfg.timeoutMs,
          vfd: vfdRef.current,
          regMap: cfg.registers,
        });
        entries.push({ kind: 'TX', text: bytesToHex(sRes.txFrame) });
        if (sRes.rxFrame) {
          entries.push({ kind: 'RX', text: bytesToHex(sRes.rxFrame) });
        }
        if (sRes.ok) {
          const sVal = sRes.values?.[0] ?? 0;
          setStatusRegVal(sVal);
          statusSummary = `, статус: ${decodeVfdStatus(sVal).label}`;
        } else {
          entries.push({ kind: 'ERR', text: `Чтение статуса: ${sRes.error ?? 'Ошибка обмена'}` });
        }
      }

      pushLogs(entries);

      if (mode === 'test') {
        setDiag({
          text: `Связь ОК (время ответа: ${res.latencyMs} мс, частота: ${freq.toFixed(2)} Гц${statusSummary})`,
          tone: 'ok',
        });
      } else if (mode === 'read') {
        setDiag({
          text: `Частота считана: ${freq.toFixed(2)} Гц (регистр ${rawVal}${statusSummary}, ответ ${res.latencyMs} мс)`,
          tone: 'ok',
        });
      }
    },
    [cfg, connected, faultMode, pushLogs, setDiag, vfdRef]
  );

  const handleReadStatus = useCallback(() => {
    if (!connected) {
      setDiag({ text: 'COM-порт не подключен. Нажмите «Подключиться».', tone: 'err' });
      return;
    }
    const addrParsed = parseUint16(cfg.registers.statusReadAddr);
    if (!addrParsed.ok) {
      setDiag({ text: `Адрес статуса ЧРП: ${addrParsed.error}`, tone: 'err' });
      return;
    }
    const fc: 3 | 4 = cfg.registers.statusReadFunc === '04' ? 4 : 3;
    const res = simulateModbusExchange({
      slaveId: cfg.slaveId,
      funcCode: fc,
      address: addrParsed.value,
      quantity: 1,
      faultMode,
      timeoutMs: cfg.timeoutMs,
      vfd: vfdRef.current,
      regMap: cfg.registers,
    });

    const entries: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [
      { kind: 'TX', text: bytesToHex(res.txFrame) },
    ];
    if (res.rxFrame) {
      entries.push({ kind: 'RX', text: bytesToHex(res.rxFrame) });
    }
    if (!res.ok) {
      entries.push({ kind: 'ERR', text: `Чтение статуса: ${res.error ?? 'Ошибка обмена'}` });
      pushLogs(entries);
      setDiag({ text: `Ошибка чтения статуса: ${res.error ?? 'нет ответа'}`, tone: 'err' });
      return;
    }

    const sVal = res.values?.[0] ?? 0;
    const decoded = decodeVfdStatus(sVal);
    setStatusRegVal(sVal);
    pushLogs(entries);
    setDiag({
      text: `Статус ЧРП (${cfg.registers.statusReadAddr}): ${decoded.label} (0x${sVal
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')}, ${res.latencyMs} мс)`,
      tone: decoded.tone === 'fault' ? 'err' : 'ok',
    });
  }, [cfg, connected, faultMode, pushLogs, setDiag, vfdRef]);

  // Автоопрос раз в 1 секунду
  useEffect(() => {
    if (!autoPoll || !connected) return;
    executeReadFrequency('poll');
    const id = window.setInterval(() => {
      executeReadFrequency('poll');
    }, 1000);
    return () => window.clearInterval(id);
  }, [autoPoll, connected, executeReadFrequency]);

  const handleCommand = (action: 'start' | 'stop') => {
    if (!connected) {
      setDiag({ text: 'COM-порт не подключен.', tone: 'err' });
      return;
    }
    const addrParsed = parseUint16(cfg.registers.cmdAddr);
    if (!addrParsed.ok) {
      setDiag({ text: `Адрес команды: ${addrParsed.error}`, tone: 'err' });
      return;
    }
    const rawStr = action === 'start' ? cfg.registers.cmdStartVal : cfg.registers.cmdStopVal;
    const valParsed = parseUint16(rawStr);
    if (!valParsed.ok) {
      setDiag({ text: `Значение команды: ${valParsed.error}`, tone: 'err' });
      return;
    }

    const fc: 5 | 6 = cfg.registers.cmdFunc === '05' ? 5 : 6;
    const sendVal = fc === 5 ? (valParsed.value !== 0 ? 0xff00 : 0x0000) : valParsed.value;
    const label = action === 'start' ? 'ПУСК ВПЕРЕД' : 'СТОП';

    const res = simulateModbusExchange({
      slaveId: cfg.slaveId,
      funcCode: fc,
      address: addrParsed.value,
      singleValue: sendVal,
      faultMode,
      timeoutMs: cfg.timeoutMs,
      vfd: vfdRef.current,
      regMap: cfg.registers,
    });

    const entries: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [
      { kind: 'TX', text: bytesToHex(res.txFrame) },
    ];
    if (res.rxFrame) entries.push({ kind: 'RX', text: bytesToHex(res.rxFrame) });

    if (!res.ok) {
      entries.push({ kind: 'ERR', text: `Команда ${label}: ${res.error}` });
      pushLogs(entries);
      setDiag({ text: `Ошибка команды ${label}: ${res.error}`, tone: 'err' });
      return;
    }

    entries.push({
      kind: 'INFO',
      text: `Команда ${label} выполнена (FC 0x0${fc}, адрес 0x${addrParsed.value
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')}, значение 0x${sendVal.toString(16).toUpperCase().padStart(4, '0')}, ${res.latencyMs} мс)`,
    });
    pushLogs(entries);
    setDiag({ text: `Команда ${label} принята ЧРП (${res.latencyMs} мс).`, tone: 'ok' });
  };

  const handleWriteFrequency = () => {
    if (!connected) {
      setDiag({ text: 'COM-порт не подключен.', tone: 'err' });
      return;
    }
    const hz = Number(freqSetpointInput);
    if (Number.isNaN(hz) || hz < 0 || hz > 400) {
      setDiag({ text: 'Введите корректную частоту от 0 до 400 Гц.', tone: 'err' });
      return;
    }
    const addrParsed = parseUint16(cfg.registers.freqSetAddr);
    if (!addrParsed.ok) {
      setDiag({ text: `Адрес задания частоты: ${addrParsed.error}`, tone: 'err' });
      return;
    }
    const scaled = Math.round(hz * (cfg.registers.freqSetScale || 100));
    if (scaled < 0 || scaled > 65535) {
      setDiag({ text: `Масштабированное значение ${scaled} вне диапазона uint16 (0..65535).`, tone: 'err' });
      return;
    }

    const res = simulateModbusExchange({
      slaveId: cfg.slaveId,
      funcCode: 6,
      address: addrParsed.value,
      singleValue: scaled,
      faultMode,
      timeoutMs: cfg.timeoutMs,
      vfd: vfdRef.current,
      regMap: cfg.registers,
    });

    const entries: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [
      { kind: 'TX', text: bytesToHex(res.txFrame) },
    ];
    if (res.rxFrame) entries.push({ kind: 'RX', text: bytesToHex(res.rxFrame) });

    if (!res.ok) {
      entries.push({ kind: 'ERR', text: `Запись частоты: ${res.error}` });
      pushLogs(entries);
      setDiag({ text: `Ошибка записи частоты: ${res.error}`, tone: 'err' });
      return;
    }

    entries.push({
      kind: 'INFO',
      text: `Задана частота ${hz.toFixed(2)} Гц (регистр 0x${addrParsed.value
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')} = ${scaled} / 0x${scaled.toString(16).toUpperCase().padStart(4, '0')}, ${res.latencyMs} мс)`,
    });
    pushLogs(entries);
    setDiag({ text: `Задана частота ${hz.toFixed(2)} Гц (raw=${scaled}, ${res.latencyMs} мс).`, tone: 'ok' });
  };

  const handleRawFuncChange = (fc: 3 | 4 | 6 | 16) => {
    setRawFunc(fc);
    if (fc === 3 || fc === 4) setRawValue('1');
    else if (fc === 6) setRawValue('0x0001');
    else setRawValue('0x0001, 2500');
  };

  const handleSendRaw = () => {
    if (!connected) {
      setRawResult({ text: 'COM-порт не подключен.', isErr: true });
      return;
    }
    const addrParsed = parseUint16(rawAddr);
    if (!addrParsed.ok) {
      setRawResult({ text: `Адрес: ${addrParsed.error}`, isErr: true });
      return;
    }

    let quantity: number | undefined;
    let singleValue: number | undefined;
    let multiValues: number[] | undefined;

    if (rawFunc === 3 || rawFunc === 4) {
      const q = parseUint16(rawValue);
      if (!q.ok || q.value < 1 || q.value > 125) {
        setRawResult({ text: 'Количество регистров должно быть от 1 до 125.', isErr: true });
        return;
      }
      quantity = q.value;
    } else if (rawFunc === 6) {
      const v = parseUint16(rawValue);
      if (!v.ok) {
        setRawResult({ text: `Значение: ${v.error}`, isErr: true });
        return;
      }
      singleValue = v.value;
    } else {
      const tokens = rawValue
        .split(/[\s,;]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      if (tokens.length === 0 || tokens.length > 123) {
        setRawResult({ text: 'Укажите от 1 до 123 значений через запятую или пробел.', isErr: true });
        return;
      }
      multiValues = [];
      for (let i = 0; i < tokens.length; i++) {
        const parsed = parseUint16(tokens[i]);
        if (!parsed.ok) {
          setRawResult({ text: `Элемент #${i + 1}: ${parsed.error}`, isErr: true });
          return;
        }
        multiValues.push(parsed.value);
      }
    }

    const res = simulateModbusExchange({
      slaveId: cfg.slaveId,
      funcCode: rawFunc,
      address: addrParsed.value,
      quantity,
      singleValue,
      multiValues,
      faultMode,
      timeoutMs: cfg.timeoutMs,
      vfd: vfdRef.current,
      regMap: cfg.registers,
    });

    const entries: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [
      { kind: 'TX', text: bytesToHex(res.txFrame) },
    ];
    if (res.rxFrame) entries.push({ kind: 'RX', text: bytesToHex(res.rxFrame) });

    if (!res.ok) {
      entries.push({ kind: 'ERR', text: `Ручной запрос FC ${String(rawFunc).padStart(2, '0')}: ${res.error}` });
      pushLogs(entries);
      setRawResult({ text: res.error ?? 'Ошибка обмена', isErr: true });
      return;
    }

    let summary = '';
    if (rawFunc === 3 || rawFunc === 4) {
      summary = (res.values ?? [])
        .map(
          (val, idx) =>
            `[0x${(addrParsed.value + idx).toString(16).toUpperCase().padStart(4, '0')}]=${val} (0x${val
              .toString(16)
              .toUpperCase()
              .padStart(4, '0')})`
        )
        .join(', ');
    } else if (rawFunc === 6) {
      const v = singleValue ?? 0;
      summary = `Записано [0x${addrParsed.value.toString(16).toUpperCase().padStart(4, '0')}] = ${v} (0x${v
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')})`;
    } else {
      summary = `Записано ${multiValues?.length ?? 0} рег. начиная с 0x${addrParsed.value
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')}`;
    }

    entries.push({
      kind: 'INFO',
      text: `Ручной запрос FC ${String(rawFunc).padStart(2, '0')} ОК (${res.latencyMs} мс): ${summary}`,
    });
    pushLogs(entries);
    setRawResult({ text: `Ответ (${res.latencyMs} мс): ${summary}`, isErr: false });
  };

  const handleCopyLog = async () => {
    const text = logs
      .map((l) => {
        const prefix = l.kind === 'TX' ? 'TX -> ' : l.kind === 'RX' ? 'RX <- ' : l.kind === 'ERR' ? 'ERR ! ' : 'INF : ';
        return `[${l.timestamp}] ${prefix}${l.text}`;
      })
      .join('\n');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedLog(true);
    window.setTimeout(() => setCopiedLog(false), 1400);
  };

  const handleResetRegisters = () => {
    setCfg((prev) => ({
      ...prev,
      registers: { ...DEFAULT_CONFIG.registers },
    }));
    setDiag({
      text: 'Восстановлена стандартная карта регистров ONI A650 (нажмите «Сохранить в config.json»).',
      tone: 'idle',
    });
  };

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-4 sm:px-6">
      {/* Панель симулятора линии RS-485 */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#1e2c40] bg-[#0e1521] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300">
          <span className="font-semibold text-slate-100">Окно HMI: ONI A650 Modbus Tester</span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className={`font-mono ${connected ? 'text-emerald-400' : 'text-slate-400'}`}>
            {connected
              ? `● Подключено: ${cfg.port} · ${cfg.baudRate} ${cfg.dataBits}${cfg.parity}${cfg.stopBits} · ID ${cfg.slaveId}`
              : '○ Порт отключен'}
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="font-mono text-slate-400">
            ЧРП: {vfdRunning ? 'РАБОТА (RUN)' : 'ОСТАНОВ (STOP)'}
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <label htmlFor="simFault" className="text-slate-400 whitespace-nowrap">
            Режим линии RS-485 (симулятор):
          </label>
          <select
            id="simFault"
            value={faultMode}
            onChange={(e) => setFaultMode(e.target.value as FaultMode)}
            className="rounded border border-[#2d405c] bg-[#090e17] px-2.5 py-1 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
          >
            <option value="normal">Нормальная связь</option>
            <option value="timeout">Имитация Timeout (обрыв линии)</option>
            <option value="crc">Имитация ошибки CRC (помехи)</option>
            <option value="exception_addr">Имитация Exception 0x02 (адрес)</option>
          </select>
        </div>
      </div>

      {/* Основная 2-колоночная компоновка HMI */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[340px_1fr]">
        {/* Левая колонка: Настройки COM и Карта регистров */}
        <aside className="flex flex-col gap-4">
          {/* Подключение RS-485 */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex items-center justify-between border-b border-[#1d2a3d] pb-2">
              <h2 className="text-sm font-semibold text-slate-100">Подключение RS-485</h2>
              <button
                type="button"
                onClick={handleRefreshPorts}
                className="inline-flex items-center gap-1.5 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1f2e45] whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Обновить порты
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs text-slate-400">COM-порт (список и ручной ввод)</label>
                <div className="flex gap-2">
                  <select
                    aria-label="Выбор COM-порта"
                    value={availablePorts.includes(cfg.port) ? cfg.port : ''}
                    onChange={(e) => {
                      if (e.target.value) setCfg((p) => ({ ...p, port: e.target.value }));
                    }}
                    className="flex-1 rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  >
                    <option value="">Выбрать...</option>
                    {availablePorts.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    aria-label="Ручной ввод COM-порта"
                    value={cfg.port}
                    onChange={(e) => setCfg((p) => ({ ...p, port: e.target.value }))}
                    placeholder="COM3"
                    className="w-24 rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="baudRate" className="mb-1 block text-xs text-slate-400">
                    Скорость (бод)
                  </label>
                  <select
                    id="baudRate"
                    value={cfg.baudRate}
                    onChange={(e) => setCfg((p) => ({ ...p, baudRate: Number(e.target.value) }))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  >
                    {[4800, 9600, 19200, 38400, 57600, 115200].map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="parity" className="mb-1 block text-xs text-slate-400">
                    Четность (Parity)
                  </label>
                  <select
                    id="parity"
                    value={cfg.parity}
                    onChange={(e) => setCfg((p) => ({ ...p, parity: e.target.value as 'N' | 'E' | 'O' }))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  >
                    <option value="N">None (N)</option>
                    <option value="E">Even (E)</option>
                    <option value="O">Odd (O)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="stopBits" className="mb-1 block text-xs text-slate-400">
                    Стоп-биты
                  </label>
                  <select
                    id="stopBits"
                    value={cfg.stopBits}
                    onChange={(e) => setCfg((p) => ({ ...p, stopBits: Number(e.target.value) as 1 | 2 }))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  >
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="dataBits" className="mb-1 block text-xs text-slate-400">
                    Биты данных
                  </label>
                  <select
                    id="dataBits"
                    value={cfg.dataBits}
                    onChange={(e) => setCfg((p) => ({ ...p, dataBits: Number(e.target.value) }))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  >
                    <option value={8}>8</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="slaveId" className="mb-1 block text-xs text-slate-400">
                    Slave ID
                  </label>
                  <input
                    id="slaveId"
                    type="number"
                    min={1}
                    max={247}
                    value={cfg.slaveId}
                    onChange={(e) =>
                      setCfg((p) => ({
                        ...p,
                        slaveId: Math.max(1, Math.min(247, Number(e.target.value) || 1)),
                      }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="timeoutMs" className="mb-1 block text-xs text-slate-400">
                  Таймаут ответа (мс)
                </label>
                <input
                  id="timeoutMs"
                  type="number"
                  min={50}
                  max={10000}
                  step={50}
                  value={cfg.timeoutMs}
                  onChange={(e) =>
                    setCfg((p) => ({ ...p, timeoutMs: Math.max(50, Number(e.target.value) || 500) }))
                  }
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={handleToggleConnect}
                className={`flex w-full items-center justify-center gap-2 rounded-md border px-4 py-2.5 text-sm font-semibold transition-colors ${
                  connected
                    ? 'border-red-900 bg-red-950/60 text-red-200 hover:bg-red-950'
                    : 'border-cyan-500 bg-cyan-600 text-slate-950 hover:bg-cyan-500'
                }`}
              >
                {connected ? <Unplug className="h-4 w-4" /> : <Plug className="h-4 w-4" />}
                {connected ? 'Отключиться' : 'Подключиться'}
              </button>
            </div>
          </section>

          {/* Редактируемая карта регистров */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex items-center justify-between border-b border-[#1d2a3d] pb-2">
              <h2 className="text-sm font-semibold text-slate-100">Карта регистров (HEX / DEC)</h2>
              <button
                type="button"
                onClick={handleResetRegisters}
                className="inline-flex items-center gap-1 rounded border border-[#2a3c57] bg-[#172233] px-2 py-1 text-xs text-slate-300 transition-colors hover:bg-[#1f2e45] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3 w-3" />
                Сброс
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="cmdFunc" className="mb-1 block text-xs text-slate-400">
                  Регистр Пуск / Стоп — функция
                </label>
                <select
                  id="cmdFunc"
                  value={cfg.registers.cmdFunc}
                  onChange={(e) =>
                    setCfg((p) => ({
                      ...p,
                      registers: { ...p.registers, cmdFunc: e.target.value as '06' | '05' },
                    }))
                  }
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                >
                  <option value="06">FC 0x06 (Write Single Register)</option>
                  <option value="05">FC 0x05 (Write Single Coil)</option>
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="cmdAddr" className="mb-1 block text-xs text-slate-400">
                    Адрес
                  </label>
                  <input
                    id="cmdAddr"
                    type="text"
                    value={cfg.registers.cmdAddr}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, registers: { ...p.registers, cmdAddr: e.target.value } }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="cmdStartVal" className="mb-1 block text-xs text-slate-400">
                    ПУСК
                  </label>
                  <input
                    id="cmdStartVal"
                    type="text"
                    value={cfg.registers.cmdStartVal}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, registers: { ...p.registers, cmdStartVal: e.target.value } }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="cmdStopVal" className="mb-1 block text-xs text-slate-400">
                    СТОП
                  </label>
                  <input
                    id="cmdStopVal"
                    type="text"
                    value={cfg.registers.cmdStopVal}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, registers: { ...p.registers, cmdStopVal: e.target.value } }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="border-t border-dashed border-[#1e2c40] pt-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="freqSetAddr" className="mb-1 block text-xs text-slate-400">
                      Задание частоты (FC06)
                    </label>
                    <input
                      id="freqSetAddr"
                      type="text"
                      value={cfg.registers.freqSetAddr}
                      onChange={(e) =>
                        setCfg((p) => ({ ...p, registers: { ...p.registers, freqSetAddr: e.target.value } }))
                      }
                      className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="freqSetScale" className="mb-1 block text-xs text-slate-400">
                      Множитель
                    </label>
                    <input
                      id="freqSetScale"
                      type="number"
                      min={1}
                      value={cfg.registers.freqSetScale}
                      onChange={(e) =>
                        setCfg((p) => ({
                          ...p,
                          registers: { ...p.registers, freqSetScale: Number(e.target.value) || 100 },
                        }))
                      }
                      className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="border-t border-dashed border-[#1e2c40] pt-3 space-y-2.5">
                <div>
                  <label htmlFor="freqReadFunc" className="mb-1 block text-xs text-slate-400">
                    Чтение текущей частоты — функция
                  </label>
                  <select
                    id="freqReadFunc"
                    value={cfg.registers.freqReadFunc}
                    onChange={(e) =>
                      setCfg((p) => ({
                        ...p,
                        registers: { ...p.registers, freqReadFunc: e.target.value as '03' | '04' },
                      }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  >
                    <option value="03">FC 0x03 (Read Holding Registers)</option>
                    <option value="04">FC 0x04 (Read Input Registers)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="freqReadAddr" className="mb-1 block text-xs text-slate-400">
                      Адрес частоты
                    </label>
                    <input
                      id="freqReadAddr"
                      type="text"
                      value={cfg.registers.freqReadAddr}
                      onChange={(e) =>
                        setCfg((p) => ({ ...p, registers: { ...p.registers, freqReadAddr: e.target.value } }))
                      }
                      className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="freqReadScale" className="mb-1 block text-xs text-slate-400">
                      Делитель
                    </label>
                    <input
                      id="freqReadScale"
                      type="number"
                      min={1}
                      value={cfg.registers.freqReadScale}
                      onChange={(e) =>
                        setCfg((p) => ({
                          ...p,
                          registers: { ...p.registers, freqReadScale: Number(e.target.value) || 100 },
                        }))
                      }
                      className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="border-t border-dashed border-[#1e2c40] pt-3 space-y-2.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="statusReadFunc" className="mb-1 block text-xs text-slate-400">
                      Статус ЧРП — функция
                    </label>
                    <select
                      id="statusReadFunc"
                      value={cfg.registers.statusReadFunc}
                      onChange={(e) =>
                        setCfg((p) => ({
                          ...p,
                          registers: { ...p.registers, statusReadFunc: e.target.value as '03' | '04' },
                        }))
                      }
                      className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                    >
                      <option value="03">FC 0x03 (Holding)</option>
                      <option value="04">FC 0x04 (Input)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="statusReadAddr" className="mb-1 block text-xs text-slate-400">
                      Адрес статуса
                    </label>
                    <input
                      id="statusReadAddr"
                      type="text"
                      value={cfg.registers.statusReadAddr}
                      onChange={(e) =>
                        setCfg((p) => ({ ...p, registers: { ...p.registers, statusReadAddr: e.target.value } }))
                      }
                      className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => saveConfig(cfg, true)}
                className="flex w-full items-center justify-center gap-2 rounded-md border border-[#2a3c57] bg-[#172233] px-3 py-2 text-xs font-semibold text-slate-100 transition-colors hover:bg-[#1f2e45]"
              >
                <Save className="h-3.5 w-3.5" />
                Сохранить в config.json
              </button>
              <p className="text-[11px] leading-relaxed text-slate-500">
                По умолчанию (ONI A650): Пуск/Стоп <span className="font-mono text-slate-400">0x2000</span>, Уставка{' '}
                <span className="font-mono text-slate-400">0x2001</span>, Статус{' '}
                <span className="font-mono text-slate-400">0x2100</span>, Частота{' '}
                <span className="font-mono text-slate-400">0x3000</span> (в ПЛК: 0x42000..0x43000). Допустим HEX/DEC.
              </p>
            </div>
          </section>
        </aside>

        {/* Правая область: Основной HMI, Ручной запрос, Сниффер */}
        <div className="flex flex-col gap-4 min-w-0">
          {/* Основная панель управления ЧРП */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a3d] pb-2.5">
              <h2 className="text-sm font-semibold text-slate-100">Управление и диагностика ЧРП ONI A650</h2>
              <button
                type="button"
                onClick={() => executeReadFrequency('test')}
                className="inline-flex items-center gap-2 rounded-md border border-cyan-500/80 bg-cyan-600 px-4 py-1.5 text-xs font-bold tracking-wide text-slate-950 transition-colors hover:bg-cyan-500 whitespace-nowrap shrink-0"
              >
                <Activity className="h-4 w-4" />
                ПРОВЕРКА СВЯЗИ
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.15fr_1fr]">
              {/* Цифровое табло текущей частоты */}
              <div className="flex flex-col justify-between rounded-md border border-[#24364f] bg-[#070b12] p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-400">Текущая частота</span>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200 select-none">
                    <input
                      type="checkbox"
                      checked={autoPoll}
                      onChange={(e) => setAutoPoll(e.target.checked)}
                      className="h-4 w-4 rounded accent-cyan-400"
                    />
                    <span>Автоопрос (1 сек)</span>
                  </label>
                </div>

                <div className="my-3 flex items-baseline gap-2">
                  <span className="font-mono text-5xl font-bold tracking-tight tabular-nums text-cyan-400">
                    {currentFreq === null ? '--.--' : currentFreq.toFixed(2)}
                  </span>
                  <span className="font-mono text-lg font-medium text-cyan-200/70">Гц</span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="font-mono text-xs tabular-nums text-slate-400">
                    {rawFreqReg === null
                      ? 'Регистр: —'
                      : `Регистр ${cfg.registers.freqReadAddr}: ${rawFreqReg} (0x${rawFreqReg
                          .toString(16)
                          .toUpperCase()
                          .padStart(4, '0')})`}
                  </span>
                  <button
                    type="button"
                    onClick={() => executeReadFrequency('read')}
                    className="rounded border border-[#2c405c] bg-[#162233] px-3 py-1.5 text-xs font-semibold text-slate-100 transition-colors hover:bg-[#1f3047] whitespace-nowrap shrink-0"
                  >
                    СЧИТАТЬ ЧАСТОТУ
                  </button>
                </div>

                {/* Строка регистра статуса ЧРП (по умолчанию 0x2100) */}
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#1b293d] pt-2.5">
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <span className="text-slate-400">Статус ({cfg.registers.statusReadAddr}):</span>
                    {statusRegVal === null ? (
                      <span className="text-slate-500">—</span>
                    ) : (
                      (() => {
                        const st = decodeVfdStatus(statusRegVal);
                        const cls =
                          st.tone === 'run'
                            ? 'text-emerald-400'
                            : st.tone === 'fault'
                            ? 'text-red-400'
                            : 'text-slate-200';
                        return (
                          <span className={`font-semibold ${cls}`}>
                            {st.label}{' '}
                            <span className="font-normal text-slate-500">
                              (0x{statusRegVal.toString(16).toUpperCase().padStart(4, '0')})
                            </span>
                          </span>
                        );
                      })()
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleReadStatus}
                    className="rounded border border-[#2c405c] bg-[#131d2c] px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition-colors hover:bg-[#1d2d44] whitespace-nowrap shrink-0"
                  >
                    Считать статус
                  </button>
                </div>
              </div>

              {/* Кнопки СТАРТ / СТОП и Задание частоты */}
              <div className="flex flex-col justify-between gap-3">
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => handleCommand('start')}
                    className="rounded-md border border-emerald-400/70 bg-emerald-600 px-4 py-4 text-lg font-bold tracking-wider text-white transition-colors hover:bg-emerald-500 active:translate-y-px"
                  >
                    СТАРТ
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCommand('stop')}
                    className="rounded-md border border-red-400/70 bg-red-600 px-4 py-4 text-lg font-bold tracking-wider text-white transition-colors hover:bg-red-500 active:translate-y-px"
                  >
                    СТОП
                  </button>
                </div>

                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <label htmlFor="freqSetpoint" className="mb-1 block text-xs text-slate-400">
                      Задание частоты (Гц, шаг 0.1)
                    </label>
                    <input
                      id="freqSetpoint"
                      type="number"
                      min={0}
                      max={400}
                      step={0.1}
                      value={freqSetpointInput}
                      onChange={(e) => setFreqSetpointInput(e.target.value)}
                      className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-3 py-2 font-mono text-base font-semibold tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleWriteFrequency}
                    className="rounded-md border border-cyan-500/70 bg-cyan-600 px-4 py-2.5 text-xs font-bold tracking-wide text-slate-950 transition-colors hover:bg-cyan-500 whitespace-nowrap shrink-0"
                  >
                    ЗАПИСАТЬ ЧАСТОТУ
                  </button>
                </div>
              </div>
            </div>

            {/* Строка диагностики связи */}
            <div
              className={`mt-3 rounded border px-3 py-2 font-mono text-xs ${
                diag.tone === 'ok'
                  ? 'border-emerald-900 bg-emerald-950/40 text-emerald-300'
                  : diag.tone === 'err'
                  ? 'border-red-900 bg-red-950/50 text-red-300'
                  : 'border-[#1e2c40] bg-[#090e17] text-slate-300'
              }`}
            >
              {diag.text}
            </div>
          </section>

          {/* Ручной запрос Modbus RTU */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 border-b border-[#1d2a3d] pb-2">
              <h2 className="text-sm font-semibold text-slate-100">Ручной запрос Modbus RTU (Отладка)</h2>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[190px_135px_1fr_auto] sm:items-end">
              <div>
                <label htmlFor="rawFunc" className="mb-1 block text-xs text-slate-400">
                  Функция
                </label>
                <select
                  id="rawFunc"
                  value={rawFunc}
                  onChange={(e) => handleRawFuncChange(Number(e.target.value) as 3 | 4 | 6 | 16)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                >
                  <option value={3}>FC 03 — Read Holding</option>
                  <option value={4}>FC 04 — Read Input</option>
                  <option value={6}>FC 06 — Write Single Reg</option>
                  <option value={16}>FC 16 — Write Multi Regs</option>
                </select>
              </div>

              <div>
                <label htmlFor="rawAddr" className="mb-1 block text-xs text-slate-400">
                  Адрес (HEX / DEC)
                </label>
                <input
                  id="rawAddr"
                  type="text"
                  value={rawAddr}
                  onChange={(e) => setRawAddr(e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="rawVal" className="mb-1 block text-xs text-slate-400">
                  {rawFunc === 3 || rawFunc === 4
                    ? 'Количество регистров (1..125)'
                    : rawFunc === 6
                    ? 'Значение регистра (HEX / DEC)'
                    : 'Значения через запятую (HEX / DEC)'}
                </label>
                <input
                  id="rawVal"
                  type="text"
                  value={rawValue}
                  onChange={(e) => setRawValue(e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={handleSendRaw}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-cyan-500/70 bg-cyan-600 px-4 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-500 whitespace-nowrap shrink-0"
              >
                <Send className="h-3.5 w-3.5" />
                Отправить
              </button>
            </div>

            {rawResult && (
              <div
                className={`mt-2.5 font-mono text-xs ${
                  rawResult.isErr ? 'text-red-400' : 'text-sky-300'
                }`}
              >
                {rawResult.text}
              </div>
            )}
          </section>

          {/* Консоль / Сниффер пакетов */}
          <section className="flex flex-col rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a3d] pb-2">
              <h2 className="text-sm font-semibold text-slate-100">Консоль пакетов Modbus RTU (HEX Sniffer)</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyLog}
                  className="inline-flex items-center gap-1.5 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1f2e45] whitespace-nowrap shrink-0"
                >
                  {copiedLog ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedLog ? 'Скопировано' : 'Копировать лог'}
                </button>
                <button
                  type="button"
                  onClick={onClearLogs}
                  className="inline-flex items-center gap-1.5 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1f2e45] whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Очистить лог
                </button>
              </div>
            </div>

            <div
              ref={logBoxRef}
              className="h-60 overflow-y-auto rounded border border-[#1b2739] bg-[#06090f] p-3 font-mono text-xs leading-relaxed"
            >
              {logs.length === 0 ? (
                <div className="text-slate-500">Лог пуст. Выполните любой запрос Modbus RTU.</div>
              ) : (
                logs.map((entry) => {
                  const prefix =
                    entry.kind === 'TX'
                      ? 'TX -> '
                      : entry.kind === 'RX'
                      ? 'RX <- '
                      : entry.kind === 'ERR'
                      ? 'ERR ! '
                      : 'INF : ';
                  const colorCls =
                    entry.kind === 'TX'
                      ? 'text-sky-400'
                      : entry.kind === 'RX'
                      ? 'text-emerald-400'
                      : entry.kind === 'ERR'
                      ? 'rounded bg-red-950/60 px-1.5 py-0.5 text-red-400'
                      : 'text-slate-300';
                  return (
                    <div key={entry.id} className="break-all whitespace-pre-wrap">
                      <span className="text-slate-500">[{entry.timestamp}] </span>
                      <span className={colorCls}>
                        {prefix}
                        {entry.text}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
