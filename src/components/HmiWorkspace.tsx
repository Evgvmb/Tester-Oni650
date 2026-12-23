import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Download,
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
  FaultMode,
  SnifferEntry,
  VFD_PROFILES,
  VfdProfileId,
  VirtualVfdState,
  bytesToHex,
  decodeVfdFault,
  decodeVfdStatus,
  parseUint16,
  simulateModbusExchange,
} from '../lib/modbusSim';
import { FrequencyDial } from './FrequencyDial';
import { LiveVfdVisual } from './LiveVfdVisual';
import { TrendChart, TrendSample } from './TrendChart';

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
  const [statusRegVal, setStatusRegVal] = useState<number | null>(0x0000);
  const [faultRegVal, setFaultRegVal] = useState<number | null>(0x0000);

  const [currentA, setCurrentA] = useState<{ val: number; raw: number } | null>({ val: 0, raw: 0 });
  const [voltageV, setVoltageV] = useState<{ val: number; raw: number } | null>({ val: 0, raw: 0 });
  const [dcBusV, setDcBusV] = useState<{ val: number; raw: number } | null>({ val: 538.4, raw: 5384 });
  const [rpmVal, setRpmVal] = useState<{ val: number; raw: number } | null>({ val: 0, raw: 0 });

  const [setpointHz, setSetpointHz] = useState<number>(25.0);
  const [freqSetpointInput, setFreqSetpointInput] = useState('25.00');
  const [liveDialApply, setLiveDialApply] = useState(false);

  const [autoPoll, setAutoPoll] = useState(false);
  const [pollIntervalMs, setPollIntervalMs] = useState<250 | 500 | 1000>(1000);
  const [trendPoints, setTrendPoints] = useState<TrendSample[]>([]);

  const [rawFunc, setRawFunc] = useState<3 | 4 | 6 | 16>(3);
  const [rawAddr, setRawAddr] = useState('0x3000');
  const [rawValue, setRawValue] = useState('1');
  const [rawResult, setRawResult] = useState<{ text: string; isErr: boolean } | null>(null);
  const [copiedLog, setCopiedLog] = useState(false);

  const logBoxRef = useRef<HTMLDivElement | null>(null);
  const dialDebounceRef = useRef<number | null>(null);
  const pushLogs = onPushLogs;
  const saveConfig = onSaveConfig;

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

  const executeReadTelemetry = useCallback(
    (mode: 'test' | 'read' | 'poll') => {
      if (!connected) {
        setDiag({ text: 'COM-порт не подключен. Нажмите «Подключиться».', tone: 'err' });
        return;
      }
      const reg = cfg.registers;
      const addrParsed = parseUint16(reg.freqReadAddr);
      if (!addrParsed.ok) {
        setDiag({ text: `Адрес чтения частоты: ${addrParsed.error}`, tone: 'err' });
        return;
      }

      const fc: 3 | 4 = reg.freqReadFunc === '04' ? 4 : 3;
      const entries: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [];

      const readOne = (rAddrStr: string, rFc: 3 | 4) => {
        const parsed = parseUint16(rAddrStr);
        if (!parsed.ok) return null;
        const r = simulateModbusExchange({
          slaveId: cfg.slaveId,
          funcCode: rFc,
          address: parsed.value,
          quantity: 1,
          faultMode,
          timeoutMs: cfg.timeoutMs,
          vfd: vfdRef.current,
          regMap: reg,
        });
        entries.push({ kind: 'TX', text: bytesToHex(r.txFrame) });
        if (r.rxFrame) entries.push({ kind: 'RX', text: bytesToHex(r.rxFrame) });
        return r;
      };

      const freqRes = readOne(reg.freqReadAddr, fc);
      if (!freqRes || !freqRes.ok) {
        entries.push({ kind: 'ERR', text: freqRes?.error ?? 'Ошибка обмена' });
        pushLogs(entries);
        setDiag({ text: freqRes?.error ?? 'Ошибка связи', tone: 'err' });
        return;
      }

      const rawVal = freqRes.values?.[0] ?? 0;
      const freq = rawVal / (reg.freqReadScale || 100);
      setCurrentFreq(freq);
      setRawFreqReg(rawVal);

      let measuredCurr: number | null = null;
      const currRes = readOne(reg.currReadAddr, fc);
      if (currRes?.ok) {
        const raw = currRes.values?.[0] ?? 0;
        const val = raw / (reg.currReadScale || 10);
        measuredCurr = val;
        setCurrentA({ val, raw });
      }
      const voltRes = readOne(reg.voltReadAddr, fc);
      if (voltRes?.ok) {
        const raw = voltRes.values?.[0] ?? 0;
        setVoltageV({ val: raw / (reg.voltReadScale || 1), raw });
      }
      const dcRes = readOne(reg.dcBusReadAddr, fc);
      if (dcRes?.ok) {
        const raw = dcRes.values?.[0] ?? 0;
        setDcBusV({ val: raw / (reg.dcBusReadScale || 10), raw });
      }
      const rpmRes = readOne(reg.rpmReadAddr, fc);
      if (rpmRes?.ok) {
        const raw = rpmRes.values?.[0] ?? 0;
        setRpmVal({ val: raw / (reg.rpmReadScale || 1), raw });
      }

      let statusSummary = '';
      const statusFc: 3 | 4 = reg.statusReadFunc === '04' ? 4 : 3;
      const sRes = readOne(reg.statusReadAddr, statusFc);
      if (sRes?.ok) {
        const sVal = sRes.values?.[0] ?? 0;
        setStatusRegVal(sVal);
        statusSummary = `, статус: ${decodeVfdStatus(sVal).label}`;
      }

      const faultFc: 3 | 4 = reg.faultReadFunc === '04' ? 4 : 3;
      const fRes = readOne(reg.faultReadAddr, faultFc);
      if (fRes?.ok) {
        setFaultRegVal(fRes.values?.[0] ?? 0);
      }

      pushLogs(entries);
      setTrendPoints((prev) => {
        const next = [...prev, { freq, curr: measuredCurr }];
        return next.length > 120 ? next.slice(-120) : next;
      });

      if (mode === 'test') {
        setDiag({
          text: `Связь ОК (время: ${freqRes.latencyMs} мс, частота: ${freq.toFixed(2)} Гц${statusSummary})`,
          tone: 'ok',
        });
      } else if (mode === 'read') {
        setDiag({
          text: `Телеметрия считана: ${freq.toFixed(2)} Гц${statusSummary} (ответ ${freqRes.latencyMs} мс)`,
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
    const reg = cfg.registers;
    const addrParsed = parseUint16(reg.statusReadAddr);
    if (!addrParsed.ok) {
      setDiag({ text: `Адрес статуса ЧРП: ${addrParsed.error}`, tone: 'err' });
      return;
    }
    const fc: 3 | 4 = reg.statusReadFunc === '04' ? 4 : 3;
    const res = simulateModbusExchange({
      slaveId: cfg.slaveId,
      funcCode: fc,
      address: addrParsed.value,
      quantity: 1,
      faultMode,
      timeoutMs: cfg.timeoutMs,
      vfd: vfdRef.current,
      regMap: reg,
    });

    const entries: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [{ kind: 'TX', text: bytesToHex(res.txFrame) }];
    if (res.rxFrame) entries.push({ kind: 'RX', text: bytesToHex(res.rxFrame) });

    if (!res.ok) {
      entries.push({ kind: 'ERR', text: `Чтение статуса: ${res.error ?? 'Ошибка обмена'}` });
      pushLogs(entries);
      setDiag({ text: `Ошибка чтения статуса: ${res.error ?? 'нет ответа'}`, tone: 'err' });
      return;
    }

    const sVal = res.values?.[0] ?? 0;
    const decoded = decodeVfdStatus(sVal);
    setStatusRegVal(sVal);

    let faultLabel = '';
    const fAddr = parseUint16(reg.faultReadAddr);
    if (fAddr.ok) {
      const fRes = simulateModbusExchange({
        slaveId: cfg.slaveId,
        funcCode: reg.faultReadFunc === '04' ? 4 : 3,
        address: fAddr.value,
        quantity: 1,
        faultMode,
        timeoutMs: cfg.timeoutMs,
        vfd: vfdRef.current,
        regMap: reg,
      });
      entries.push({ kind: 'TX', text: bytesToHex(fRes.txFrame) });
      if (fRes.rxFrame) entries.push({ kind: 'RX', text: bytesToHex(fRes.rxFrame) });
      if (fRes.ok) {
        const fVal = fRes.values?.[0] ?? 0;
        setFaultRegVal(fVal);
        faultLabel = `, авария: ${decodeVfdFault(fVal)}`;
      }
    }

    pushLogs(entries);
    setDiag({
      text: `Статус (${reg.statusReadAddr}): ${decoded.label} (0x${sVal
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')})${faultLabel} (${res.latencyMs} мс)`,
      tone: decoded.tone === 'fault' ? 'err' : 'ok',
    });
  }, [cfg, connected, faultMode, pushLogs, setDiag, vfdRef]);

  useEffect(() => {
    if (!autoPoll || !connected) return;
    executeReadTelemetry('poll');
    const id = window.setInterval(() => {
      executeReadTelemetry('poll');
    }, pollIntervalMs);
    return () => window.clearInterval(id);
  }, [autoPoll, connected, pollIntervalMs, executeReadTelemetry]);

  const handleCommand = (action: 'start' | 'reverse' | 'stop' | 'coast' | 'reset') => {
    if (!connected) {
      setDiag({ text: 'COM-порт не подключен.', tone: 'err' });
      return;
    }
    const addrParsed = parseUint16(cfg.registers.cmdAddr);
    if (!addrParsed.ok) {
      setDiag({ text: `Адрес команды: ${addrParsed.error}`, tone: 'err' });
      return;
    }
    const mapAction: Record<typeof action, { raw: string; label: string }> = {
      start: { raw: cfg.registers.cmdStartVal, label: 'ПУСК ВПЕРЁД' },
      reverse: { raw: cfg.registers.cmdRevVal, label: 'РЕВЕРС (НАЗАД)' },
      stop: { raw: cfg.registers.cmdStopVal, label: 'СТОП' },
      coast: { raw: cfg.registers.cmdCoastVal, label: 'ОСТАНОВ ВЫБЕГОМ' },
      reset: { raw: cfg.registers.cmdResetVal, label: 'СБРОС АВАРИИ' },
    };
    const { raw, label } = mapAction[action];
    const valParsed = parseUint16(raw);
    if (!valParsed.ok) {
      setDiag({ text: `Значение команды ${label}: ${valParsed.error}`, tone: 'err' });
      return;
    }

    const fc: 5 | 6 = cfg.registers.cmdFunc === '05' ? 5 : 6;
    const sendVal = fc === 5 ? (valParsed.value !== 0 ? 0xff00 : 0x0000) : valParsed.value;

    const res = simulateModbusExchange({
      slaveId: cfg.slaveId,
      funcCode: fc,
      address: addrParsed.value,
      singleValue: sendVal,
      faultMode: action === 'reset' && faultMode === 'vfd_fault' ? 'normal' : faultMode,
      timeoutMs: cfg.timeoutMs,
      vfd: vfdRef.current,
      regMap: cfg.registers,
    });

    if (action === 'reset' && faultMode === 'vfd_fault') {
      setFaultMode('normal');
      vfdRef.current.faultCode = 0;
      setFaultRegVal(0);
    }

    const entries: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [{ kind: 'TX', text: bytesToHex(res.txFrame) }];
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

  const writeFrequencyHz = useCallback(
    (hz: number) => {
      if (!connected) {
        setDiag({ text: 'COM-порт не подключен.', tone: 'err' });
        return;
      }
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

      const entries: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [{ kind: 'TX', text: bytesToHex(res.txFrame) }];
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
    },
    [cfg, connected, faultMode, pushLogs, setDiag, vfdRef]
  );

  const handleDialOrSliderChange = (nextHz: number, triggerLive = true) => {
    const clamped = Math.max(0, Math.min(cfg.maxFreqHz || 50, Math.round(nextHz * 100) / 100));
    setSetpointHz(clamped);
    setFreqSetpointInput(clamped.toFixed(2));
    if (triggerLive && liveDialApply && connected) {
      if (dialDebounceRef.current) window.clearTimeout(dialDebounceRef.current);
      dialDebounceRef.current = window.setTimeout(() => {
        writeFrequencyHz(clamped);
      }, 180);
    }
  };

  const handleProfileChange = (profileId: VfdProfileId) => {
    if (profileId === 'custom') {
      setCfg((p) => ({ ...p, profile: 'custom' }));
      return;
    }
    const preset = VFD_PROFILES[profileId];
    setCfg((p) => ({
      ...p,
      profile: profileId,
      maxFreqHz: preset.maxFreqHz,
      registers: { ...preset.registers },
    }));
    setDiag({
      text: `Применён профиль ЧРП «${preset.name}». Нажмите «Сохранить в config.json» для закрепления.`,
      tone: 'idle',
    });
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

    const entries: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [{ kind: 'TX', text: bytesToHex(res.txFrame) }];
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

  const formatLogText = () =>
    logs
      .map((l) => {
        const prefix = l.kind === 'TX' ? 'TX -> ' : l.kind === 'RX' ? 'RX <- ' : l.kind === 'ERR' ? 'ERR ! ' : 'INF : ';
        return `[${l.timestamp}] ${prefix}${l.text}`;
      })
      .join('\n');

  const handleCopyLog = async () => {
    const text = formatLogText();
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

  const handleExportLog = () => {
    const text = formatLogText();
    if (!text) return;
    const blob = new Blob([text.replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `modbus-log-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-4 sm:px-6">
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
            onChange={(e) => {
              const next = e.target.value as FaultMode;
              setFaultMode(next);
              if (next === 'vfd_fault') {
                vfdRef.current.faultCode = 4;
                vfdRef.current.running = false;
                setFaultRegVal(4);
                setStatusRegVal(4);
              } else if (next === 'normal' && vfdRef.current.faultCode !== 0) {
                vfdRef.current.faultCode = 0;
                setFaultRegVal(0);
              }
            }}
            className="rounded border border-[#2d405c] bg-[#090e17] px-2.5 py-1 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
          >
            <option value="normal">Нормальная связь</option>
            <option value="vfd_fault">Имитация аварии ЧРП (OC1)</option>
            <option value="timeout">Имитация Timeout (обрыв линии)</option>
            <option value="crc">Имитация ошибки CRC (помехи)</option>
            <option value="exception_addr">Имитация Exception 0x02 (адрес)</option>
          </select>
        </div>
      </div>

      {/* Основная 2-колоночная компоновка HMI */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[335px_1fr]">
        {/* Левая колонка: Настройки COM и Карта регистров */}
        <aside className="flex flex-col gap-4">
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex items-center justify-between border-b border-[#1d2a3d] pb-2">
              <h2 className="text-sm font-semibold text-slate-100">Подключение RS-485</h2>
              <button
                type="button"
                onClick={handleRefreshPorts}
                className="inline-flex items-center gap-1.5 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1f2e45] whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Обновить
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
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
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
                    Четность
                  </label>
                  <select
                    id="parity"
                    value={cfg.parity}
                    onChange={(e) => setCfg((p) => ({ ...p, parity: e.target.value as 'N' | 'E' | 'O' }))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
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
                    Стоп-бит
                  </label>
                  <select
                    id="stopBits"
                    value={cfg.stopBits}
                    onChange={(e) => setCfg((p) => ({ ...p, stopBits: Number(e.target.value) as 1 | 2 }))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1.5 font-mono text-xs text-slate-100"
                  >
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="dataBits" className="mb-1 block text-xs text-slate-400">
                    Биты
                  </label>
                  <select
                    id="dataBits"
                    value={cfg.dataBits}
                    onChange={(e) => setCfg((p) => ({ ...p, dataBits: Number(e.target.value) }))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1.5 font-mono text-xs text-slate-100"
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
                      setCfg((p) => ({ ...p, slaveId: Math.max(1, Math.min(247, Number(e.target.value) || 1)) }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1.5 font-mono text-xs tabular-nums text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="timeoutMs" className="mb-1 block text-xs text-slate-400">
                    Таймаут (мс)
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
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="maxFreqHz" className="mb-1 block text-xs text-slate-400">
                    Макс. шкала (Гц)
                  </label>
                  <input
                    id="maxFreqHz"
                    type="number"
                    min={5}
                    max={400}
                    step={5}
                    value={cfg.maxFreqHz}
                    onChange={(e) =>
                      setCfg((p) => ({
                        ...p,
                        maxFreqHz: Math.max(5, Math.min(400, Number(e.target.value) || 50)),
                      }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100"
                  />
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200 select-none">
                <input
                  type="checkbox"
                  checked={cfg.stopOnClose}
                  onChange={(e) => setCfg((p) => ({ ...p, stopOnClose: e.target.checked }))}
                  className="h-4 w-4 rounded accent-cyan-400"
                />
                <span>Авто-СТОП при закрытии окна</span>
              </label>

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

          {/* Профиль и карта регистров */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex items-center justify-between border-b border-[#1d2a3d] pb-2">
              <h2 className="text-sm font-semibold text-slate-100">Профиль и карта регистров</h2>
              <button
                type="button"
                onClick={() => handleProfileChange('oni_a650')}
                className="inline-flex items-center gap-1 rounded border border-[#2a3c57] bg-[#172233] px-2 py-1 text-xs text-slate-300 hover:bg-[#1f2e45]"
              >
                <RotateCcw className="h-3 w-3" />
                Сброс
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="vfdProfile" className="mb-1 block text-xs text-slate-400">
                  Профиль модели ЧРП
                </label>
                <select
                  id="vfdProfile"
                  value={cfg.profile}
                  onChange={(e) => handleProfileChange(e.target.value as VfdProfileId)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                >
                  <option value="oni_a650">ONI A650 (по умолчанию)</option>
                  <option value="oni_a400">ONI A400</option>
                  <option value="delta_vfd">Delta VFD-M / E / MS300</option>
                  <option value="vesper_e2">Веспер E2-8300 / EI-7011</option>
                  <option value="custom">Пользовательский</option>
                </select>
              </div>

              <div>
                <label htmlFor="cmdFunc" className="mb-1 block text-xs text-slate-400">
                  Управление — функция
                </label>
                <select
                  id="cmdFunc"
                  value={cfg.registers.cmdFunc}
                  onChange={(e) =>
                    setCfg((p) => ({ ...p, registers: { ...p.registers, cmdFunc: e.target.value as '06' | '05' } }))
                  }
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                >
                  <option value="06">FC 0x06 (Write Single Register)</option>
                  <option value="05">FC 0x05 (Write Single Coil)</option>
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Адрес</label>
                  <input
                    value={cfg.registers.cmdAddr}
                    onChange={(e) => setCfg((p) => ({ ...p, registers: { ...p.registers, cmdAddr: e.target.value } }))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Пуск</label>
                  <input
                    value={cfg.registers.cmdStartVal}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, registers: { ...p.registers, cmdStartVal: e.target.value } }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Реверс</label>
                  <input
                    value={cfg.registers.cmdRevVal}
                    onChange={(e) => setCfg((p) => ({ ...p, registers: { ...p.registers, cmdRevVal: e.target.value } }))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Стоп</label>
                  <input
                    value={cfg.registers.cmdStopVal}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, registers: { ...p.registers, cmdStopVal: e.target.value } }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Выбег</label>
                  <input
                    value={cfg.registers.cmdCoastVal}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, registers: { ...p.registers, cmdCoastVal: e.target.value } }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Сброс ав.</label>
                  <input
                    value={cfg.registers.cmdResetVal}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, registers: { ...p.registers, cmdResetVal: e.target.value } }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
              </div>

              <div className="border-t border-dashed border-[#1e2c40] pt-2.5 grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Задание (FC06)</label>
                  <input
                    value={cfg.registers.freqSetAddr}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, registers: { ...p.registers, freqSetAddr: e.target.value } }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Множитель</label>
                  <input
                    type="number"
                    min={1}
                    value={cfg.registers.freqSetScale}
                    onChange={(e) =>
                      setCfg((p) => ({
                        ...p,
                        registers: { ...p.registers, freqSetScale: Number(e.target.value) || 100 },
                      }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Чтение</label>
                  <select
                    value={cfg.registers.freqReadFunc}
                    onChange={(e) =>
                      setCfg((p) => ({
                        ...p,
                        registers: { ...p.registers, freqReadFunc: e.target.value as '03' | '04' },
                      }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  >
                    <option value="03">FC 03</option>
                    <option value="04">FC 04</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Частота</label>
                  <input
                    value={cfg.registers.freqReadAddr}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, registers: { ...p.registers, freqReadAddr: e.target.value } }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Делитель</label>
                  <input
                    type="number"
                    min={1}
                    value={cfg.registers.freqReadScale}
                    onChange={(e) =>
                      setCfg((p) => ({
                        ...p,
                        registers: { ...p.registers, freqReadScale: Number(e.target.value) || 100 },
                      }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
              </div>

              <div className="border-t border-dashed border-[#1e2c40] pt-2.5 grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Функция</label>
                  <select
                    value={cfg.registers.statusReadFunc}
                    onChange={(e) =>
                      setCfg((p) => ({
                        ...p,
                        registers: {
                          ...p.registers,
                          statusReadFunc: e.target.value as '03' | '04',
                          faultReadFunc: e.target.value as '03' | '04',
                        },
                      }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  >
                    <option value="03">FC 03</option>
                    <option value="04">FC 04</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Статус</label>
                  <input
                    value={cfg.registers.statusReadAddr}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, registers: { ...p.registers, statusReadAddr: e.target.value } }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Авария</label>
                  <input
                    value={cfg.registers.faultReadAddr}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, registers: { ...p.registers, faultReadAddr: e.target.value } }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
              </div>

              <details className="rounded border border-[#1d2b40] bg-[#0b111c] px-2.5 py-2">
                <summary className="cursor-pointer text-xs font-semibold text-sky-300 select-none">
                  Регистры телеметрии (Ток / Напр. / DC / RPM)
                </summary>
                <div className="mt-2.5 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">Ток (адрес)</label>
                      <input
                        value={cfg.registers.currReadAddr}
                        onChange={(e) =>
                          setCfg((p) => ({ ...p, registers: { ...p.registers, currReadAddr: e.target.value } }))
                        }
                        className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">Делитель тока</label>
                      <input
                        type="number"
                        min={1}
                        value={cfg.registers.currReadScale}
                        onChange={(e) =>
                          setCfg((p) => ({
                            ...p,
                            registers: { ...p.registers, currReadScale: Number(e.target.value) || 10 },
                          }))
                        }
                        className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">Вых. напр.</label>
                      <input
                        value={cfg.registers.voltReadAddr}
                        onChange={(e) =>
                          setCfg((p) => ({ ...p, registers: { ...p.registers, voltReadAddr: e.target.value } }))
                        }
                        className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">Делитель напр.</label>
                      <input
                        type="number"
                        min={1}
                        value={cfg.registers.voltReadScale}
                        onChange={(e) =>
                          setCfg((p) => ({
                            ...p,
                            registers: { ...p.registers, voltReadScale: Number(e.target.value) || 1 },
                          }))
                        }
                        className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">Шина DC</label>
                      <input
                        value={cfg.registers.dcBusReadAddr}
                        onChange={(e) =>
                          setCfg((p) => ({ ...p, registers: { ...p.registers, dcBusReadAddr: e.target.value } }))
                        }
                        className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">Делитель DC</label>
                      <input
                        type="number"
                        min={1}
                        value={cfg.registers.dcBusReadScale}
                        onChange={(e) =>
                          setCfg((p) => ({
                            ...p,
                            registers: { ...p.registers, dcBusReadScale: Number(e.target.value) || 10 },
                          }))
                        }
                        className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">Обороты (RPM)</label>
                      <input
                        value={cfg.registers.rpmReadAddr}
                        onChange={(e) =>
                          setCfg((p) => ({ ...p, registers: { ...p.registers, rpmReadAddr: e.target.value } }))
                        }
                        className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">Делитель RPM</label>
                      <input
                        type="number"
                        min={1}
                        value={cfg.registers.rpmReadScale}
                        onChange={(e) =>
                          setCfg((p) => ({
                            ...p,
                            registers: { ...p.registers, rpmReadScale: Number(e.target.value) || 1 },
                          }))
                        }
                        className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                      />
                    </div>
                  </div>
                </div>
              </details>

              <button
                type="button"
                onClick={() => saveConfig(cfg, true)}
                className="flex w-full items-center justify-center gap-2 rounded-md border border-[#2a3c57] bg-[#172233] px-3 py-2 text-xs font-semibold text-slate-100 transition-colors hover:bg-[#1f2e45]"
              >
                <Save className="h-3.5 w-3.5" />
                Сохранить в config.json
              </button>
            </div>
          </section>
        </aside>

        {/* Правая область: Основной HMI, График, Ручной запрос, Сниффер */}
        <div className="flex flex-col gap-4 min-w-0">
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a3d] pb-2.5">
              <h2 className="text-sm font-semibold text-slate-100">Управление, телеметрия и тренд ЧРП</h2>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200 select-none">
                  <input
                    type="checkbox"
                    checked={autoPoll}
                    onChange={(e) => setAutoPoll(e.target.checked)}
                    className="h-4 w-4 rounded accent-cyan-400"
                  />
                  <span>Автоопрос</span>
                </label>
                <select
                  aria-label="Период автоопроса"
                  value={pollIntervalMs}
                  onChange={(e) => setPollIntervalMs(Number(e.target.value) as 250 | 500 | 1000)}
                  className="rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                >
                  <option value={250}>250 мс</option>
                  <option value={500}>500 мс</option>
                  <option value={1000}>1 сек</option>
                </select>
                <button
                  type="button"
                  onClick={() => executeReadTelemetry('test')}
                  className="inline-flex items-center gap-2 rounded-md border border-cyan-500/80 bg-cyan-600 px-3.5 py-1.5 text-xs font-bold tracking-wide text-slate-950 transition-colors hover:bg-cyan-500 whitespace-nowrap shrink-0"
                >
                  <Activity className="h-4 w-4" />
                  ПРОВЕРКА СВЯЗИ
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.08fr_1fr]">
              {/* Левая карточка: Частота, телеметрия, статус и авария */}
              <div className="flex flex-col justify-between gap-3 rounded-md border border-[#24364f] bg-[#070b12] p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <LiveVfdVisual
                      frequencyHz={currentFreq ?? 0}
                      maxFreqHz={cfg.maxFreqHz}
                      running={vfdRunning || statusRegVal === 1 || statusRegVal === 2}
                      reverse={statusRegVal === 2 || vfdRef.current.direction === 'rev'}
                      fault={(faultRegVal ?? 0) > 0 || statusRegVal === 4}
                      modelLabel={
                        cfg.profile === 'oni_a400'
                          ? 'A400'
                          : cfg.profile === 'delta_vfd'
                          ? 'VFD'
                          : cfg.profile === 'vesper_e2'
                          ? 'E2'
                          : 'A650'
                      }
                    />
                    <div>
                      <div className="text-xs text-slate-400">Текущая выходная частота</div>
                      <div className="mt-1 flex items-baseline gap-2">
                        <span className="font-mono text-4xl font-bold tracking-tight tabular-nums text-cyan-400">
                          {currentFreq === null ? '--.--' : currentFreq.toFixed(2)}
                        </span>
                        <span className="font-mono text-base font-medium text-cyan-200/70">Гц</span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                        {rawFreqReg === null
                          ? 'Регистр: —'
                          : `Регистр ${cfg.registers.freqReadAddr}: ${rawFreqReg} (0x${rawFreqReg
                              .toString(16)
                              .toUpperCase()
                              .padStart(4, '0')})`}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => executeReadTelemetry('read')}
                    className="rounded border border-[#2c405c] bg-[#162233] px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-[#1f3047] whitespace-nowrap self-start"
                  >
                    СЧИТАТЬ ВСЁ
                  </button>
                </div>

                {/* 4 карточки телеметрии */}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded border border-[#1d2b40] bg-[#0d1522] px-2.5 py-2">
                    <div className="text-[10px] text-slate-400">Выходной ток</div>
                    <div className="font-mono text-sm font-bold tabular-nums text-amber-400">
                      {currentA ? `${currentA.val.toFixed(1)} А` : '—'}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">
                      {currentA ? `${cfg.registers.currReadAddr}: ${currentA.raw}` : '—'}
                    </div>
                  </div>
                  <div className="rounded border border-[#1d2b40] bg-[#0d1522] px-2.5 py-2">
                    <div className="text-[10px] text-slate-400">Вых. напряж.</div>
                    <div className="font-mono text-sm font-bold tabular-nums text-sky-400">
                      {voltageV ? `${voltageV.val.toFixed(0)} В` : '—'}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">
                      {voltageV ? `${cfg.registers.voltReadAddr}: ${voltageV.raw}` : '—'}
                    </div>
                  </div>
                  <div className="rounded border border-[#1d2b40] bg-[#0d1522] px-2.5 py-2">
                    <div className="text-[10px] text-slate-400">Шина DC</div>
                    <div className="font-mono text-sm font-bold tabular-nums text-emerald-400">
                      {dcBusV ? `${dcBusV.val.toFixed(1)} В` : '—'}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">
                      {dcBusV ? `${cfg.registers.dcBusReadAddr}: ${dcBusV.raw}` : '—'}
                    </div>
                  </div>
                  <div className="rounded border border-[#1d2b40] bg-[#0d1522] px-2.5 py-2">
                    <div className="text-[10px] text-slate-400">Обороты</div>
                    <div className="font-mono text-sm font-bold tabular-nums text-slate-100">
                      {rpmVal ? `${rpmVal.val.toFixed(0)} об/м` : '—'}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">
                      {rpmVal ? `${cfg.registers.rpmReadAddr}: ${rpmVal.raw}` : '—'}
                    </div>
                  </div>
                </div>

                {/* Статус и авария */}
                <div className="space-y-1.5 border-t border-[#1b293d] pt-2.5 font-mono text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-slate-400">Статус ({cfg.registers.statusReadAddr}): </span>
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
                      className="rounded border border-[#2c405c] bg-[#131d2c] px-2.5 py-0.5 text-[11px] font-semibold text-slate-200 hover:bg-[#1d2d44]"
                    >
                      Статус
                    </button>
                  </div>
                  <div>
                    <span className="text-slate-400">Авария ({cfg.registers.faultReadAddr}): </span>
                    {faultRegVal === null ? (
                      <span className="text-slate-500">—</span>
                    ) : (
                      <span className={faultRegVal > 0 ? 'font-semibold text-red-400' : 'text-emerald-300'}>
                        {decodeVfdFault(faultRegVal)}{' '}
                        <span className="font-normal text-slate-500">
                          (0x{faultRegVal.toString(16).toUpperCase().padStart(4, '0')})
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Правая карточка: Команды + Колёсико частоты + Ползунок + Пресеты */}
              <div className="flex flex-col justify-between gap-3 rounded-md border border-[#1d2b40] bg-[#0b111c] p-3.5">
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleCommand('start')}
                      className="rounded-md border border-emerald-400/70 bg-emerald-600 px-2 py-2.5 text-xs font-bold tracking-wide text-white hover:bg-emerald-500 active:translate-y-px"
                    >
                      ПУСК ВПЕРЁД
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCommand('reverse')}
                      className="rounded-md border border-teal-400/70 bg-teal-600 px-2 py-2.5 text-xs font-bold tracking-wide text-white hover:bg-teal-500 active:translate-y-px"
                    >
                      РЕВЕРС
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCommand('stop')}
                      className="rounded-md border border-red-400/70 bg-red-600 px-2 py-2.5 text-xs font-bold tracking-wide text-white hover:bg-red-500 active:translate-y-px"
                    >
                      СТОП
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleCommand('coast')}
                      className="rounded border border-amber-600/80 bg-amber-950/60 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-900/60"
                    >
                      Останов выбегом
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCommand('reset')}
                      className="rounded border border-orange-500/80 bg-[#251b2f] px-3 py-1.5 text-xs font-semibold text-orange-300 hover:bg-[#332442]"
                    >
                      Сброс аварии
                    </button>
                  </div>
                </div>

                {/* Колёсико + ползунок + пресеты */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[152px_1fr] items-center">
                  <FrequencyDial
                    value={setpointHz}
                    maxHz={cfg.maxFreqHz}
                    onChange={(hz) => handleDialOrSliderChange(hz, true)}
                  />

                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="freqSlider" className="text-[11px] text-slate-400">
                        Частота (колёсико / ползунок)
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-sky-300 select-none">
                        <input
                          type="checkbox"
                          checked={liveDialApply}
                          onChange={(e) => setLiveDialApply(e.target.checked)}
                          className="h-3.5 w-3.5 rounded accent-cyan-400"
                        />
                        <span>Сразу в ЧРП</span>
                      </label>
                    </div>

                    <input
                      id="freqSlider"
                      type="range"
                      min={0}
                      max={cfg.maxFreqHz}
                      step={0.1}
                      value={setpointHz}
                      onChange={(e) => handleDialOrSliderChange(Number(e.target.value), true)}
                      className="w-full accent-cyan-400 cursor-pointer"
                    />

                    <div className="grid grid-cols-4 gap-1.5">
                      {[10, 25, 40, 50].map((hz) => (
                        <button
                          key={hz}
                          type="button"
                          onClick={() => {
                            handleDialOrSliderChange(hz, false);
                            writeFrequencyHz(hz);
                          }}
                          className="rounded border border-[#24364f] bg-[#131e2e] py-1 font-mono text-[11px] font-semibold text-sky-300 transition-colors hover:border-cyan-500/70 hover:bg-[#1c2d45]"
                        >
                          {hz} Гц
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        max={400}
                        step={0.1}
                        value={freqSetpointInput}
                        onChange={(e) => {
                          setFreqSetpointInput(e.target.value);
                          const num = Number(e.target.value);
                          if (!Number.isNaN(num) && num >= 0 && num <= (cfg.maxFreqHz || 50)) {
                            setSetpointHz(num);
                          }
                        }}
                        className="flex-1 rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-sm font-semibold tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => writeFrequencyHz(Number(freqSetpointInput))}
                        className="rounded-md border border-cyan-500/80 bg-cyan-600 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-500 whitespace-nowrap"
                      >
                        ЗАПИСАТЬ
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Живой график */}
            <TrendChart points={trendPoints} maxFreqHz={cfg.maxFreqHz} onClear={() => setTrendPoints([])} />

            {/* Строка диагностики */}
            <div
              className={`mt-3 rounded border px-3 py-2 font-mono text-xs ${
                diag.tone === 'ok'
                  ? 'border-emerald-800 bg-emerald-950/40 text-emerald-300'
                  : diag.tone === 'err'
                  ? 'border-red-800 bg-red-950/40 text-red-300'
                  : 'border-[#1e2c40] bg-[#0a101a] text-slate-400'
              }`}
            >
              {diag.text}
            </div>
          </section>

          {/* Ручной запрос Modbus RTU */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <h2 className="mb-3 border-b border-[#1d2a3d] pb-2 text-sm font-semibold text-slate-100">
              Ручной запрос Modbus RTU (Отладка)
            </h2>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[175px_120px_1fr_auto] sm:items-end">
              <div>
                <label htmlFor="rawFunc" className="mb-1 block text-xs text-slate-400">
                  Функция
                </label>
                <select
                  id="rawFunc"
                  value={rawFunc}
                  onChange={(e) => handleRawFuncChange(Number(e.target.value) as 3 | 4 | 6 | 16)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                >
                  <option value={3}>FC 03 — Read Holding</option>
                  <option value={4}>FC 04 — Read Input</option>
                  <option value={6}>FC 06 — Write Single</option>
                  <option value={16}>FC 16 — Write Multiple</option>
                </select>
              </div>
              <div>
                <label htmlFor="rawAddr" className="mb-1 block text-xs text-slate-400">
                  Адрес (HEX/DEC)
                </label>
                <input
                  id="rawAddr"
                  value={rawAddr}
                  onChange={(e) => setRawAddr(e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="rawValue" className="mb-1 block text-xs text-slate-400">
                  {rawFunc === 3 || rawFunc === 4
                    ? 'Количество регистров'
                    : rawFunc === 6
                    ? 'Значение (HEX/DEC)'
                    : 'Значения через запятую'}
                </label>
                <input
                  id="rawValue"
                  value={rawValue}
                  onChange={(e) => setRawValue(e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
              <button
                type="button"
                onClick={handleSendRaw}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-cyan-500/80 bg-cyan-600 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-500"
              >
                <Send className="h-3.5 w-3.5" />
                Отправить
              </button>
            </div>

            {rawResult && (
              <div
                className={`mt-2.5 rounded border px-3 py-1.5 font-mono text-xs break-all ${
                  rawResult.isErr
                    ? 'border-red-900 bg-red-950/40 text-red-300'
                    : 'border-emerald-900 bg-emerald-950/30 text-emerald-300'
                }`}
              >
                {rawResult.text}
              </div>
            )}
          </section>

          {/* Консоль сниффера */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a3d] pb-2">
              <h2 className="text-sm font-semibold text-slate-100">Консоль пакетов Modbus RTU (HEX Sniffer)</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportLog}
                  className="inline-flex items-center gap-1 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-[#1f2e45]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Экспорт .txt
                </button>
                <button
                  type="button"
                  onClick={handleCopyLog}
                  className="inline-flex items-center gap-1 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-[#1f2e45]"
                >
                  {copiedLog ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedLog ? 'Скопировано' : 'Копировать'}
                </button>
                <button
                  type="button"
                  onClick={onClearLogs}
                  className="inline-flex items-center gap-1 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-[#1f2e45]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Очистить
                </button>
              </div>
            </div>

            <div
              ref={logBoxRef}
              className="h-52 overflow-y-auto rounded border border-[#1d2b40] bg-[#06090f] p-3 font-mono text-xs leading-relaxed"
            >
              {logs.length === 0 ? (
                <div className="text-slate-500">Лог пуст. Выполните обмен с ЧРП.</div>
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
                      ? 'text-red-400'
                      : 'text-slate-300';
                  return (
                    <div key={entry.id} className="whitespace-pre-wrap break-all">
                      <span className="text-slate-600">[{entry.timestamp}] </span>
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
