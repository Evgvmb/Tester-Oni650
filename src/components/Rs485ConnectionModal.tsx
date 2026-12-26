import { useEffect } from 'react';
import { Network, Plug, RefreshCw, Unplug, X } from 'lucide-react';
import { AppConfig } from '../lib/modbusSim';

interface Rs485ConnectionModalProps {
  open: boolean;
  onClose: () => void;
  cfg: AppConfig;
  setCfg: React.Dispatch<React.SetStateAction<AppConfig>>;
  connected: boolean;
  activeMode: 'rtu' | 'tcp';
  availablePorts: string[];
  onRefreshPorts: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  statusMsg: { text: string; tone: 'idle' | 'ok' | 'err' };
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
}: Rs485ConnectionModalProps) {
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
      <div className="flex max-h-[92vh] w-full max-w-[510px] flex-col overflow-hidden rounded-xl border border-[#2a3f5f] bg-[#0e1522] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#1e2d45] bg-[#121c2c] px-5 py-3.5">
          <div>
            <h2 id="rs485-modal-title" className="flex items-center gap-2 text-sm font-bold text-slate-50">
              {isTcpTab ? (
                <Network className="h-4 w-4 text-cyan-400" />
              ) : (
                <Plug className="h-4 w-4 text-cyan-400" />
              )}
              Подключение оборудования (RS-485 / Modbus TCP)
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Общий канал для ЧРП, датчиков Modbus, параметров и сканера. Активен один транспорт.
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
          {/* Переключатель протокола RTU / TCP */}
          <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#1e2c40] bg-[#080d15] p-1">
            <button
              type="button"
              onClick={() => setCfg((p) => ({ ...p, connectionMode: 'rtu' }))}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                !isTcpTab
                  ? 'bg-[#1a2940] text-cyan-200 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Plug className="h-3.5 w-3.5" />
              RS-485 (Modbus RTU)
            </button>
            <button
              type="button"
              onClick={() => setCfg((p) => ({ ...p, connectionMode: 'tcp' }))}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                isTcpTab
                  ? 'bg-[#1a2940] text-cyan-200 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Network className="h-3.5 w-3.5" />
              Ethernet (Modbus TCP)
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-md border border-[#1e2c40] bg-[#090e17] px-3 py-2 text-xs">
            <span className={`font-mono font-medium ${connected ? 'text-emerald-400' : 'text-slate-400'}`}>
              {connected
                ? activeMode === 'tcp'
                  ? `● TCP: ${cfg.tcpHost}:${cfg.tcpPort} · Unit ID ${cfg.slaveId}`
                  : `● RS-485: ${cfg.port} · ${cfg.baudRate} ${cfg.dataBits}${cfg.parity}${cfg.stopBits}`
                : '○ Подключение не активно'}
            </span>
            {!isTcpTab && (
              <button
                type="button"
                onClick={onRefreshPorts}
                className="inline-flex items-center gap-1.5 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1f2e45] whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Обновить порты
              </button>
            )}
          </div>

          {!isTcpTab ? (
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
          ) : (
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

          <div className="grid grid-cols-2 gap-2.5">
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
              Отключиться
            </button>
          ) : (
            <button
              type="button"
              onClick={onConnect}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-md border border-cyan-500 bg-cyan-600 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-cyan-500"
            >
              {isTcpTab ? <Network className="h-4 w-4" /> : <Plug className="h-4 w-4" />}
              {connected
                ? isTcpTab
                  ? 'Переключиться на Modbus TCP'
                  : 'Переключиться на RS-485'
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
