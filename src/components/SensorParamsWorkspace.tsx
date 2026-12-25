import { useRef, useState } from 'react';
import { AlertTriangle, Download, FileSpreadsheet, Play, ShieldAlert, Square, Upload } from 'lucide-react';
import {
  AppConfig,
  FaultMode,
  SnifferEntry,
  VirtualSensorDevice,
  bytesToHex,
  parseUint16,
  simulateSensorExchange,
} from '../lib/modbusSim';
import { BusScanHit } from './ScanSummaryModal';

interface SensorParamRow {
  address: number;
  addrHex: string;
  label: string;
  value: number;
  valueHex: string;
  editValue: string;
  status: 'ok' | 'written' | 'error';
  error?: string;
}

interface SensorParamsWorkspaceProps {
  cfg: AppConfig;
  setCfg: React.Dispatch<React.SetStateAction<AppConfig>>;
  connected: boolean;
  faultMode: FaultMode;
  sensorsRef: React.MutableRefObject<VirtualSensorDevice[]>;
  busScanHits: BusScanHit[];
  onPushLogs: (items: Array<Omit<SnifferEntry, 'id' | 'timestamp'>>) => void;
  onSaveConfig: (nextCfg: AppConfig, notify?: boolean) => boolean;
  onGoToVfdParams: () => void;
}

const SENSOR_PARAM_GROUPS: Array<{ label: string; start: string; end: string; fc: 3 | 4 }> = [
  { label: 'LFT2800 / T2800 (0x0000–0x0015)', start: '0x0000', end: '0x0015', fc: 3 },
  { label: 'LFT2800 Float32 (0x000A–0x000F)', start: '0x000A', end: '0x000F', fc: 3 },
  { label: 'Кориолис FC04 (0x0000–0x001F)', start: '0x0000', end: '0x001F', fc: 4 },
  { label: 'Кориолис FC03 (0x0000–0x001F)', start: '0x0000', end: '0x001F', fc: 3 },
  { label: 'Общий диапазон (0x0000–0x001F)', start: '0x0000', end: '0x001F', fc: 3 },
];

const LFT2800_REG_LABELS: Record<number, string> = {
  0x0000: 'Давление (INT16)',
  0x0001: 'Температура (INT16)',
  0x0002: 'Конфиг / Версия 1',
  0x0003: 'Конфиг / Версия 2',
  0x0004: 'Скорость (Baudrate: 2=9600)',
  0x0005: 'Slave ID датчика',
  0x0006: 'Чётность / Стоп-биты',
  0x0007: 'Знаки после запятой',
  0x0008: 'Диапазон / Фильтр',
  0x0009: 'Единицы (1=Бар, 3=кПа)',
  0x000a: 'Давление Float32 (Hi)',
  0x000b: 'Давление Float32 (Lo)',
  0x000c: 'Температура Float32 (Hi)',
  0x000d: 'Температура Float32 (Lo)',
  0x000e: 'Float Swap (порядок слов)',
};

function getSensorRegisterLabel(addr: number, preset: string): string {
  if (preset === 'pressure_lft2800' && LFT2800_REG_LABELS[addr]) {
    return LFT2800_REG_LABELS[addr];
  }
  return `Reg 0x${addr.toString(16).toUpperCase().padStart(4, '0')}`;
}

export function SensorParamsWorkspace({
  cfg,
  setCfg,
  connected,
  faultMode,
  sensorsRef,
  busScanHits,
  onPushLogs,
  onSaveConfig,
  onGoToVfdParams,
}: SensorParamsWorkspaceProps) {
  const [funcCode, setFuncCode] = useState<3 | 4>(cfg.sensor.preset === 'coriolis' ? 4 : 3);
  const [startAddr, setStartAddr] = useState('0x0000');
  const [endAddr, setEndAddr] = useState('0x0015');
  const [items, setItems] = useState<SensorParamRow[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [total, setTotal] = useState(0);
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [pendingSingleWrite, setPendingSingleWrite] = useState<SensorParamRow | null>(null);
  const [banner, setBanner] = useState<{ text: string; tone: 'idle' | 'ok' | 'err' }>({
    text: `Готов к чтению регистров датчика (Slave ID ${cfg.sensor.slaveId}). Выберите диапазон и нажмите «Считать регистры» или загрузите бэкап датчика.`,
    tone: 'idle',
  });

  const abortRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sensorSlaveId = cfg.sensor.slaveId;

  // Страховка: проверяем, не был ли на этом Slave ID ранее обнаружен ЧРП
  const vfdConflict = busScanHits.find(
    (h) => h.slaveId === sensorSlaveId && h.recognizedKind === 'vfd'
  );
  const hasSameIdAsVfd = sensorSlaveId === cfg.slaveId && Boolean(vfdConflict);

  const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

  const downloadFile = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleChangeSensorSlaveId = (val: string) => {
    const num = Math.max(1, Math.min(247, parseInt(val, 10) || 1));
    const updated: AppConfig = {
      ...cfg,
      sensor: { ...cfg.sensor, slaveId: num },
    };
    setCfg(updated);
    onSaveConfig(updated, false);
  };

  const handleReadGroup = async () => {
    if (!connected) {
      setBanner({ text: 'COM-порт не подключен. Подключитесь на экране «Управление ЧРП».', tone: 'err' });
      return;
    }
    const sParsed = parseUint16(startAddr);
    const eParsed = parseUint16(endAddr);
    if (!sParsed.ok) {
      setBanner({ text: `Начальный адрес: ${sParsed.error}`, tone: 'err' });
      return;
    }
    if (!eParsed.ok) {
      setBanner({ text: `Конечный адрес: ${eParsed.error}`, tone: 'err' });
      return;
    }
    if (eParsed.value < sParsed.value) {
      setBanner({ text: 'Конечный адрес меньше начального.', tone: 'err' });
      return;
    }
    const count = eParsed.value - sParsed.value + 1;
    if (count > 256) {
      setBanner({ text: 'Максимум 256 регистров за один проход.', tone: 'err' });
      return;
    }

    abortRef.current = false;
    setRunning(true);
    setProgress(0);
    setTotal(count);
    setItems([]);
    onPushLogs([
      {
        kind: 'INFO',
        text: `Чтение регистров датчика ID=${sensorSlaveId} (FC 0${funcCode}): 0x${sParsed.value
          .toString(16)
          .toUpperCase()
          .padStart(4, '0')}..0x${eParsed.value.toString(16).toUpperCase().padStart(4, '0')} (${count} шт.)`,
      },
    ]);

    const found: SensorParamRow[] = [];
    let skipped = 0;

    for (let addr = sParsed.value; addr <= eParsed.value; addr++) {
      if (abortRef.current) break;
      const res = simulateSensorExchange({
        slaveId: sensorSlaveId,
        funcCode,
        address: addr,
        quantity: 1,
        faultMode,
        timeoutMs: cfg.timeoutMs,
        sensors: sensorsRef.current,
        preferredKind: cfg.sensor.preset,
      });

      const logBatch: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [
        { kind: 'TX', text: bytesToHex(res.txFrame) },
      ];
      if (res.rxFrame) logBatch.push({ kind: 'RX', text: bytesToHex(res.rxFrame) });

      if (res.ok && res.values && res.values.length > 0) {
        const val = res.values[0];
        found.push({
          address: addr,
          addrHex: `0x${addr.toString(16).toUpperCase().padStart(4, '0')}`,
          label: getSensorRegisterLabel(addr, cfg.sensor.preset),
          value: val,
          valueHex: `0x${val.toString(16).toUpperCase().padStart(4, '0')}`,
          editValue: String(val),
          status: 'ok',
        });
        setItems([...found]);
      } else if (res.exceptionCode !== undefined) {
        skipped++;
      } else {
        logBatch.push({ kind: 'ERR', text: res.error ?? 'Ошибка чтения регистра датчика' });
        onPushLogs(logBatch);
        setBanner({ text: res.error ?? 'Чтение прервано ошибкой связи.', tone: 'err' });
        setRunning(false);
        return;
      }

      onPushLogs(logBatch);
      setProgress(addr - sParsed.value + 1);
      setBanner({
        text: `Чтение регистра датчика 0x${addr.toString(16).toUpperCase().padStart(4, '0')} (${
          addr - sParsed.value + 1
        }/${count})...`,
        tone: 'idle',
      });
      await sleep(22);
    }

    setRunning(false);
    setBanner({
      text: `Чтение датчика ID=${sensorSlaveId} завершено: считано ${found.length} регистров (пропущено ${skipped}).`,
      tone: 'ok',
    });
  };

  const executeWriteSingle = (row: SensorParamRow) => {
    setPendingSingleWrite(null);
    if (!connected) {
      setBanner({ text: 'COM-порт не подключен.', tone: 'err' });
      return;
    }
    const parsed = parseUint16(row.editValue);
    if (!parsed.ok) {
      setBanner({ text: `Регистр ${row.addrHex}: ${parsed.error}`, tone: 'err' });
      return;
    }
    const res = simulateSensorExchange({
      slaveId: sensorSlaveId,
      funcCode: 6,
      address: row.address,
      singleValue: parsed.value,
      faultMode,
      timeoutMs: cfg.timeoutMs,
      sensors: sensorsRef.current,
      preferredKind: cfg.sensor.preset,
    });
    const logs: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [{ kind: 'TX', text: bytesToHex(res.txFrame) }];
    if (res.rxFrame) logs.push({ kind: 'RX', text: bytesToHex(res.rxFrame) });

    if (!res.ok) {
      logs.push({ kind: 'ERR', text: `Запись регистра датчика ${row.addrHex}: ${res.error}` });
      onPushLogs(logs);
      setItems((prev) =>
        prev.map((it) => (it.address === row.address ? { ...it, status: 'error', error: res.error } : it))
      );
      setBanner({ text: res.error ?? 'Ошибка записи регистра датчика.', tone: 'err' });
      return;
    }

    logs.push({
      kind: 'INFO',
      text: `Регистр датчика ID=${sensorSlaveId} ${row.label} (${row.addrHex}) записан: ${parsed.value} (0x${parsed.value
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')}, ${res.latencyMs} мс)`,
    });
    onPushLogs(logs);
    setItems((prev) =>
      prev.map((it) =>
        it.address === row.address
          ? {
              ...it,
              value: parsed.value,
              valueHex: `0x${parsed.value.toString(16).toUpperCase().padStart(4, '0')}`,
              editValue: String(parsed.value),
              status: 'written',
              error: undefined,
            }
          : it
      )
    );
    setBanner({
      text: `Регистр датчика ${row.label} (${row.addrHex}) записан: ${parsed.value} (${res.latencyMs} мс).`,
      tone: 'ok',
    });
  };

  const handleWriteSingleClick = (row: SensorParamRow) => {
    if (vfdConflict) {
      setPendingSingleWrite(row);
      return;
    }
    executeWriteSingle(row);
  };

  const handleBatchWrite = async () => {
    setConfirmBatch(false);
    if (!connected || items.length === 0) return;

    abortRef.current = false;
    setRunning(true);
    setProgress(0);
    setTotal(items.length);

    let okCount = 0;
    let failCount = 0;
    const updated = [...items];

    for (let i = 0; i < updated.length; i++) {
      if (abortRef.current) break;
      const row = updated[i];
      const parsed = parseUint16(row.editValue);
      if (!parsed.ok) {
        updated[i] = { ...row, status: 'error', error: parsed.error };
        failCount++;
        continue;
      }
      const res = simulateSensorExchange({
        slaveId: sensorSlaveId,
        funcCode: 6,
        address: row.address,
        singleValue: parsed.value,
        faultMode,
        timeoutMs: cfg.timeoutMs,
        sensors: sensorsRef.current,
        preferredKind: cfg.sensor.preset,
      });
      if (res.ok) {
        okCount++;
        updated[i] = {
          ...row,
          value: parsed.value,
          valueHex: `0x${parsed.value.toString(16).toUpperCase().padStart(4, '0')}`,
          editValue: String(parsed.value),
          status: 'written',
          error: undefined,
        };
      } else {
        failCount++;
        updated[i] = { ...row, status: 'error', error: res.error };
      }
      setItems([...updated]);
      setProgress(i + 1);
      await sleep(25);
    }

    setRunning(false);
    onPushLogs([
      {
        kind: 'INFO',
        text: `Пакетная запись регистров датчика ID=${sensorSlaveId} завершена: успешно ${okCount}, ошибок ${failCount}.`,
      },
    ]);
    setBanner({
      text: `Пакетная запись в датчик завершена: успешно ${okCount}, ошибок ${failCount}.`,
      tone: failCount > 0 ? 'err' : 'ok',
    });
  };

  const handleExportJson = () => {
    if (items.length === 0) {
      setBanner({ text: 'Нет регистров для экспорта.', tone: 'err' });
      return;
    }
    const payload = {
      deviceType: 'sensor',
      exportedAt: new Date().toISOString(),
      sensorPreset: cfg.sensor.preset,
      slaveId: sensorSlaveId,
      parameters: items.map((it) => {
        const parsed = parseUint16(it.editValue);
        return {
          label: it.label,
          address: it.address,
          addrHex: it.addrHex,
          value: parsed.ok ? parsed.value : it.value,
        };
      }),
    };
    downloadFile(
      `sensor-backup-${cfg.sensor.preset}-id${sensorSlaveId}-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
    setBanner({ text: `Бэкап регистров датчика сохранён в JSON (${items.length} регистров).`, tone: 'ok' });
  };

  const handleExportCsv = () => {
    if (items.length === 0) {
      setBanner({ text: 'Нет регистров для экспорта.', tone: 'err' });
      return;
    }
    const header = 'Регистр;Адрес HEX;Адрес DEC;Значение DEC;Значение HEX';
    const rows = items.map((it) => `${it.label};${it.addrHex};${it.address};${it.value};${it.valueHex}`);
    downloadFile(
      `sensor-regs-${cfg.sensor.preset}-id${sensorSlaveId}-${new Date().toISOString().slice(0, 10)}.csv`,
      '\uFEFF' + [header, ...rows].join('\r\n'),
      'text/csv;charset=utf-8'
    );
    setBanner({ text: `Протокол регистров датчика экспортирован в CSV (${items.length} строк).`, tone: 'ok' });
  };

  const handleImportJson = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const list = Array.isArray(parsed.parameters) ? parsed.parameters : [];
        // Защита: не даём загрузить бэкап от ЧРП в экран регистров датчика
        const looksLikeLegacyVfd =
          !parsed.deviceType &&
          (Boolean(parsed.profile) ||
            list.some((p: { code?: string }) => typeof p.code === 'string' && /^P\d{2}\.\d{2}$/.test(p.code)));
        if (parsed.deviceType === 'vfd' || looksLikeLegacyVfd) {
          setBanner({
            text: 'Блокировка защиты: это файл бэкапа от ЧРП (частотного преобразователя). Его нельзя загружать на экран «Регистры датчика» — откройте вкладку «Параметры ЧРП».',
            tone: 'err',
          });
          return;
        }
        if (list.length === 0) {
          setBanner({ text: 'В JSON-файле не найден массив parameters.', tone: 'err' });
          return;
        }
        const loaded: SensorParamRow[] = list.map(
          (p: { address?: number; addrHex?: string; label?: string; code?: string; value?: number }) => {
            const addr = Number(p.address) || 0;
            const val = Number(p.value) || 0;
            return {
              address: addr,
              addrHex: p.addrHex || `0x${addr.toString(16).toUpperCase().padStart(4, '0')}`,
              label: p.label || p.code || getSensorRegisterLabel(addr, cfg.sensor.preset),
              value: val,
              valueHex: `0x${val.toString(16).toUpperCase().padStart(4, '0')}`,
              editValue: String(val),
              status: 'ok',
            };
          }
        );
        setItems(loaded);
        setBanner({
          text: `Загружен бэкап датчика «${file.name}» (${loaded.length} регистров). Проверьте значения перед записью в датчик ID=${sensorSlaveId}.`,
          tone: 'ok',
        });
      } catch (err) {
        setBanner({ text: `Ошибка чтения JSON: ${(err as Error).message}`, tone: 'err' });
      }
    };
    reader.readAsText(file);
  };

  const pct = total > 0 ? Math.round((progress / total) * 100) : 0;

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-4 sm:px-6 space-y-4">
      {vfdConflict && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/70 bg-amber-950/40 px-4 py-3 text-xs text-amber-200">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <p className="font-semibold text-amber-100">
                Защита устройства: на Slave ID {sensorSlaveId} при сканировании был обнаружен ЧРП (
                {vfdConflict.recognizedName || 'Частотный преобразователь'}), а не датчик!
              </p>
              <p className="mt-0.5 text-amber-200/85">
                {hasSameIdAsVfd
                  ? 'Запись регистров датчика по этому ID может сбить параметры частотного преобразователя. Перейдите в «Параметры ЧРП» или укажите другой Slave ID датчика.'
                  : 'Проверьте Slave ID датчика перед записью (FC06), чтобы не перезаписать регистры ЧРП.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onGoToVfdParams}
            className="rounded border border-amber-400/70 bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 whitespace-nowrap shrink-0"
          >
            Открыть «Параметры ЧРП»
          </button>
        </div>
      )}

      <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a3d] pb-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold text-slate-100">
              Регистры датчика Modbus и бэкап настроек (JSON / CSV)
            </h2>
            <span className="font-mono text-xs text-emerald-400">
              Цель: Датчик · Slave ID {sensorSlaveId}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1f2e45]"
            >
              <Download className="h-3.5 w-3.5" />
              Экспорт JSON
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1f2e45]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Протокол CSV
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1f2e45]"
            >
              <Upload className="h-3.5 w-3.5" />
              Загрузить JSON датчика
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImportJson(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={items.length === 0 || running}
              onClick={() => setConfirmBatch(true)}
              className="inline-flex items-center gap-1.5 rounded border border-emerald-500/80 bg-emerald-600 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-500 disabled:opacity-40"
            >
              Записать всё в датчик
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-[110px_170px_125px_125px_1fr_auto] md:items-end">
          <div>
            <label className="mb-1 block text-xs text-slate-400">Slave ID датчика</label>
            <input
              type="number"
              min={1}
              max={247}
              value={sensorSlaveId}
              onChange={(e) => handleChangeSensorSlaveId(e.target.value)}
              className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-emerald-300 font-semibold"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Функция чтения</label>
            <select
              value={funcCode}
              onChange={(e) => setFuncCode(Number(e.target.value) as 3 | 4)}
              className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
            >
              <option value={3}>FC 03 — Holding</option>
              <option value={4}>FC 04 — Input</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Начальный адрес</label>
            <input
              value={startAddr}
              onChange={(e) => setStartAddr(e.target.value)}
              className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Конечный адрес</label>
            <input
              value={endAddr}
              onChange={(e) => setEndAddr(e.target.value)}
              className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
            />
          </div>
          <p className="text-xs text-slate-400">
            Отдельный экран для регистров датчиков (LFT2800, Кориолис и др.). Бэкапы от ЧРП сюда не принимаются.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={running}
              onClick={handleReadGroup}
              className="inline-flex items-center gap-1.5 rounded border border-emerald-500/80 bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              Считать регистры
            </button>
            {running && (
              <button
                type="button"
                onClick={() => {
                  abortRef.current = true;
                }}
                className="inline-flex items-center gap-1.5 rounded border border-red-800 bg-red-950/70 px-3 py-1.5 text-xs font-semibold text-red-200 hover:bg-red-900"
              >
                <Square className="h-3.5 w-3.5" />
                Стоп
              </button>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-500">Пресеты датчиков:</span>
          {SENSOR_PARAM_GROUPS.map((g) => (
            <button
              key={g.label}
              type="button"
              onClick={() => {
                setFuncCode(g.fc);
                setStartAddr(g.start);
                setEndAddr(g.end);
              }}
              className="rounded border border-[#24364f] bg-[#131e2e] px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition-colors hover:bg-[#1b2b42]"
            >
              {g.label}
            </button>
          ))}
        </div>

        {pendingSingleWrite && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-600/80 bg-red-950/50 px-3 py-2 text-xs text-red-200">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
              На ID {sensorSlaveId} обнаружен ЧРП! Вы точно хотите записать {pendingSingleWrite.editValue} в регистр{' '}
              {pendingSingleWrite.addrHex} ({pendingSingleWrite.label})?
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => executeWriteSingle(pendingSingleWrite)}
                className="rounded border border-red-500 bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-500"
              >
                Да, записать всё равно
              </button>
              <button
                type="button"
                onClick={() => setPendingSingleWrite(null)}
                className="rounded border border-[#2a3c57] bg-[#172233] px-3 py-1 text-xs text-slate-200 hover:bg-[#1f2e45]"
              >
                Отмена
              </button>
            </div>
          </div>
        )}

        {confirmBatch && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-600/80 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
            <span>
              {vfdConflict
                ? `ВНИМАНИЕ: на ID ${sensorSlaveId} ранее был найден ЧРП! `
                : ''}
              Записать все {items.length} регистров из таблицы в датчик (Slave ID {sensorSlaveId})? Изменение регистров
              скорости (0x0004) или Slave ID (0x0005) может сменить параметры связи датчика.
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleBatchWrite}
                className="rounded border border-emerald-500 bg-emerald-600 px-3 py-1 text-xs font-bold text-slate-950 hover:bg-emerald-500"
              >
                Подтвердить запись
              </button>
              <button
                type="button"
                onClick={() => setConfirmBatch(false)}
                className="rounded border border-[#2a3c57] bg-[#172233] px-3 py-1 text-xs text-slate-200 hover:bg-[#1f2e45]"
              >
                Отмена
              </button>
            </div>
          </div>
        )}

        <div className="mt-3 h-1.5 overflow-hidden rounded bg-[#070b12] border border-[#1e2c40]">
          <div className="h-full bg-emerald-400 transition-all" style={{ width: `${pct}%` }} />
        </div>

        <div
          className={`mt-2.5 rounded border px-3 py-2 font-mono text-xs ${
            banner.tone === 'ok'
              ? 'border-emerald-800 bg-emerald-950/40 text-emerald-300'
              : banner.tone === 'err'
              ? 'border-red-800 bg-red-950/40 text-red-300'
              : 'border-[#1e2c40] bg-[#0a101a] text-slate-400'
          }`}
        >
          {banner.text}
        </div>
      </section>

      <section className="overflow-hidden rounded-lg border border-[#1e2c40] bg-[#070b12]">
        <div className="max-h-[480px] overflow-auto">
          <table className="w-full border-collapse font-mono text-xs">
            <thead>
              <tr className="sticky top-0 bg-[#101826] text-left font-sans text-[11px] font-semibold text-slate-400 border-b border-[#1e2c40]">
                <th className="px-3 py-2">Назначение регистра</th>
                <th className="px-3 py-2">Адрес (HEX)</th>
                <th className="px-3 py-2">Адрес (DEC)</th>
                <th className="px-3 py-2">Значение (DEC)</th>
                <th className="px-3 py-2">HEX</th>
                <th className="px-3 py-2">Новое значение</th>
                <th className="px-3 py-2">Статус</th>
                <th className="px-3 py-2 text-right">Действие</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center font-sans text-slate-500">
                    Нет данных. Нажмите «Считать регистры» для чтения датчика Slave ID {sensorSlaveId} или загрузите JSON-бэкап датчика.
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr key={row.address} className="border-b border-[#131c2b] hover:bg-[#0f1726]">
                    <td className="px-3 py-2 font-sans font-medium text-emerald-300">{row.label}</td>
                    <td className="px-3 py-2 tabular-nums text-slate-200">{row.addrHex}</td>
                    <td className="px-3 py-2 tabular-nums text-slate-500">{row.address}</td>
                    <td className="px-3 py-2 tabular-nums font-semibold text-slate-100">{row.value}</td>
                    <td className="px-3 py-2 tabular-nums text-slate-400">{row.valueHex}</td>
                    <td className="px-3 py-1.5">
                      <input
                        type="text"
                        value={row.editValue}
                        onChange={(e) => {
                          const v = e.target.value;
                          setItems((prev) =>
                            prev.map((it) => (it.address === row.address ? { ...it, editValue: v } : it))
                          );
                        }}
                        className="w-24 rounded border border-[#2b3d58] bg-[#0a0f17] px-2 py-1 font-mono text-xs text-slate-100 focus:border-emerald-400 focus:outline-none"
                      />
                    </td>
                    <td
                      className={`px-3 py-2 ${
                        row.status === 'error'
                          ? 'text-red-400'
                          : row.status === 'written'
                          ? 'text-emerald-400 font-semibold'
                          : 'text-emerald-300/80'
                      }`}
                    >
                      {row.status === 'written' ? 'Записан' : row.status === 'error' ? row.error || 'Ошибка' : 'Считан'}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleWriteSingleClick(row)}
                        className="rounded border border-[#2a3c57] bg-[#162233] px-2.5 py-1 text-[11px] font-semibold text-slate-100 hover:bg-[#1f3047]"
                      >
                        Записать
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
