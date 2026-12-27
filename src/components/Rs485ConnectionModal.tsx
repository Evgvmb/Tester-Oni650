import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Cpu,
  Download,
  Network,
  Plug,
  RefreshCw,
  Server,
  Trash2,
  Unplug,
  Upload,
  X,
} from 'lucide-react';
import { AppConfig } from '../lib/modbusSim';
import { DeviceSnapshot } from '../lib/snapshotSim';

interface Rs485ConnectionModalProps {
  open: boolean;
  onClose: () => void;
  cfg: AppConfig;
  setCfg: React.Dispatch<React.SetStateAction<AppConfig>>;
  connected: boolean;
  activeMode: 'rtu' | 'tcp' | 'sim';
  availablePorts: string[];
  onRefreshPorts: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  statusMsg: { text: string; tone: 'idle' | 'ok' | 'err' };
  simSnapshots: DeviceSnapshot[];
  onLoadSimTemplate: (tpl: 'oni_a650' | 'sensor_lft2800' | 'ebyte_m31' | 'warehouse_demo') => void;
  onImportSnapshots: (files: FileList) => void;
  onExportSnapshot: (slaveId: number | 'all') => void;
  onToggleSnapshotFlag: (slaveId: number, field: 'livePhysics' | 'singleWordOnly', val: boolean) => void;
  onSelectSnapshotDevice: (snap: DeviceSnapshot) => void;
  onDeleteSnapshot: (slaveId: number | 'all') => void;
  onCaptureCurrentSnapshot: (opts: { kind: 'vfd' | 'sensor'; slaveId: number; name: string; livePhysics: boolean }) => void;
  onDownloadWindowsZip: () => void;
}

export function Rs485ConnectionModal({
  open,
  onClose,
  cfg,
  setCfg,
  connected,
  activeMode,
  availablePorts,
  onRefreshPorts,
  onConnect,
  onDisconnect,
  statusMsg,
  simSnapshots,
  onLoadSimTemplate,
  onImportSnapshots,
  onExportSnapshot,
  onToggleSnapshotFlag,
  onSelectSnapshotDevice,
  onDeleteSnapshot,
  onCaptureCurrentSnapshot,
  onDownloadWindowsZip,
}: Rs485ConnectionModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [capKind, setCapKind] = useState<'vfd' | 'sensor'>('vfd');
  const [capName, setCapName] = useState('');
  const [capLive, setCapLive] = useState(true);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isTcpTab = cfg.connectionMode === 'tcp';
  const isSimTab = cfg.connectionMode === 'sim';
  const sameTransportConnected = connected && activeMode === cfg.connectionMode;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="rs485-modal-title"
    >
      <div
        className={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-xl border border-[#2a3f5f] bg-[#0e1522] shadow-2xl transition-all ${
          isSimTab ? 'max-w-[700px]' : 'max-w-[540px]'
        }`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#1e2d45] bg-[#121c2c] px-5 py-3.5">
          <div>
            <h2 id="rs485-modal-title" className="flex items-center gap-2 text-sm font-bold text-slate-50">
              {isSimTab ? (
                <Cpu className="h-4 w-4 text-purple-400" />
              ) : isTcpTab ? (
                <Network className="h-4 w-4 text-cyan-400" />
              ) : (
                <Plug className="h-4 w-4 text-cyan-400" />
              )}
              Подключение Modbus (RS-485 / TCP / Симуляция)
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Общий канал для ЧРП, датчиков Modbus, параметров, сканера и офлайн-симуляции по снимкам.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно подключения"
            className="rounded border border-[#2a3c57] bg-[#172233] p-1 text-slate-300 transition-colors hover:bg-[#1f2e45] hover:text-slate-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3.5 overflow-y-auto px-5 py-4">
          {/* Переключатель протокола RTU / TCP / Симуляция */}
          <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-[#1e2c40] bg-[#080d15] p-1">
            <button
              type="button"
              onClick={() => setCfg((p) => ({ ...p, connectionMode: 'rtu' }))}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-semibold transition-colors ${
                cfg.connectionMode === 'rtu'
                  ? 'border border-cyan-500/40 bg-[#1a2940] text-cyan-200'
                  : 'border border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Plug className="h-3.5 w-3.5 shrink-0" />
              <span>RS-485 (RTU)</span>
            </button>
            <button
              type="button"
              onClick={() => setCfg((p) => ({ ...p, connectionMode: 'tcp' }))}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-semibold transition-colors ${
                isTcpTab
                  ? 'border border-cyan-500/40 bg-[#1a2940] text-cyan-200'
                  : 'border border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Network className="h-3.5 w-3.5 shrink-0" />
              <span>Modbus TCP</span>
            </button>
            <button
              type="button"
              onClick={() => setCfg((p) => ({ ...p, connectionMode: 'sim' }))}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-semibold transition-colors ${
                isSimTab
                  ? 'border border-purple-400/60 bg-purple-950/60 text-purple-200'
                  : 'border border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Cpu className="h-3.5 w-3.5 shrink-0" />
              <span>Симуляция</span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-md border border-[#1e2c40] bg-[#090e17] px-3 py-2 text-xs">
            <span
              className={`font-mono font-medium ${
                connected
                  ? activeMode === 'sim'
                    ? 'text-purple-300'
                    : 'text-emerald-400'
                  : 'text-slate-400'
              }`}
            >
              {connected
                ? activeMode === 'sim'
                  ? `● SIM: Виртуальная шина (${simSnapshots.length} устр.) · ЧРП ID ${cfg.slaveId}`
                  : activeMode === 'tcp'
                  ? `● TCP: ${cfg.tcpHost}:${cfg.tcpPort} · Unit ID ${cfg.slaveId}`
                  : `● RS-485: ${cfg.port} · ${cfg.baudRate} ${cfg.dataBits}${cfg.parity}${cfg.stopBits}`
                : '○ Подключение не активно'}
            </span>
            {cfg.connectionMode === 'rtu' && (
              <button
                type="button"
                onClick={onRefreshPorts}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1f2e45]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Обновить порты
              </button>
            )}
          </div>

          {cfg.connectionMode === 'rtu' && (
            <>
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
                    className="w-28 rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="modalBaudRate" className="mb-1 block text-xs text-slate-400">
                    Скорость (бод)
                  </label>
                  <select
                    id="modalBaudRate"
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
                  <label htmlFor="modalParity" className="mb-1 block text-xs text-slate-400">
                    Четность
                  </label>
                  <select
                    id="modalParity"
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

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label htmlFor="modalStopBits" className="mb-1 block text-xs text-slate-400">
                    Стоп-бит
                  </label>
                  <select
                    id="modalStopBits"
                    value={cfg.stopBits}
                    onChange={(e) => setCfg((p) => ({ ...p, stopBits: Number(e.target.value) as 1 | 2 }))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  >
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="modalDataBits" className="mb-1 block text-xs text-slate-400">
                    Биты
                  </label>
                  <select
                    id="modalDataBits"
                    value={cfg.dataBits}
                    onChange={(e) => setCfg((p) => ({ ...p, dataBits: Number(e.target.value) }))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  >
                    <option value={8}>8</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="modalSlaveId" className="mb-1 block text-xs text-slate-400">
                    Slave ID ЧРП
                  </label>
                  <input
                    id="modalSlaveId"
                    type="number"
                    min={1}
                    max={247}
                    value={cfg.slaveId}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, slaveId: Math.max(1, Math.min(247, Number(e.target.value) || 1)) }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
              </div>
            </>
          )}

          {isTcpTab && (
            <>
              <div className="grid grid-cols-[1fr_105px_95px] gap-2.5">
                <div>
                  <label htmlFor="modalTcpHost" className="mb-1 block text-xs text-slate-400">
                    IP-адрес устройства / шлюза
                  </label>
                  <input
                    id="modalTcpHost"
                    type="text"
                    value={cfg.tcpHost}
                    onChange={(e) => setCfg((p) => ({ ...p, tcpHost: e.target.value }))}
                    placeholder="192.168.1.10"
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="modalTcpPort" className="mb-1 block text-xs text-slate-400">
                    TCP порт
                  </label>
                  <input
                    id="modalTcpPort"
                    type="number"
                    min={1}
                    max={65535}
                    value={cfg.tcpPort}
                    onChange={(e) =>
                      setCfg((p) => ({
                        ...p,
                        tcpPort: Math.max(1, Math.min(65535, Number(e.target.value) || 502)),
                      }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="modalTcpUnitId" className="mb-1 block text-xs text-slate-400">
                    Unit ID ЧРП
                  </label>
                  <input
                    id="modalTcpUnitId"
                    type="number"
                    min={0}
                    max={255}
                    value={cfg.slaveId}
                    onChange={(e) =>
                      setCfg((p) => ({
                        ...p,
                        slaveId: Math.max(0, Math.min(255, Number(e.target.value) || 0)),
                      }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
              </div>
              <div className="rounded-md border border-sky-900/60 bg-sky-950/25 px-3 py-2 text-[11px] leading-relaxed text-sky-200/90">
                Поддерживаются прямые Ethernet-устройства (Unit ID 1 / 255 / 0) и шлюзы Ethernet ↔ RS-485 (Moxa, ОВЕН
                ЕКОН, Waveshare). Не знаете IP? Откройте вкладку «Сканер Modbus» → «Поиск по IP (Modbus TCP)».
              </div>
            </>
          )}

          {isSimTab && (
            <div className="space-y-3">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    onImportSnapshots(e.target.files);
                    e.target.value = '';
                  }
                }}
              />

              {/* 1. Виртуальная шина (Вариант А + Вариант Б) */}
              <div className="rounded-lg border border-[#243652] bg-[#08101c] p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
                    <span>1. Виртуальная шина (Вариант А + Б)</span>
                    <span className="rounded border border-purple-500/40 bg-purple-950/50 px-1.5 py-0.5 font-mono text-[10px] text-purple-200">
                      {simSnapshots.length} устр.
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded border border-[#2b3d58] bg-[#142033] px-2 py-1 text-[11px] font-semibold text-slate-200 hover:bg-[#1c2d47]"
                    >
                      <Upload className="h-3 w-3" />
                      Импорт .json
                    </button>
                    <button
                      type="button"
                      onClick={() => onExportSnapshot('all')}
                      className="inline-flex items-center gap-1 rounded border border-[#2b3d58] bg-[#142033] px-2 py-1 text-[11px] font-semibold text-slate-200 hover:bg-[#1c2d47]"
                    >
                      <Download className="h-3 w-3" />
                      Экспорт всех
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSnapshot('all')}
                      className="inline-flex items-center gap-1 rounded border border-red-900/70 bg-red-950/40 px-2 py-1 text-[11px] font-semibold text-red-200 hover:bg-red-900/50"
                    >
                      Очистить
                    </button>
                  </div>
                </div>

                <div className="mb-2.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onLoadSimTemplate('oni_a650')}
                    className="rounded border border-[#2b3d58] bg-[#111c2d] px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-cyan-500/60"
                  >
                    + ONI A650 (ID 5)
                  </button>
                  <button
                    type="button"
                    onClick={() => onLoadSimTemplate('sensor_lft2800')}
                    className="rounded border border-[#2b3d58] bg-[#111c2d] px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-emerald-500/60"
                  >
                    + Датчик LFT2800 (ID 10)
                  </button>
                  <button
                    type="button"
                    onClick={() => onLoadSimTemplate('ebyte_m31')}
                    className="rounded border border-[#2b3d58] bg-[#111c2d] px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-sky-400/60"
                  >
                    + Модуль I/O Ebyte M31 (ID 1)
                  </button>
                  <button
                    type="button"
                    onClick={() => onLoadSimTemplate('warehouse_demo')}
                    className="rounded border border-cyan-500/50 bg-cyan-950/40 px-2 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-900/50"
                  >
                    + Стенд склада (ID 1,2,3,4,10)
                  </button>
                </div>

                <div className="max-h-[195px] space-y-1.5 overflow-y-auto pr-0.5">
                  {simSnapshots.length === 0 ? (
                    <div className="py-3 text-center text-[11px] text-slate-400">
                      Нет загруженных снимков. Загрузите .json файл из Windows-версии или добавьте готовый шаблон выше.
                    </div>
                  ) : (
                    simSnapshots.map((snap) => (
                      <div
                        key={`${snap.slaveId}_${snap.id}`}
                        className="rounded-md border border-[#1e2f47] bg-[#0c1626] px-2.5 py-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-slate-100">
                            <span className="font-mono font-bold text-cyan-300">ID {snap.slaveId}</span>
                            <span className="font-medium">{snap.name}</span>
                            <span
                              className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                snap.livePhysics
                                  ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-300'
                                  : 'border-amber-500/50 bg-amber-950/40 text-amber-200'
                              }`}
                            >
                              {snap.livePhysics ? 'Живой ЧРП (Вар. Б)' : 'Статика (Вар. А)'}
                            </span>
                            {snap.singleWordOnly && (
                              <span className="rounded border border-sky-500/40 bg-sky-950/40 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                                Single WORD
                              </span>
                            )}
                            <span className="font-mono text-[10px] text-slate-400">
                              HR: {Object.keys(snap.holding || {}).length}
                            </span>
                          </div>
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-3 text-slate-300">
                            {snap.kind === 'vfd' && (
                              <label className="inline-flex cursor-pointer items-center gap-1.5">
                                <input
                                  type="checkbox"
                                  checked={snap.livePhysics}
                                  onChange={(e) => onToggleSnapshotFlag(snap.slaveId, 'livePhysics', e.target.checked)}
                                  className="h-3.5 w-3.5 rounded accent-emerald-400"
                                />
                                <span>Живая физика</span>
                              </label>
                            )}
                            <label className="inline-flex cursor-pointer items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={snap.singleWordOnly}
                                onChange={(e) =>
                                  onToggleSnapshotFlag(snap.slaveId, 'singleWordOnly', e.target.checked)
                                }
                                className="h-3.5 w-3.5 rounded accent-cyan-400"
                              />
                              <span>Single WORD</span>
                            </label>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onSelectSnapshotDevice(snap)}
                              className="rounded border border-cyan-600/50 bg-cyan-950/40 px-2 py-0.5 text-[11px] font-medium text-cyan-200 hover:bg-cyan-900/50"
                            >
                              Выбрать ID
                            </button>
                            <button
                              type="button"
                              onClick={() => onExportSnapshot(snap.slaveId)}
                              className="rounded border border-[#2b3d58] bg-[#142033] px-2 py-0.5 text-[11px] text-slate-200 hover:bg-[#1c2d47]"
                            >
                              .json
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteSnapshot(snap.slaveId)}
                              aria-label="Удалить снимок"
                              className="rounded border border-red-900/70 bg-red-950/40 p-1 text-red-300 hover:bg-red-900/60"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* 2. Сохранить текущее состояние как снимок (.json) */}
              <div className="rounded-lg border border-[#243652] bg-[#08101c] p-3">
                <div className="mb-2 flex items-center gap-2 text-xs font-bold text-slate-100">
                  <Camera className="h-3.5 w-3.5 text-cyan-400" />
                  <span>2. Снять снимок регистров (.json, совместим с Windows .exe)</span>
                </div>
                <div className="grid grid-cols-[1fr_115px_auto] items-end gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">Название снимка</label>
                    <input
                      type="text"
                      value={capName}
                      onChange={(e) => setCapName(e.target.value)}
                      placeholder="Напр. ONI A650 Склад №1"
                      className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">Тип</label>
                    <select
                      value={capKind}
                      onChange={(e) => {
                        const k = e.target.value as 'vfd' | 'sensor';
                        setCapKind(k);
                        setCapLive(k === 'vfd');
                      }}
                      className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                    >
                      <option value="vfd">ЧРП</option>
                      <option value="sensor">Датчик</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onCaptureCurrentSnapshot({
                        kind: capKind,
                        slaveId: capKind === 'sensor' ? cfg.sensor.slaveId : cfg.slaveId,
                        name: capName,
                        livePhysics: capLive,
                      })
                    }
                    className="rounded border border-cyan-500/70 bg-cyan-600 px-2.5 py-1 text-xs font-bold text-slate-950 hover:bg-cyan-500"
                  >
                    Снять и скачать .json
                  </button>
                </div>
              </div>

              {/* 3. Локальный Modbus TCP-сервер (Вариант В) */}
              <div className="rounded-lg border border-purple-800/50 bg-purple-950/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-purple-200">
                    <Server className="h-3.5 w-3.5 text-purple-400" />
                    <span>3. Локальный Modbus TCP-сервер (Вариант В — порт 502 для ПЛК)</span>
                  </div>
                  <button
                    type="button"
                    onClick={onDownloadWindowsZip}
                    className="inline-flex items-center gap-1 rounded border border-cyan-500/70 bg-cyan-600 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-cyan-500"
                  >
                    <Download className="h-3 w-3" />
                    Скачать Windows .exe (ZIP)
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">
                  Браузер не может открывать сетевые порты ПК, поэтому полноценный{' '}
                  <strong className="text-purple-200">Modbus TCP Slave-сервер (0.0.0.0:502 / :5020)</strong> и снятие
                  снимков с реального RS-485 порта встроены в Windows-программу (Go). JSON-снимки полностью совместимы
                  между Windows .exe и Web-версией.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="modalSimSlaveId" className="mb-1 block text-xs text-slate-400">
                {isTcpTab ? 'Unit ID ЧРП' : 'Slave ID ЧРП'}
              </label>
              <input
                id="modalSimSlaveId"
                type="number"
                min={isTcpTab ? 0 : 1}
                max={isTcpTab ? 255 : 247}
                value={cfg.slaveId}
                onChange={(e) =>
                  setCfg((p) => ({
                    ...p,
                    slaveId: Math.max(isTcpTab ? 0 : 1, Math.min(isTcpTab ? 255 : 247, Number(e.target.value) || 1)),
                  }))
                }
                className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="modalTimeoutMs" className="mb-1 block text-xs text-slate-400">
                Таймаут (мс)
              </label>
              <input
                id="modalTimeoutMs"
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
            <div>
              <label htmlFor="modalMaxFreqHz" className="mb-1 block text-xs text-slate-400">
                Макс. шкала ЧРП (Гц)
              </label>
              <input
                id="modalMaxFreqHz"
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
                className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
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
            <span>Авто-СТОП ЧРП при закрытии окна / смене линии</span>
          </label>

          {statusMsg.text && (
            <div
              className={`rounded-md border px-3 py-2 font-mono text-[11px] ${
                statusMsg.tone === 'ok'
                  ? 'border-emerald-800/70 bg-emerald-950/35 text-emerald-300'
                  : statusMsg.tone === 'err'
                  ? 'border-red-800/70 bg-red-950/35 text-red-300'
                  : 'border-[#1e2c40] bg-[#090e17] text-slate-300'
              }`}
            >
              {statusMsg.text}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2.5 border-t border-[#1e2d45] bg-[#121c2c] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[#2b3d58] bg-[#162233] px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1f3047]"
          >
            Закрыть
          </button>

          {sameTransportConnected ? (
            <button
              type="button"
              onClick={onDisconnect}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-md border border-red-900 bg-red-950/70 px-4 py-2 text-sm font-semibold text-red-200 transition-colors hover:bg-red-900/70"
            >
              <Unplug className="h-4 w-4" />
              {isSimTab ? 'Остановить симуляцию' : 'Отключиться'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onConnect}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold transition-colors ${
                isSimTab
                  ? 'border-purple-400 bg-purple-600 text-white hover:bg-purple-500'
                  : 'border-cyan-500 bg-cyan-600 text-slate-950 hover:bg-cyan-500'
              }`}
            >
              {isSimTab ? (
                <Cpu className="h-4 w-4" />
              ) : isTcpTab ? (
                <Network className="h-4 w-4" />
              ) : (
                <Plug className="h-4 w-4" />
              )}
              {connected
                ? isSimTab
                  ? 'Переключиться на Симуляцию'
                  : isTcpTab
                  ? 'Переключиться на Modbus TCP'
                  : 'Переключиться на RS-485'
                : isSimTab
                ? 'Подключиться к виртуальной шине'
                : isTcpTab
                ? 'Подключиться (Modbus TCP)'
                : 'Подключиться (RS-485)'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
