import { useCallback, useEffect, useRef, useState } from 'react';
import { Code2, Download, FileSliders, Gauge, Radar, SlidersHorizontal, TableProperties } from 'lucide-react';
import { GO_PROJECT_FILES } from './go-project/files';
import { buildZipBlob } from './lib/zipBuilder';
import {
  AppConfig,
  DEFAULT_CONFIG,
  DEFAULT_SENSOR_CONFIG,
  FaultMode,
  SnifferEntry,
  createInitialVfdState,
  createInitialVirtualSensors,
  formatTimestamp,
  parseUint16,
} from './lib/modbusSim';
import { DeviceDatabase, loadDeviceDb } from './lib/deviceDb';
import { BrandVfdIcon } from './components/BrandVfdIcon';
import { DeveloperEmblemButton, DeveloperSupportModal } from './components/DeveloperEmblemModal';
import { HmiWorkspace } from './components/HmiWorkspace';
import { ParamsBackupWorkspace } from './components/ParamsBackupWorkspace';
import { BusScanHit } from './components/ScanSummaryModal';
import { ScannerWorkspace } from './components/ScannerWorkspace';
import { SensorParamsWorkspace } from './components/SensorParamsWorkspace';
import { SensorsWorkspace } from './components/SensorsWorkspace';
import { SourceCodeViewer } from './components/SourceCodeViewer';

type ActiveView = 'hmi' | 'params' | 'sensors' | 'sensor_params' | 'scanner' | 'source';

const STORAGE_KEY = 'oni_a650_tester_config_v2';

function loadSavedConfig(): AppConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    const savedRegs = parsed.registers ?? ({} as Partial<AppConfig['registers']>);
    const defs = DEFAULT_CONFIG.registers;
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      stopOnClose: parsed.stopOnClose !== false,
      maxFreqHz: parsed.maxFreqHz && parsed.maxFreqHz >= 5 && parsed.maxFreqHz <= 400 ? parsed.maxFreqHz : 50,
      registers: {
        cmdFunc: savedRegs.cmdFunc === '05' ? '05' : defs.cmdFunc,
        cmdAddr: savedRegs.cmdAddr?.trim() || defs.cmdAddr,
        cmdStartVal: savedRegs.cmdStartVal?.trim() || defs.cmdStartVal,
        cmdRevVal: savedRegs.cmdRevVal?.trim() || defs.cmdRevVal,
        cmdStopVal: savedRegs.cmdStopVal?.trim() || defs.cmdStopVal,
        cmdCoastVal: savedRegs.cmdCoastVal?.trim() || defs.cmdCoastVal,
        cmdResetVal: savedRegs.cmdResetVal?.trim() || defs.cmdResetVal,
        freqSetAddr: savedRegs.freqSetAddr?.trim() || defs.freqSetAddr,
        freqSetScale: savedRegs.freqSetScale && savedRegs.freqSetScale > 0 ? savedRegs.freqSetScale : defs.freqSetScale,
        freqReadFunc: savedRegs.freqReadFunc === '04' ? '04' : defs.freqReadFunc,
        freqReadAddr: savedRegs.freqReadAddr?.trim() || defs.freqReadAddr,
        freqReadScale:
          savedRegs.freqReadScale && savedRegs.freqReadScale > 0 ? savedRegs.freqReadScale : defs.freqReadScale,
        statusReadFunc: savedRegs.statusReadFunc === '04' ? '04' : defs.statusReadFunc,
        statusReadAddr: savedRegs.statusReadAddr?.trim() || defs.statusReadAddr,
        faultReadFunc: savedRegs.faultReadFunc === '04' ? '04' : defs.faultReadFunc,
        faultReadAddr: savedRegs.faultReadAddr?.trim() || defs.faultReadAddr,
        currReadAddr: savedRegs.currReadAddr?.trim() || defs.currReadAddr,
        currReadScale: savedRegs.currReadScale && savedRegs.currReadScale > 0 ? savedRegs.currReadScale : defs.currReadScale,
        voltReadAddr: savedRegs.voltReadAddr?.trim() || defs.voltReadAddr,
        voltReadScale: savedRegs.voltReadScale && savedRegs.voltReadScale > 0 ? savedRegs.voltReadScale : defs.voltReadScale,
        dcBusReadAddr: savedRegs.dcBusReadAddr?.trim() || defs.dcBusReadAddr,
        dcBusReadScale: savedRegs.dcBusReadScale && savedRegs.dcBusReadScale > 0 ? savedRegs.dcBusReadScale : defs.dcBusReadScale,
        rpmReadAddr: savedRegs.rpmReadAddr?.trim() || defs.rpmReadAddr,
        rpmReadScale: savedRegs.rpmReadScale && savedRegs.rpmReadScale > 0 ? savedRegs.rpmReadScale : defs.rpmReadScale,
      },
      sensor:
        parsed.sensor && Array.isArray(parsed.sensor.channels) && parsed.sensor.channels.length > 0
          ? (parsed.sensor.preset as string) === 'pressure_rs485'
            ? {
                ...DEFAULT_SENSOR_CONFIG,
                channels: DEFAULT_SENSOR_CONFIG.channels.map((c) => ({ ...c })),
              }
            : {
                preset: parsed.sensor.preset || DEFAULT_SENSOR_CONFIG.preset,
                coriolisModel: parsed.sensor.coriolisModel || DEFAULT_SENSOR_CONFIG.coriolisModel,
                slaveId:
                  parsed.sensor.slaveId >= 1 && parsed.sensor.slaveId <= 247
                    ? parsed.sensor.slaveId
                    : DEFAULT_SENSOR_CONFIG.slaveId,
                gaugeMax: parsed.sensor.gaugeMax > 0 ? parsed.sensor.gaugeMax : DEFAULT_SENSOR_CONFIG.gaugeMax,
                idRegAddr: parsed.sensor.idRegAddr?.trim() || DEFAULT_SENSOR_CONFIG.idRegAddr,
                channels: parsed.sensor.channels,
              }
          : {
              ...DEFAULT_SENSOR_CONFIG,
              channels: DEFAULT_SENSOR_CONFIG.channels.map((c) => ({ ...c })),
            },
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export default function App() {
  const [view, setView] = useState<ActiveView>('hmi');
  const [cfg, setCfg] = useState<AppConfig>(loadSavedConfig);
  const [deviceDb, setDeviceDb] = useState<DeviceDatabase>(loadDeviceDb);
  const [connected, setConnected] = useState(true);
  const [faultMode, setFaultMode] = useState<FaultMode>('normal');
  const [vfdRunning, setVfdRunning] = useState(false);
  const [devModalOpen, setDevModalOpen] = useState(false);
  const [busScanHits, setBusScanHits] = useState<BusScanHit[]>([]);

  const [diag, setDiag] = useState<{ text: string; tone: 'idle' | 'ok' | 'err' }>({
    text: 'Modbus VFD & Sensor Lab готов: эмулятор ЧРП ONI A650 подключен на COM3 (9600 8N1, Slave ID 1). Покрутите колёсико частоты или нажмите «ПУСК ВПЕРЁД».',
    tone: 'ok',
  });

  const [logs, setLogs] = useState<SnifferEntry[]>(() => [
    {
      id: 1,
      timestamp: formatTimestamp(),
      kind: 'INFO',
      text: 'Modbus VFD & Sensor Lab запущен. Подключен эмулятор ЧРП и датчиков (COM3, 9600 8N1). В Windows .exe используется реальный COM-порт.',
    },
  ]);

  const nextLogId = useRef(2);
  const vfdRef = useRef(createInitialVfdState());
  const sensorsRef = useRef(createInitialVirtualSensors());

  const pushLogs = useCallback((items: Array<Omit<SnifferEntry, 'id' | 'timestamp'>>) => {
    const ts = formatTimestamp();
    setLogs((prev) => {
      const next = [
        ...prev,
        ...items.map((item) => ({
          id: nextLogId.current++,
          timestamp: ts,
          kind: item.kind,
          text: item.text,
        })),
      ];
      return next.length > 500 ? next.slice(-500) : next;
    });
  }, []);

  // Физика разгона/торможения виртуального ЧРП работает непрерывно на всех экранах
  useEffect(() => {
    const timer = window.setInterval(() => {
      const vfd = vfdRef.current;
      const target = vfd.running ? vfd.setpointHz : 0;
      const step = 1.25;
      if (Math.abs(vfd.actualHz - target) <= step) {
        vfd.actualHz = target;
      } else if (vfd.actualHz < target) {
        vfd.actualHz = Number((vfd.actualHz + step).toFixed(2));
      } else {
        vfd.actualHz = Number((vfd.actualHz - step).toFixed(2));
      }
      setVfdRunning(vfd.running);
    }, 125);
    return () => window.clearInterval(timer);
  }, []);

  const saveConfig = useCallback(
    (nextCfg: AppConfig, notify = true) => {
      const r = nextCfg.registers;
      const fields: Array<[string, string]> = [
        ['Адрес команды Пуск/Стоп', r.cmdAddr],
        ['Значение ПУСК', r.cmdStartVal],
        ['Значение РЕВЕРС', r.cmdRevVal],
        ['Значение СТОП', r.cmdStopVal],
        ['Значение ВЫБЕГ', r.cmdCoastVal],
        ['Значение СБРОС АВАРИИ', r.cmdResetVal],
        ['Адрес задания частоты', r.freqSetAddr],
        ['Адрес текущей частоты', r.freqReadAddr],
        ['Адрес статуса ЧРП', r.statusReadAddr],
        ['Адрес кода аварии', r.faultReadAddr],
        ['Адрес тока', r.currReadAddr],
        ['Адрес вых. напряжения', r.voltReadAddr],
        ['Адрес шины DC', r.dcBusReadAddr],
        ['Адрес оборотов', r.rpmReadAddr],
      ];
      for (const [label, raw] of fields) {
        const res = parseUint16(raw);
        if (!res.ok) {
          setDiag({ text: `${label}: ${res.error}`, tone: 'err' });
          return false;
        }
      }
      if (
        r.freqSetScale <= 0 ||
        r.freqReadScale <= 0 ||
        r.currReadScale <= 0 ||
        r.voltReadScale <= 0 ||
        r.dcBusReadScale <= 0 ||
        r.rpmReadScale <= 0
      ) {
        setDiag({ text: 'Все множители и делители должны быть больше 0.', tone: 'err' });
        return false;
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextCfg));
      if (notify) {
        setDiag({ text: 'Настройки, профиль и карта регистров сохранены (в Windows .exe — в config.json).', tone: 'ok' });
        pushLogs([{ kind: 'INFO', text: 'Конфигурация, профиль и карта регистров сохранены.' }]);
      }
      return true;
    },
    [pushLogs]
  );

  const handleApplyFreqRegister = (addrHex: string, fc: '03' | '04') => {
    const updated: AppConfig = {
      ...cfg,
      registers: { ...cfg.registers, freqReadAddr: addrHex, freqReadFunc: fc },
    };
    setCfg(updated);
    saveConfig(updated, false);
    setDiag({ text: `Адрес ${addrHex} (FC ${fc}) подставлен в чтение текущей частоты и сохранён.`, tone: 'ok' });
    setView('hmi');
  };

  const handleApplySlaveId = (slaveId: number) => {
    const updated: AppConfig = { ...cfg, slaveId };
    setCfg(updated);
    saveConfig(updated, false);
    setDiag({ text: `Выбран Slave ID ЧРП = ${slaveId} и сохранён в настройках подключения.`, tone: 'ok' });
    setView('hmi');
  };

  const handleApplySensorSlaveId = (slaveId: number) => {
    const updated: AppConfig = { ...cfg, sensor: { ...cfg.sensor, slaveId } };
    setCfg(updated);
    saveConfig(updated, false);
    pushLogs([{ kind: 'INFO', text: `Из сканера назначен независимый Slave ID датчика = ${slaveId}.` }]);
    setView('sensors');
  };

  const handleDownloadZip = () => {
    const zipBlob = buildZipBlob(
      GO_PROJECT_FILES.map((file) => {
        const formatted = file.crlf ? file.content.replace(/\r?\n/g, '\r\n') : file.content;
        return {
          name: `modbus-vfd-sensor-lab/${file.path}`,
          content: file.bom ? `\uFEFF${formatted}` : formatted,
        };
      })
    );
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modbus-vfd-sensor-lab-go.zip';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#090d14] text-slate-100">
      <header className="sticky top-0 z-20 border-b border-[#1d2a3d] bg-[#0d141f]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-2.5 sm:px-6">
          <span className="inline-flex items-center gap-2.5 text-base font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0">
            <BrandVfdIcon className="h-7 w-7 shrink-0" />
            Modbus VFD &amp; Sensor Lab
          </span>

          <nav className="flex items-center gap-4 text-[13px] font-medium overflow-x-auto">
            <button
              type="button"
              onClick={() => setView('hmi')}
              className={`inline-flex items-center gap-1.5 border-b-2 pb-1 pt-0.5 transition-colors whitespace-nowrap shrink-0 ${
                view === 'hmi'
                  ? 'border-cyan-400 text-slate-50'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 opacity-85" />
              Управление ЧРП
            </button>
            <button
              type="button"
              onClick={() => setView('params')}
              className={`inline-flex items-center gap-1.5 border-b-2 pb-1 pt-0.5 transition-colors whitespace-nowrap shrink-0 ${
                view === 'params'
                  ? 'border-cyan-400 text-slate-50'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              <FileSliders className="h-3.5 w-3.5 shrink-0 opacity-85" />
              Параметры ЧРП
            </button>
            <button
              type="button"
              onClick={() => setView('sensors')}
              className={`inline-flex items-center gap-1.5 border-b-2 pb-1 pt-0.5 transition-colors whitespace-nowrap shrink-0 ${
                view === 'sensors'
                  ? 'border-emerald-400 text-slate-50'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              <Gauge className="h-3.5 w-3.5 shrink-0 opacity-85" />
              Датчики Modbus
            </button>
            <button
              type="button"
              onClick={() => setView('sensor_params')}
              className={`inline-flex items-center gap-1.5 border-b-2 pb-1 pt-0.5 transition-colors whitespace-nowrap shrink-0 ${
                view === 'sensor_params'
                  ? 'border-emerald-400 text-slate-50'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              <TableProperties className="h-3.5 w-3.5 shrink-0 opacity-85" />
              Регистры датчика
            </button>
            <button
              type="button"
              onClick={() => setView('scanner')}
              className={`inline-flex items-center gap-1.5 border-b-2 pb-1 pt-0.5 transition-colors whitespace-nowrap shrink-0 ${
                view === 'scanner'
                  ? 'border-cyan-400 text-slate-50'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              <Radar className="h-3.5 w-3.5 shrink-0 opacity-85" />
              Сканер Modbus
            </button>
            <button
              type="button"
              onClick={() => setView('source')}
              className={`inline-flex items-center gap-1.5 border-b-2 pb-1 pt-0.5 transition-colors whitespace-nowrap shrink-0 ${
                view === 'source'
                  ? 'border-cyan-400 text-slate-50'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              <Code2 className="h-3.5 w-3.5 shrink-0 opacity-85" />
              Исходный код Go
            </button>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-2 rounded-md border border-cyan-500/80 bg-cyan-600 px-3 py-1.5 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-500 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Скачать ZIP (.exe)
            </button>
            <DeveloperEmblemButton onClick={() => setDevModalOpen(true)} />
          </div>
        </div>
      </header>

      <main>
        {view === 'hmi' && (
          <HmiWorkspace
            cfg={cfg}
            setCfg={setCfg}
            deviceDb={deviceDb}
            setDeviceDb={setDeviceDb}
            connected={connected}
            setConnected={setConnected}
            faultMode={faultMode}
            setFaultMode={setFaultMode}
            vfdRef={vfdRef}
            sensorsRef={sensorsRef}
            vfdRunning={vfdRunning}
            busScanHits={busScanHits}
            setBusScanHits={setBusScanHits}
            onSwitchToSensors={() => setView('sensors')}
            logs={logs}
            onPushLogs={pushLogs}
            onClearLogs={() => setLogs([])}
            diag={diag}
            setDiag={setDiag}
            onSaveConfig={saveConfig}
          />
        )}
        {view === 'params' && (
          <ParamsBackupWorkspace
            cfg={cfg}
            connected={connected}
            faultMode={faultMode}
            vfdRef={vfdRef}
            busScanHits={busScanHits}
            onPushLogs={pushLogs}
            onGoToSensorParams={() => setView('sensor_params')}
          />
        )}
        {view === 'sensor_params' && (
          <SensorParamsWorkspace
            cfg={cfg}
            setCfg={setCfg}
            connected={connected}
            faultMode={faultMode}
            sensorsRef={sensorsRef}
            busScanHits={busScanHits}
            onPushLogs={pushLogs}
            onSaveConfig={saveConfig}
            onGoToVfdParams={() => setView('params')}
          />
        )}
        {view === 'scanner' && (
          <ScannerWorkspace
            cfg={cfg}
            connected={connected}
            faultMode={faultMode}
            vfdRef={vfdRef}
            busScanHits={busScanHits}
            onPushLogs={pushLogs}
            onApplyFreqRegister={handleApplyFreqRegister}
            onApplySlaveId={handleApplySlaveId}
            onApplySensorSlaveId={handleApplySensorSlaveId}
            onGoToSensorParams={() => setView('sensor_params')}
            onGoToHmi={() => setView('hmi')}
          />
        )}
        {view === 'sensors' && (
          <SensorsWorkspace
            cfg={cfg}
            setCfg={setCfg}
            deviceDb={deviceDb}
            setDeviceDb={setDeviceDb}
            connected={connected}
            faultMode={faultMode}
            sensorsRef={sensorsRef}
            vfdRef={vfdRef}
            busScanHits={busScanHits}
            setBusScanHits={setBusScanHits}
            onSwitchToHmi={() => setView('hmi')}
            logs={logs}
            onPushLogs={pushLogs}
            onClearLogs={() => setLogs([])}
            onSaveConfig={saveConfig}
          />
        )}
        {view === 'source' && <SourceCodeViewer onDownloadZip={handleDownloadZip} />}
      </main>

      <DeveloperSupportModal open={devModalOpen} onClose={() => setDevModalOpen(false)} />
    </div>
  );
}
