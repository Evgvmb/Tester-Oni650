import { useRef, useState } from 'react';
import { Download, FileSpreadsheet, Play, Square, Upload } from 'lucide-react';
import {
  AppConfig,
  FaultMode,
  SnifferEntry,
  VirtualVfdState,
  bytesToHex,
  formatParamCode,
  parseUint16,
  simulateModbusExchange,
} from '../lib/modbusSim';

interface ParamRow {
  address: number;
  addrHex: string;
  code: string;
  value: number;
  valueHex: string;
  editValue: string;
  status: 'ok' | 'written' | 'error';
  error?: string;
}

interface ParamsBackupWorkspaceProps {
  cfg: AppConfig;
  connected: boolean;
  faultMode: FaultMode;
  vfdRef: React.MutableRefObject<VirtualVfdState>;
  onPushLogs: (items: Array<Omit<SnifferEntry, 'id' | 'timestamp'>>) => void;
}

const PARAM_GROUPS = [
  { label: 'P00 Основные (0x0000–0x0015)', start: '0x0000', end: '0x0015' },
  { label: 'P01 Пуск/Останов (0x0100–0x0108)', start: '0x0100', end: '0x0108' },
  { label: 'P02 Двигатель (0x0200–0x0205)', start: '0x0200', end: '0x0205' },
  { label: 'P14 Modbus (0x0E00–0x0E04)', start: '0x0E00', end: '0x0E04' },
  { label: 'Монитор (0x3000–0x3008)', start: '0x3000', end: '0x3008' },
];

export function ParamsBackupWorkspace({
  cfg,
  connected,
  faultMode,
  vfdRef,
  onPushLogs,
}: ParamsBackupWorkspaceProps) {
  const [funcCode, setFuncCode] = useState<3 | 4>(3);
  const [startAddr, setStartAddr] = useState('0x0000');
  const [endAddr, setEndAddr] = useState('0x0015');
  const [items, setItems] = useState<ParamRow[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [total, setTotal] = useState(0);
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [banner, setBanner] = useState<{ text: string; tone: 'idle' | 'ok' | 'err' }>({
    text: 'Выберите группу параметров и нажмите «Считать группу» или загрузите ранее сохранённый бэкап JSON.',
    tone: 'idle',
  });

  const abortRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const handleReadGroup = async () => {
    if (!connected) {
      setBanner({ text: 'COM-порт не подключен. Подключитесь на экране «HMI-стенд ONI A650».', tone: 'err' });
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
      setBanner({ text: 'Максимум 256 параметров за один проход.', tone: 'err' });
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
        text: `Чтение группы параметров ЧРП: 0x${sParsed.value.toString(16).toUpperCase().padStart(4, '0')}..0x${eParsed.value
          .toString(16)
          .toUpperCase()
          .padStart(4, '0')} (${count} шт.)`,
      },
    ]);

    const found: ParamRow[] = [];
    let skipped = 0;

    for (let addr = sParsed.value; addr <= eParsed.value; addr++) {
      if (abortRef.current) break;
      const res = simulateModbusExchange({
        slaveId: cfg.slaveId,
        strictMap: true,
        funcCode,
        address: addr,
        quantity: 1,
        faultMode,
        timeoutMs: cfg.timeoutMs,
        vfd: vfdRef.current,
        regMap: cfg.registers,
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
          code: formatParamCode(addr),
          value: val,
          valueHex: `0x${val.toString(16).toUpperCase().padStart(4, '0')}`,
          editValue: String(val),
          status: 'ok',
        });
        setItems([...found]);
      } else if (res.exceptionCode !== undefined) {
        skipped++;
      } else {
        logBatch.push({ kind: 'ERR', text: res.error ?? 'Ошибка чтения параметра' });
        onPushLogs(logBatch);
        setBanner({ text: res.error ?? 'Чтение прервано ошибкой связи.', tone: 'err' });
        setRunning(false);
        return;
      }

      onPushLogs(logBatch);
      setProgress(addr - sParsed.value + 1);
      setBanner({
        text: `Чтение ${formatParamCode(addr)} (${addr - sParsed.value + 1}/${count})...`,
        tone: 'idle',
      });
      await sleep(25);
    }

    setRunning(false);
    setBanner({
      text: `Чтение завершено: считано ${found.length} параметров (пропущено ${skipped}).`,
      tone: 'ok',
    });
  };

  const handleWriteSingle = (row: ParamRow) => {
    if (!connected) {
      setBanner({ text: 'COM-порт не подключен.', tone: 'err' });
      return;
    }
    const parsed = parseUint16(row.editValue);
    if (!parsed.ok) {
      setBanner({ text: `Параметр ${row.code}: ${parsed.error}`, tone: 'err' });
      return;
    }
    const res = simulateModbusExchange({
      slaveId: cfg.slaveId,
      funcCode: 6,
      address: row.address,
      singleValue: parsed.value,
      faultMode,
      timeoutMs: cfg.timeoutMs,
      vfd: vfdRef.current,
      regMap: cfg.registers,
    });
    const logs: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [{ kind: 'TX', text: bytesToHex(res.txFrame) }];
    if (res.rxFrame) logs.push({ kind: 'RX', text: bytesToHex(res.rxFrame) });

    if (!res.ok) {
      logs.push({ kind: 'ERR', text: `Запись ${row.code}: ${res.error}` });
      onPushLogs(logs);
      setItems((prev) =>
        prev.map((it) => (it.address === row.address ? { ...it, status: 'error', error: res.error } : it))
      );
      setBanner({ text: res.error ?? 'Ошибка записи параметра.', tone: 'err' });
      return;
    }

    logs.push({
      kind: 'INFO',
      text: `Параметр ${row.code} (${row.addrHex}) записан: ${parsed.value} (0x${parsed.value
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
    setBanner({ text: `Параметр ${row.code} (${row.addrHex}) записан: ${parsed.value} (${res.latencyMs} мс).`, tone: 'ok' });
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
      const res = simulateModbusExchange({
        slaveId: cfg.slaveId,
        funcCode: 6,
        address: row.address,
        singleValue: parsed.value,
        faultMode,
        timeoutMs: cfg.timeoutMs,
        vfd: vfdRef.current,
        regMap: cfg.registers,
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
      { kind: 'INFO', text: `Пакетная запись параметров завершена: успешно ${okCount}, ошибок ${failCount}.` },
    ]);
    setBanner({
      text: `Пакетная запись завершена: успешно ${okCount}, ошибок ${failCount}.`,
      tone: failCount > 0 ? 'err' : 'ok',
    });
  };

  const handleExportJson = () => {
    if (items.length === 0) {
      setBanner({ text: 'Нет параметров для экспорта.', tone: 'err' });
      return;
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      profile: cfg.profile,
      slaveId: cfg.slaveId,
      parameters: items.map((it) => {
        const parsed = parseUint16(it.editValue);
        return {
          code: it.code,
          address: it.address,
          addrHex: it.addrHex,
          value: parsed.ok ? parsed.value : it.value,
        };
      }),
    };
    downloadFile(
      `vfd-backup-${cfg.profile}-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
    setBanner({ text: `Бэкап настроек ЧРП сохранён в JSON (${items.length} параметров).`, tone: 'ok' });
  };

  const handleExportCsv = () => {
    if (items.length === 0) {
      setBanner({ text: 'Нет параметров для экспорта.', tone: 'err' });
      return;
    }
    const header = 'Параметр;Адрес HEX;Адрес DEC;Значение DEC;Значение HEX';
    const rows = items.map((it) => `${it.code};${it.addrHex};${it.address};${it.value};${it.valueHex}`);
    downloadFile(
      `vfd-protocol-${cfg.profile}-${new Date().toISOString().slice(0, 10)}.csv`,
      '\uFEFF' + [header, ...rows].join('\r\n'),
      'text/csv;charset=utf-8'
    );
    setBanner({ text: `Протокол пусконаладки экспортирован в CSV (${items.length} строк).`, tone: 'ok' });
  };

  const handleImportJson = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const list = Array.isArray(parsed.parameters) ? parsed.parameters : [];
        if (list.length === 0) {
          setBanner({ text: 'В JSON-файле не найден массив parameters.', tone: 'err' });
          return;
        }
        const loaded: ParamRow[] = list.map((p: { address?: number; addrHex?: string; code?: string; value?: number }) => {
          const addr = Number(p.address) || 0;
          const val = Number(p.value) || 0;
          return {
            address: addr,
            addrHex: p.addrHex || `0x${addr.toString(16).toUpperCase().padStart(4, '0')}`,
            code: p.code || formatParamCode(addr),
            value: val,
            valueHex: `0x${val.toString(16).toUpperCase().padStart(4, '0')}`,
            editValue: String(val),
            status: 'ok',
          };
        });
        setItems(loaded);
        setBanner({
          text: `Загружен бэкап «${file.name}» (${loaded.length} параметров). Нажмите «Записать всё в ЧРП» для клонирования.`,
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
      <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a3d] pb-2.5">
          <h2 className="text-sm font-semibold text-slate-100">
            Чтение/запись группы параметров ЧРП и бэкап (JSON / CSV)
          </h2>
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
              Загрузить JSON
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
              className="inline-flex items-center gap-1.5 rounded border border-cyan-500/80 bg-cyan-600 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-500 disabled:opacity-40"
            >
              Записать всё в ЧРП
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-[170px_130px_130px_1fr_auto] md:items-end">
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
            Считайте группу параметров, сохраните JSON-бэкап для клонирования на другой ЧРП или CSV-протокол пусконаладки.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={running}
              onClick={handleReadGroup}
              className="inline-flex items-center gap-1.5 rounded border border-cyan-500/80 bg-cyan-600 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-500 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              Считать группу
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
          <span className="text-xs text-slate-500">Группы ONI A650:</span>
          {PARAM_GROUPS.map((g) => (
            <button
              key={g.label}
              type="button"
              onClick={() => {
                setStartAddr(g.start);
                setEndAddr(g.end);
              }}
              className="rounded border border-[#24364f] bg-[#131e2e] px-2.5 py-1 text-[11px] font-medium text-sky-300 transition-colors hover:bg-[#1b2b42]"
            >
              {g.label}
            </button>
          ))}
        </div>

        {confirmBatch && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-600/80 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
            <span>
              Записать все {items.length} параметров из таблицы в ЧРП (Slave ID {cfg.slaveId})? Убедитесь, что двигатель
              остановлен.
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleBatchWrite}
                className="rounded border border-cyan-500 bg-cyan-600 px-3 py-1 text-xs font-bold text-slate-950 hover:bg-cyan-500"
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
          <div className="h-full bg-cyan-400 transition-all" style={{ width: `${pct}%` }} />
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
                <th className="px-3 py-2">Параметр</th>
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
                    Нет данных. Считайте группу параметров ЧРП или импортируйте сохранённый JSON-бэкап.
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr key={row.address} className="border-b border-[#131c2b] hover:bg-[#0f1726]">
                    <td className="px-3 py-2 font-semibold text-sky-300">{row.code}</td>
                    <td className="px-3 py-2 text-slate-200">{row.addrHex}</td>
                    <td className="px-3 py-2 text-slate-500">{row.address}</td>
                    <td className="px-3 py-2 font-semibold text-slate-100">{row.value}</td>
                    <td className="px-3 py-2 text-slate-400">{row.valueHex}</td>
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
                        className="w-24 rounded border border-[#2b3d58] bg-[#0a0f17] px-2 py-1 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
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
                        onClick={() => handleWriteSingle(row)}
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
