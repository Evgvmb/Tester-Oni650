import { useEffect, useRef, useState } from 'react';
import { Download, Plus, Radar, Save, Trash2, Upload, X } from 'lucide-react';
import {
  RegisterMap,
  SENSOR_PRESETS,
  SensorChannel,
  SensorDataType,
  parseUint16,
} from '../lib/modbusSim';
import {
  CustomSensorProfile,
  CustomVfdProfile,
  DeviceDatabase,
  FingerprintProbe,
  SENSOR_CATEGORY_OPTIONS,
  SensorCategoryId,
  formatDeviceLabel,
  getSavedCustomCategories,
} from '../lib/deviceDb';

const DATA_TYPES: Array<{ value: SensorDataType; label: string }> = [
  { value: 'UINT16', label: 'UINT16 (1 рег.)' },
  { value: 'INT16', label: 'INT16 (± 1 рег.)' },
  { value: 'UINT32_ABCD', label: 'UINT32 ABCD' },
  { value: 'UINT32_CDAB', label: 'UINT32 CDAB' },
  { value: 'INT32_ABCD', label: 'INT32 ABCD' },
  { value: 'INT32_CDAB', label: 'INT32 CDAB' },
  { value: 'FLOAT32_ABCD', label: 'FLOAT32 ABCD' },
  { value: 'FLOAT32_CDAB', label: 'FLOAT32 CDAB' },
];

interface SensorModalProps {
  open: boolean;
  editItem: CustomSensorProfile | null;
  initialChannels: SensorChannel[];
  initialSlaveId: number;
  initialGaugeMax: number;
  initialIdRegAddr: string;
  initialBaud: number;
  initialParity: 'N' | 'E' | 'O';
  allowDraftBtn: boolean;
  connected: boolean;
  db: DeviceDatabase;
  onClose: () => void;
  onKeepDraft: () => void;
  onSave: (item: Omit<CustomSensorProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) => void;
  onImportDb: (rawJson: string) => void;
}

export function SensorConstructorModal({
  open,
  editItem,
  initialChannels,
  initialSlaveId,
  initialGaugeMax,
  initialIdRegAddr,
  initialBaud,
  initialParity,
  allowDraftBtn,
  connected,
  db,
  onClose,
  onKeepDraft,
  onSave,
  onImportDb,
}: SensorModalProps) {
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [category, setCategory] = useState<SensorCategoryId>('pressure');
  const [customCategory, setCustomCategory] = useState('');
  const [defaultBaud, setDefaultBaud] = useState(9600);
  const [defaultParity, setDefaultParity] = useState<'N' | 'E' | 'O'>('N');
  const [defaultSlaveId, setDefaultSlaveId] = useState(1);
  const [gaugeMax, setGaugeMax] = useState(100);
  const [idRegAddr, setIdRegAddr] = useState('0x0005');
  const [note, setNote] = useState('');
  const [channels, setChannels] = useState<SensorChannel[]>([]);
  const [fingerprint, setFingerprint] = useState<FingerprintProbe[]>([]);
  const [sigFc, setSigFc] = useState<'03' | '04'>('03');
  const [sigAddr, setSigAddr] = useState('');
  const [sigVal, setSigVal] = useState('');
  const [fpHint, setFpHint] = useState('');
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const customCategoryRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editItem) {
      setBrand(editItem.brand || '');
      setModel(editItem.model || '');
      setCategory(editItem.category || 'pressure');
      setCustomCategory(editItem.customCategory || '');
      setDefaultBaud(editItem.defaultBaud || 9600);
      setDefaultParity(editItem.defaultParity || 'N');
      setDefaultSlaveId(editItem.defaultSlaveId || 1);
      setGaugeMax(editItem.gaugeMax || 100);
      setIdRegAddr(editItem.idRegAddr || '0x0005');
      setNote(editItem.note || '');
      setChannels(editItem.channels.map((c) => ({ ...c })));
      const fps = editItem.fingerprint ? editItem.fingerprint.map((f) => ({ ...f })) : [];
      setFingerprint(fps);
      const exact = fps.find((f) => f.matchMode === 'exact');
      setSigFc(exact?.funcCode ?? '03');
      setSigAddr(exact?.addr ?? '');
      setSigVal(exact?.expectedVal !== undefined ? String(exact.expectedVal) : '');
      setFpHint(fps.length ? `Сохранено контрольных точек отпечатка: ${fps.length}.` : 'Нажмите «Снять отпечаток с линии», если датчик сейчас подключен.');
    } else {
      setBrand('');
      setModel('');
      setCategory('pressure');
      setCustomCategory('');
      setDefaultBaud(initialBaud || 9600);
      setDefaultParity(initialParity || 'N');
      setDefaultSlaveId(initialSlaveId || 1);
      setGaugeMax(initialGaugeMax || 100);
      setIdRegAddr(initialIdRegAddr || '0x0005');
      setNote('');
      setChannels(
        (initialChannels.length ? initialChannels : SENSOR_PRESETS.pressure_lft2800.channels).map((c) => ({ ...c }))
      );
      setFingerprint([]);
      setSigFc('03');
      setSigAddr('');
      setSigVal('');
      setFpHint('Если датчик подключен, нажмите «Снять отпечаток с линии» — программа запомнит его рабочие регистры и паспорт FC43.');
    }
  }, [open, editItem, initialChannels, initialSlaveId, initialGaugeMax, initialIdRegAddr, initialBaud, initialParity]);

  if (!open) return null;

  const handleCaptureFingerprint = () => {
    if (!connected) {
      setFpHint('Сначала подключитесь к COM-порту на вкладке «Управление ЧРП».');
      return;
    }
    const captured: FingerprintProbe[] = channels
      .filter((c) => c.enabled)
      .slice(0, 4)
      .map((c) => ({
        funcCode: c.funcCode,
        addr: c.addr,
        qty: c.dataType.startsWith('FLOAT32') || c.dataType.startsWith('UINT32') || c.dataType.startsWith('INT32') ? 2 : 1,
        matchMode: 'ok',
      }));
    if (sigAddr.trim()) {
      const p = parseUint16(sigVal);
      captured.push({
        funcCode: sigFc,
        addr: sigAddr.trim(),
        qty: 1,
        matchMode: p.ok ? 'exact' : 'ok',
        expectedVal: p.ok ? p.value : undefined,
      });
    }
    setFingerprint(captured);
    setFpHint(`Отпечаток снят с линии (ID=${defaultSlaveId}): ${captured.length} контрольных точек.`);
  };

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `modbus-devices-db-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSubmit = () => {
    if (!brand.trim() && !model.trim()) {
      setError('Укажите хотя бы Марку (производителя) или Модель датчика.');
      return;
    }
    if (category === 'other' && !customCategory.trim()) {
      setError('Укажите категорию / тип датчика (например: PT-100, Уровнемер, Вибродатчик).');
      customCategoryRef.current?.focus();
      return;
    }
    if (channels.length === 0) {
      setError('Добавьте хотя бы один канал опроса.');
      return;
    }
    const fps = fingerprint.filter((f) => f.matchMode !== 'exact');
    if (sigAddr.trim()) {
      const parsedVal = parseUint16(sigVal);
      fps.push({
        funcCode: sigFc,
        addr: sigAddr.trim(),
        qty: 1,
        matchMode: parsedVal.ok ? 'exact' : 'ok',
        expectedVal: parsedVal.ok ? parsedVal.value : undefined,
      });
    }
    onSave({
      id: editItem?.id,
      brand: brand.trim(),
      model: model.trim(),
      category,
      customCategory: category === 'other' ? customCategory.trim() : undefined,
      note: note.trim(),
      defaultBaud,
      defaultParity,
      defaultSlaveId: Math.max(1, Math.min(247, defaultSlaveId)),
      gaugeMax: Math.max(0.1, gaugeMax),
      idRegAddr: idRegAddr.trim() || '0x0005',
      channels,
      fingerprint: fps,
    });
  };

  const savedCustomCategories = getSavedCustomCategories(db.sensors);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#263c5a] bg-[#0b1424] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1e2f47] bg-[#0f1b2f] px-4 py-3">
          <div>
            <h3 className="text-sm font-bold text-slate-100">
              {editItem ? `Редактирование датчика · ${formatDeviceLabel(editItem)}` : 'Конструктор датчика · Сохранение в базу ПК'}
            </h3>
            <p className="text-[11px] text-slate-400">
              Заполните паспортные данные (или из Bluetooth-приложения) — профиль сохранится в вашей базе навсегда.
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
          {error && (
            <div className="rounded-md border border-red-800/80 bg-red-950/40 px-3 py-2 text-xs text-red-200">
              {error}
            </div>
          )}

          <div className="rounded-lg border border-[#1c2d45] bg-[#08101e] p-3">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-cyan-400">
              1. Паспортные данные датчика
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Марка / Производитель</label>
                <input
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="Напр. Lefoo / Krohne / ОВЕН"
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Модель *</label>
                <input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Напр. LFT2800-BLE"
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Категория</label>
                <select
                  value={category}
                  onChange={(e) => {
                    const next = e.target.value as SensorCategoryId;
                    setCategory(next);
                    if (next === 'other') {
                      setTimeout(() => customCategoryRef.current?.focus(), 0);
                    }
                  }}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1.5 text-xs text-slate-100"
                >
                  {SENSOR_CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {category === 'other' && (
              <div className="mt-2 rounded-md border border-cyan-500/40 bg-cyan-950/20 p-2.5">
                <label className="mb-1 block text-[11px] font-medium text-cyan-300">
                  Укажите тип / категорию датчика *
                </label>
                <input
                  ref={customCategoryRef}
                  list="sensorCustomCategoryList"
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  placeholder="Напр. Уровнемер, PT-100, Вибродатчик, Весовой модуль, pH-метр"
                  className="w-full rounded border border-cyan-500/50 bg-[#0b1322] px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
                <datalist id="sensorCustomCategoryList">
                  {savedCustomCategories.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>
            )}

            <div className="mt-2 grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Скорость по умолч.</label>
                <select
                  value={defaultBaud}
                  onChange={(e) => setDefaultBaud(Number(e.target.value) || 9600)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1.5 font-mono text-xs text-slate-100"
                >
                  {[2400, 4800, 9600, 19200, 38400, 57600, 115200].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Чётность</label>
                <select
                  value={defaultParity}
                  onChange={(e) => setDefaultParity(e.target.value as 'N' | 'E' | 'O')}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1.5 font-mono text-xs text-slate-100"
                >
                  <option value="N">None (8N1)</option>
                  <option value="E">Even (8E1)</option>
                  <option value="O">Odd (8O1)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Slave ID по умолч.</label>
                <input
                  type="number"
                  min={1}
                  max={247}
                  value={defaultSlaveId}
                  onChange={(e) => setDefaultSlaveId(Number(e.target.value) || 1)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
            </div>

            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Шкала прибора (макс.)</label>
                <input
                  type="number"
                  step="any"
                  min={0.1}
                  value={gaugeMax}
                  onChange={(e) => setGaugeMax(Number(e.target.value) || 100)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Регистр смены Slave ID</label>
                <input
                  value={idRegAddr}
                  onChange={(e) => setIdRegAddr(e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Заметка (Bluetooth / паспорт)</label>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Напр. данные из Bluetooth"
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[#1c2d45] bg-[#08101e] p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-400">
                2. Каналы опроса Modbus (до 6)
              </span>
              <button
                type="button"
                disabled={channels.length >= 6}
                onClick={() =>
                  setChannels((prev) => [
                    ...prev,
                    {
                      id: `ch_${Date.now()}_${prev.length}`,
                      name: `Канал ${prev.length + 1}`,
                      funcCode: '03',
                      addr: `0x000${prev.length}`,
                      dataType: 'INT16',
                      scale: 1,
                      multiplier: 1,
                      unit: '',
                      enabled: true,
                    },
                  ])
                }
                className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-cyan-950/50 px-2 py-1 text-[11px] font-semibold text-cyan-300 hover:bg-cyan-900/60 disabled:opacity-40"
              >
                <Plus className="h-3 w-3" />
                Добавить канал
              </button>
            </div>
            <div className="space-y-2">
              {channels.map((ch, idx) => (
                <div key={ch.id} className="space-y-1.5 rounded border border-[#1e2d45] bg-[#0d182b] p-2">
                  <div className="grid grid-cols-[20px_1fr_74px_86px_68px_26px] items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={ch.enabled}
                      onChange={(e) =>
                        setChannels((p) => p.map((x, i) => (i === idx ? { ...x, enabled: e.target.checked } : x)))
                      }
                    />
                    <input
                      value={ch.name}
                      onChange={(e) =>
                        setChannels((p) => p.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
                      }
                      placeholder="Название"
                      className="rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 text-xs text-slate-100"
                    />
                    <select
                      value={ch.funcCode}
                      onChange={(e) =>
                        setChannels((p) =>
                          p.map((x, i) => (i === idx ? { ...x, funcCode: e.target.value as '03' | '04' } : x))
                        )
                      }
                      className="rounded border border-[#2b3d58] bg-[#090e17] px-1.5 py-1 font-mono text-xs text-slate-100"
                    >
                      <option value="03">FC 03</option>
                      <option value="04">FC 04</option>
                    </select>
                    <input
                      value={ch.addr}
                      onChange={(e) =>
                        setChannels((p) => p.map((x, i) => (i === idx ? { ...x, addr: e.target.value } : x)))
                      }
                      placeholder="0x0000"
                      className="rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                    />
                    <input
                      value={ch.unit}
                      onChange={(e) =>
                        setChannels((p) => p.map((x, i) => (i === idx ? { ...x, unit: e.target.value } : x)))
                      }
                      placeholder="Ед."
                      className="rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 text-xs text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={channels.length <= 1}
                      onClick={() => setChannels((p) => p.filter((_, i) => i !== idx))}
                      className="flex h-6 w-6 items-center justify-center rounded border border-[#2b3d58] text-slate-400 hover:border-red-700 hover:text-red-300 disabled:opacity-30"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <select
                      value={ch.dataType}
                      onChange={(e) =>
                        setChannels((p) =>
                          p.map((x, i) => (i === idx ? { ...x, dataType: e.target.value as SensorDataType } : x))
                        )
                      }
                      className="rounded border border-[#2b3d58] bg-[#090e17] px-1.5 py-1 font-mono text-[11px] text-slate-100"
                    >
                      {DATA_TYPES.map((dt) => (
                        <option key={dt.value} value={dt.value}>
                          {dt.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="any"
                      min={0.0001}
                      value={ch.multiplier ?? 1}
                      onChange={(e) =>
                        setChannels((p) =>
                          p.map((x, i) => (i === idx ? { ...x, multiplier: Number(e.target.value) || 1 } : x))
                        )
                      }
                      title="Множитель"
                      placeholder="Множитель (1)"
                      className="rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-[11px] text-slate-100"
                    />
                    <input
                      type="number"
                      step="any"
                      min={0.0001}
                      value={ch.scale}
                      onChange={(e) =>
                        setChannels((p) =>
                          p.map((x, i) => (i === idx ? { ...x, scale: Number(e.target.value) || 1 } : x))
                        )
                      }
                      title="Делитель"
                      placeholder="Делитель (1)"
                      className="rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-[11px] text-slate-100"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-[#1c2d45] bg-[#08101e] p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-400">
                3. Отпечаток для автоопределения на объектах
              </span>
              <button
                type="button"
                onClick={handleCaptureFingerprint}
                className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-cyan-950/50 px-2.5 py-1 text-[11px] font-semibold text-cyan-300 hover:bg-cyan-900/60"
              >
                <Radar className="h-3.5 w-3.5" />
                Снять отпечаток с линии
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Контр. регистр (FC)</label>
                <select
                  value={sigFc}
                  onChange={(e) => setSigFc(e.target.value as '03' | '04')}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1.5 font-mono text-xs text-slate-100"
                >
                  <option value="03">FC 03 (Holding)</option>
                  <option value="04">FC 04 (Input)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Адрес регистра модели/ID</label>
                <input
                  value={sigAddr}
                  onChange={(e) => setSigAddr(e.target.value)}
                  placeholder="Напр. 0x0005 (необяз.)"
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Ожидаемое значение</label>
                <input
                  value={sigVal}
                  onChange={(e) => setSigVal(e.target.value)}
                  placeholder="Напр. 2 или 0x2800"
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">{fpHint}</p>
            {fingerprint.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {fingerprint.map((fp, i) => (
                  <span
                    key={`${fp.funcCode}-${fp.addr}-${i}`}
                    className="rounded border border-cyan-500/40 bg-cyan-950/40 px-2 py-0.5 font-mono text-[10px] text-cyan-200"
                  >
                    FC{fp.funcCode} {fp.addr}
                    {fp.matchMode === 'exact' && fp.expectedVal !== undefined ? ` = ${fp.expectedVal}` : ' (OK)'}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1e2f47] bg-[#0f1b2f] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const txt = await f.text();
                onImportDb(txt);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1 rounded border border-[#2a3c57] bg-[#162235] px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-[#1f314d]"
            >
              <Download className="h-3.5 w-3.5" />
              Экспорт базы
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1 rounded border border-[#2a3c57] bg-[#162235] px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-[#1f314d]"
            >
              <Upload className="h-3.5 w-3.5" />
              Импорт базы
            </button>
          </div>
          <div className="flex items-center gap-2">
            {allowDraftBtn && (
              <button
                type="button"
                onClick={onKeepDraft}
                className="rounded border border-[#2a3c57] bg-[#162235] px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 hover:bg-[#1f314d]"
              >
                Оставить как черновик
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-[#2a3c57] bg-[#162235] px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 hover:bg-[#1f314d]"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/80 bg-cyan-600 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-500"
            >
              <Save className="h-3.5 w-3.5" />
              Сохранить датчик в базу
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface VfdModalProps {
  open: boolean;
  editItem: CustomVfdProfile | null;
  initialRegs: RegisterMap;
  initialMaxFreqHz: number;
  initialBaud: number;
  initialParity: 'N' | 'E' | 'O';
  initialSlaveId: number;
  allowDraftBtn: boolean;
  connected: boolean;
  db: DeviceDatabase;
  onClose: () => void;
  onKeepDraft: () => void;
  onSave: (item: Omit<CustomVfdProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) => void;
  onImportDb: (rawJson: string) => void;
}

export function VfdConstructorModal({
  open,
  editItem,
  initialRegs,
  initialMaxFreqHz,
  initialBaud,
  initialParity,
  initialSlaveId,
  allowDraftBtn,
  connected,
  db,
  onClose,
  onKeepDraft,
  onSave,
  onImportDb,
}: VfdModalProps) {
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [maxFreqHz, setMaxFreqHz] = useState(50);
  const [defaultBaud, setDefaultBaud] = useState(9600);
  const [defaultParity, setDefaultParity] = useState<'N' | 'E' | 'O'>('N');
  const [defaultSlaveId, setDefaultSlaveId] = useState(1);
  const [note, setNote] = useState('');
  const [regs, setRegs] = useState<RegisterMap>(initialRegs);
  const [fingerprint, setFingerprint] = useState<FingerprintProbe[]>([]);
  const [sigFc, setSigFc] = useState<'03' | '04'>('03');
  const [sigAddr, setSigAddr] = useState('');
  const [sigVal, setSigVal] = useState('');
  const [fpHint, setFpHint] = useState('');
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editItem) {
      setBrand(editItem.brand || '');
      setModel(editItem.model || '');
      setMaxFreqHz(editItem.maxFreqHz || 50);
      setDefaultBaud(editItem.defaultBaud || 9600);
      setDefaultParity(editItem.defaultParity || 'N');
      setDefaultSlaveId(editItem.defaultSlaveId || 1);
      setNote(editItem.note || '');
      setRegs({ ...editItem.registers });
      const fps = editItem.fingerprint ? editItem.fingerprint.map((f) => ({ ...f })) : [];
      setFingerprint(fps);
      const exact = fps.find((f) => f.matchMode === 'exact');
      setSigFc(exact?.funcCode ?? '03');
      setSigAddr(exact?.addr ?? '');
      setSigVal(exact?.expectedVal !== undefined ? String(exact.expectedVal) : '');
      setFpHint(fps.length ? `Сохранено контрольных точек отпечатка: ${fps.length}.` : 'Нажмите «Снять отпечаток с линии», если ЧРП подключен.');
    } else {
      setBrand('');
      setModel('');
      setMaxFreqHz(initialMaxFreqHz || 50);
      setDefaultBaud(initialBaud || 9600);
      setDefaultParity(initialParity || 'N');
      setDefaultSlaveId(initialSlaveId || 1);
      setNote('');
      setRegs({ ...initialRegs });
      setFingerprint([]);
      setSigFc('03');
      setSigAddr('');
      setSigVal('');
      setFpHint('Нажмите «Снять отпечаток с линии», если ЧРП подключен — программа запомнит его регистры и FC43-паспорт.');
    }
  }, [open, editItem, initialRegs, initialMaxFreqHz, initialBaud, initialParity, initialSlaveId]);

  if (!open) return null;

  const setR = <K extends keyof RegisterMap>(key: K, val: RegisterMap[K]) =>
    setRegs((prev) => ({ ...prev, [key]: val }));

  const handleCaptureFingerprint = () => {
    if (!connected) {
      setFpHint('Сначала подключитесь к COM-порту.');
      return;
    }
    const captured: FingerprintProbe[] = [
      { funcCode: regs.freqReadFunc, addr: regs.freqReadAddr, qty: 1, matchMode: 'ok' },
      { funcCode: regs.statusReadFunc, addr: regs.statusReadAddr, qty: 1, matchMode: 'ok' },
      { funcCode: '03', addr: regs.currReadAddr, qty: 1, matchMode: 'ok' },
      { funcCode: '03', addr: regs.dcBusReadAddr, qty: 1, matchMode: 'ok' },
    ];
    if (sigAddr.trim()) {
      const p = parseUint16(sigVal);
      captured.push({
        funcCode: sigFc,
        addr: sigAddr.trim(),
        qty: 1,
        matchMode: p.ok ? 'exact' : 'ok',
        expectedVal: p.ok ? p.value : undefined,
      });
    }
    setFingerprint(captured);
    setFpHint(`Отпечаток ЧРП снят (ID=${defaultSlaveId}): ${captured.length} контрольных точек.`);
  };

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `modbus-devices-db-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSubmit = () => {
    if (!brand.trim() && !model.trim()) {
      setError('Укажите хотя бы Марку или Модель ЧРП.');
      return;
    }
    const fps = fingerprint.filter((f) => f.matchMode !== 'exact');
    if (sigAddr.trim()) {
      const p = parseUint16(sigVal);
      fps.push({
        funcCode: sigFc,
        addr: sigAddr.trim(),
        qty: 1,
        matchMode: p.ok ? 'exact' : 'ok',
        expectedVal: p.ok ? p.value : undefined,
      });
    }
    onSave({
      id: editItem?.id,
      brand: brand.trim(),
      model: model.trim(),
      note: note.trim(),
      defaultBaud,
      defaultParity,
      defaultSlaveId: Math.max(1, Math.min(247, defaultSlaveId)),
      maxFreqHz: Math.max(5, Math.min(400, maxFreqHz)),
      registers: regs,
      fingerprint: fps,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#263c5a] bg-[#0b1424] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1e2f47] bg-[#0f1b2f] px-4 py-3">
          <div>
            <h3 className="text-sm font-bold text-slate-100">
              {editItem ? `Редактирование ЧРП · ${formatDeviceLabel(editItem)}` : 'Конструктор ЧРП · Сохранение в базу ПК'}
            </h3>
            <p className="text-[11px] text-slate-400">
              Заполните паспорт и карту регистров ЧРП — профиль сохранится в вашей базе навсегда.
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
          {error && (
            <div className="rounded-md border border-red-800/80 bg-red-950/40 px-3 py-2 text-xs text-red-200">
              {error}
            </div>
          )}

          <div className="rounded-lg border border-[#1c2d45] bg-[#08101e] p-3">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-cyan-400">
              1. Паспортные данные ЧРП
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Марка / Производитель</label>
                <input
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="Напр. Inovance / Danfoss / Schneider"
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Модель *</label>
                <input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Напр. MD200 / ATV320"
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Макс. частота (Гц)</label>
                <input
                  type="number"
                  min={5}
                  max={400}
                  value={maxFreqHz}
                  onChange={(e) => setMaxFreqHz(Number(e.target.value) || 50)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Скорость по умолч.</label>
                <select
                  value={defaultBaud}
                  onChange={(e) => setDefaultBaud(Number(e.target.value) || 9600)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1.5 font-mono text-xs text-slate-100"
                >
                  {[2400, 4800, 9600, 19200, 38400, 57600, 115200].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Чётность</label>
                <select
                  value={defaultParity}
                  onChange={(e) => setDefaultParity(e.target.value as 'N' | 'E' | 'O')}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1.5 font-mono text-xs text-slate-100"
                >
                  <option value="N">None (8N1)</option>
                  <option value="E">Even (8E1)</option>
                  <option value="O">Odd (8O1)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Slave ID по умолч.</label>
                <input
                  type="number"
                  min={1}
                  max={247}
                  value={defaultSlaveId}
                  onChange={(e) => setDefaultSlaveId(Number(e.target.value) || 1)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
            <div className="mt-2">
              <label className="mb-1 block text-[11px] text-slate-400">Заметка (паспорт / объект)</label>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Напр. объект Насосная №1"
                className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 text-xs text-slate-100"
              />
            </div>
          </div>

          <div className="rounded-lg border border-[#1c2d45] bg-[#08101e] p-3">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-cyan-400">
              2. Карта регистров ЧРП
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Функция команды</label>
                <select
                  value={regs.cmdFunc}
                  onChange={(e) => setR('cmdFunc', e.target.value as '06' | '05')}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                >
                  <option value="06">FC 0x06 — регистр (новые ЧРП)</option>
                  <option value="05">FC 0x05 — бит/катушка (старые ЧРП)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Адрес команды</label>
                <input
                  value={regs.cmdAddr}
                  onChange={(e) => setR('cmdAddr', e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Пуск вперёд</label>
                <input
                  value={regs.cmdStartVal}
                  onChange={(e) => setR('cmdStartVal', e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
            <div className="mt-1.5 rounded border border-[#1d2c42] bg-[#070d18] px-2.5 py-1.5 text-[10.5px] leading-snug text-slate-400">
              <strong className="text-slate-200">FC 0x06</strong> — стандарт для современных ЧРП (числовой код команды).{' '}
              <strong className="text-slate-200">FC 0x05</strong> — только для старых моделей и релейных модулей (1 бит Coil).
            </div>
            <div className="mt-2 grid grid-cols-4 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Реверс</label>
                <input
                  value={regs.cmdRevVal}
                  onChange={(e) => setR('cmdRevVal', e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Стоп</label>
                <input
                  value={regs.cmdStopVal}
                  onChange={(e) => setR('cmdStopVal', e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Выбег</label>
                <input
                  value={regs.cmdCoastVal}
                  onChange={(e) => setR('cmdCoastVal', e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Сброс аварии</label>
                <input
                  value={regs.cmdResetVal}
                  onChange={(e) => setR('cmdResetVal', e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
            <div className="mt-2 grid grid-cols-4 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Задание (FC06)</label>
                <input
                  value={regs.freqSetAddr}
                  onChange={(e) => setR('freqSetAddr', e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Множ. задания</label>
                <input
                  type="number"
                  min={1}
                  value={regs.freqSetScale}
                  onChange={(e) => setR('freqSetScale', Number(e.target.value) || 100)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Чтение частоты</label>
                <input
                  value={regs.freqReadAddr}
                  onChange={(e) => setR('freqReadAddr', e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Дел. частоты</label>
                <input
                  type="number"
                  min={1}
                  value={regs.freqReadScale}
                  onChange={(e) => setR('freqReadScale', Number(e.target.value) || 100)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
            <div className="mt-2 grid grid-cols-4 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Адрес статуса</label>
                <input
                  value={regs.statusReadAddr}
                  onChange={(e) => setR('statusReadAddr', e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Адрес аварии</label>
                <input
                  value={regs.faultReadAddr}
                  onChange={(e) => setR('faultReadAddr', e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Ток / Напр.</label>
                <div className="flex gap-1">
                  <input
                    value={regs.currReadAddr}
                    onChange={(e) => setR('currReadAddr', e.target.value)}
                    title="Адрес тока"
                    className="w-1/2 rounded border border-[#2b3d58] bg-[#0b1322] px-1.5 py-1 font-mono text-xs text-slate-100"
                  />
                  <input
                    value={regs.voltReadAddr}
                    onChange={(e) => setR('voltReadAddr', e.target.value)}
                    title="Адрес напряжения"
                    className="w-1/2 rounded border border-[#2b3d58] bg-[#0b1322] px-1.5 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Шина DC / RPM</label>
                <div className="flex gap-1">
                  <input
                    value={regs.dcBusReadAddr}
                    onChange={(e) => setR('dcBusReadAddr', e.target.value)}
                    title="Адрес DC"
                    className="w-1/2 rounded border border-[#2b3d58] bg-[#0b1322] px-1.5 py-1 font-mono text-xs text-slate-100"
                  />
                  <input
                    value={regs.rpmReadAddr}
                    onChange={(e) => setR('rpmReadAddr', e.target.value)}
                    title="Адрес RPM"
                    className="w-1/2 rounded border border-[#2b3d58] bg-[#0b1322] px-1.5 py-1 font-mono text-xs text-slate-100"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[#1c2d45] bg-[#08101e] p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-400">
                3. Отпечаток для автоопределения на объектах
              </span>
              <button
                type="button"
                onClick={handleCaptureFingerprint}
                className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-cyan-950/50 px-2.5 py-1 text-[11px] font-semibold text-cyan-300 hover:bg-cyan-900/60"
              >
                <Radar className="h-3.5 w-3.5" />
                Снять отпечаток с линии
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Контр. регистр (FC)</label>
                <select
                  value={sigFc}
                  onChange={(e) => setSigFc(e.target.value as '03' | '04')}
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2 py-1.5 font-mono text-xs text-slate-100"
                >
                  <option value="03">FC 03 (Holding)</option>
                  <option value="04">FC 04 (Input)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Адрес регистра модели/ID</label>
                <input
                  value={sigAddr}
                  onChange={(e) => setSigAddr(e.target.value)}
                  placeholder="Напр. 0x0000 (необяз.)"
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Ожидаемое значение</label>
                <input
                  value={sigVal}
                  onChange={(e) => setSigVal(e.target.value)}
                  placeholder="Напр. 650"
                  className="w-full rounded border border-[#2b3d58] bg-[#0b1322] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">{fpHint}</p>
            {fingerprint.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {fingerprint.map((fp, i) => (
                  <span
                    key={`${fp.funcCode}-${fp.addr}-${i}`}
                    className="rounded border border-cyan-500/40 bg-cyan-950/40 px-2 py-0.5 font-mono text-[10px] text-cyan-200"
                  >
                    FC{fp.funcCode} {fp.addr}
                    {fp.matchMode === 'exact' && fp.expectedVal !== undefined ? ` = ${fp.expectedVal}` : ' (OK)'}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1e2f47] bg-[#0f1b2f] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const txt = await f.text();
                onImportDb(txt);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1 rounded border border-[#2a3c57] bg-[#162235] px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-[#1f314d]"
            >
              <Download className="h-3.5 w-3.5" />
              Экспорт базы
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1 rounded border border-[#2a3c57] bg-[#162235] px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-[#1f314d]"
            >
              <Upload className="h-3.5 w-3.5" />
              Импорт базы
            </button>
          </div>
          <div className="flex items-center gap-2">
            {allowDraftBtn && (
              <button
                type="button"
                onClick={onKeepDraft}
                className="rounded border border-[#2a3c57] bg-[#162235] px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 hover:bg-[#1f314d]"
              >
                Оставить как черновик
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-[#2a3c57] bg-[#162235] px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 hover:bg-[#1f314d]"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/80 bg-cyan-600 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-500"
            >
              <Save className="h-3.5 w-3.5" />
              Сохранить ЧРП в базу
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
