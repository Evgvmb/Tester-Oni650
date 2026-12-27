import { useCallback, useEffect, useRef, useState } from 'react';
import { Code2, Cpu, Download, FileSliders, Gauge, ImageIcon, MoreHorizontal, Network, Plug, Radar, SlidersHorizontal, Smartphone, TableProperties, ToggleRight, X } from 'lucide-react';
import { GO_PROJECT_FILES } from './go-project/files';
import { ANDROID_PROJECT_FILES } from './android-project/files';
import { buildZipBlob } from './lib/zipBuilder';
import {
  AppConfig,
  DEFAULT_CONFIG,
  DEFAULT_SENSOR_CONFIG,
  FaultMode,
  SnifferEntry,
  VFD_PROFILES,
  BuiltInVfdProfileId,
  createInitialVfdState,
  createInitialVirtualIoModule,
  createInitialVirtualSensors,
  formatTimestamp,
  parseUint16,
} from './lib/modbusSim';
import {
  DeviceSnapshot,
  applySensorSnapshotsToRuntime,
  applyVfdSnapshotToState,
  buildEbyteM31Snapshot,
  buildLft2800Snapshot,
  buildOniA650Snapshot,
  buildWarehouseDemoSnapshots,
  captureSnapshotFromSession,
  loadSavedSnapshots,
  normalizeImportedSnapshot,
  saveSnapshotsToStorage,
  triggerJsonDownload,
} from './lib/snapshotSim';
import { DeviceDatabase, loadDeviceDb } from './lib/deviceDb';
import { BrandVfdIcon } from './components/BrandVfdIcon';
import { DeveloperEmblemButton, DeveloperSupportModal } from './components/DeveloperEmblemModal';
import { HmiWorkspace } from './components/HmiWorkspace';
import { IoModuleWorkspace } from './components/IoModuleWorkspace';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { ParamsBackupWorkspace } from './components/ParamsBackupWorkspace';
import { Rs485ConnectionModal } from './components/Rs485ConnectionModal';
import { BusScanHit } from './components/ScanSummaryModal';
import { ScannerWorkspace } from './components/ScannerWorkspace';
import { SensorParamsWorkspace } from './components/SensorParamsWorkspace';
import { SensorsWorkspace } from './components/SensorsWorkspace';
import { SourceCodeViewer } from './components/SourceCodeViewer';

type ActiveView = 'hmi' | 'params' | 'sensors' | 'sensor_params' | 'io' | 'scanner' | 'source';

const SIM_PORTS = ['COM1', 'COM3', 'COM4', 'COM12'];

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
      connectionMode:
        parsed.connectionMode === 'tcp' ? 'tcp' : parsed.connectionMode === 'sim' ? 'sim' : 'rtu',
      tcpHost: parsed.tcpHost?.trim() || DEFAULT_CONFIG.tcpHost,
      tcpPort:
        parsed.tcpPort && parsed.tcpPort >= 1 && parsed.tcpPort <= 65535
          ? parsed.tcpPort
          : DEFAULT_CONFIG.tcpPort,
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
                  parsed.sensor.slaveId >= 0 && parsed.sensor.slaveId <= 255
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
  const [activeConnMode, setActiveConnMode] = useState<'rtu' | 'tcp' | 'sim'>(() => cfg.connectionMode);
  const [simSnapshots, setSimSnapshots] = useState<DeviceSnapshot[]>(loadSavedSnapshots);
  const [faultMode, setFaultMode] = useState<FaultMode>('normal');
  const [vfdRunning, setVfdRunning] = useState(false);
  const [devModalOpen, setDevModalOpen] = useState(false);
  const [rs485ModalOpen, setRs485ModalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [availablePorts, setAvailablePorts] = useState<string[]>(SIM_PORTS);
  const [rs485Status, setRs485Status] = useState<{ text: string; tone: 'idle' | 'ok' | 'err' }>({
    text: '',
    tone: 'idle',
  });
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
  const ioRef = useRef(createInitialVirtualIoModule(1));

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
      if (vfd.livePhysics === false) {
        if (vfd.running) vfd.running = false;
        setVfdRunning(false);
        return;
      }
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

  useEffect(() => {
    saveSnapshotsToStorage(simSnapshots);
    applySensorSnapshotsToRuntime(simSnapshots, sensorsRef.current);
  }, [simSnapshots]);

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

  const handleRefreshPorts = useCallback(() => {
    setAvailablePorts([...SIM_PORTS]);
    setRs485Status({ text: `Обнаружены порты: ${SIM_PORTS.join(', ')}`, tone: 'idle' });
    pushLogs([{ kind: 'INFO', text: `Обнаружены порты: ${SIM_PORTS.join(', ')}` }]);
  }, [pushLogs]);

  const handleConnect = useCallback(() => {
    if (cfg.connectionMode === 'sim') {
      const targetVfd =
        simSnapshots.find((s) => s.kind === 'vfd' && s.slaveId === cfg.slaveId) ||
        simSnapshots.find((s) => s.kind === 'vfd');
      let nextCfg = { ...cfg };
      if (targetVfd) {
        applyVfdSnapshotToState(targetVfd, vfdRef.current);
        nextCfg = {
          ...cfg,
          slaveId: targetVfd.slaveId,
          maxFreqHz: targetVfd.maxFreqHz || cfg.maxFreqHz,
          registers: { ...targetVfd.registers },
        };
        if (targetVfd.profile in VFD_PROFILES) {
          nextCfg.profile = targetVfd.profile as BuiltInVfdProfileId;
        }
        setCfg(nextCfg);
      } else {
        vfdRef.current.livePhysics = true;
        vfdRef.current.singleWordOnly = false;
      }
      applySensorSnapshotsToRuntime(simSnapshots, sensorsRef.current);
      saveConfig(nextCfg, false);
      setConnected(true);
      setActiveConnMode('sim');
      const modeDesc = targetVfd
        ? `${targetVfd.name} (${targetVfd.livePhysics ? 'Живой ЧРП' : 'Статика'}${targetVfd.singleWordOnly ? ', Single WORD' : ''})`
        : 'виртуальная шина';
      const msg = `Подключено к офлайн-симуляции: ${modeDesc} · устройств на шине: ${simSnapshots.length}.`;
      setDiag({ text: msg, tone: 'ok' });
      setRs485Status({ text: msg, tone: 'ok' });
      pushLogs([{ kind: 'INFO', text: `[SIM] ${msg}` }]);
      return;
    }

    if (cfg.connectionMode === 'tcp') {
      const host = cfg.tcpHost.trim();
      const port = Number(cfg.tcpPort) || 502;
      if (!host) {
        setDiag({ text: 'Укажите IP-адрес или хост Modbus TCP (например, 192.168.1.10).', tone: 'err' });
        setRs485Status({ text: 'Укажите IP-адрес или хост Modbus TCP (например, 192.168.1.10).', tone: 'err' });
        return;
      }
      if (port < 1 || port > 65535) {
        setDiag({ text: 'TCP-порт должен быть в диапазоне 1..65535 (обычно 502).', tone: 'err' });
        setRs485Status({ text: 'TCP-порт должен быть в диапазоне 1..65535 (обычно 502).', tone: 'err' });
        return;
      }
      const nextCfg: AppConfig = { ...cfg, tcpHost: host, tcpPort: port };
      vfdRef.current.livePhysics = true;
      vfdRef.current.singleWordOnly = false;
      vfdRef.current.exceptions = undefined;
      setCfg(nextCfg);
      saveConfig(nextCfg, false);
      setConnected(true);
      setActiveConnMode('tcp');
      const msg = `Подключено по Modbus TCP: ${host}:${port} (Unit ID ЧРП=${nextCfg.slaveId}).`;
      setDiag({ text: msg, tone: 'ok' });
      setRs485Status({ text: msg, tone: 'ok' });
      pushLogs([
        {
          kind: 'INFO',
          text: `Подключено по Modbus TCP: ${host}:${port} (Unit ID=${nextCfg.slaveId}, Timeout=${nextCfg.timeoutMs} мс)`,
        },
      ]);
      return;
    }

    if (!cfg.port.trim()) {
      setDiag({ text: 'Укажите COM-порт (например, COM3).', tone: 'err' });
      setRs485Status({ text: 'Укажите COM-порт (например, COM3).', tone: 'err' });
      return;
    }
    vfdRef.current.livePhysics = true;
    vfdRef.current.singleWordOnly = false;
    vfdRef.current.exceptions = undefined;
    saveConfig(cfg, false);
    setConnected(true);
    setActiveConnMode('rtu');
    const msg = `Подключено к ${cfg.port} (${cfg.baudRate}, ${cfg.dataBits}${cfg.parity}${cfg.stopBits}, Slave ID ЧРП=${cfg.slaveId}).`;
    setDiag({ text: msg, tone: 'ok' });
    setRs485Status({ text: msg, tone: 'ok' });
    pushLogs([
      {
        kind: 'INFO',
        text: `Подключено к ${cfg.port} (${cfg.baudRate}, ${cfg.dataBits}${cfg.parity}${cfg.stopBits}, Slave ID=${cfg.slaveId}, Timeout=${cfg.timeoutMs} мс)`,
      },
    ]);
  }, [cfg, pushLogs, saveConfig, simSnapshots]);

  const handleDisconnect = useCallback(() => {
    const label =
      activeConnMode === 'sim'
        ? 'Офлайн-симуляция'
        : activeConnMode === 'tcp'
        ? `TCP ${cfg.tcpHost}:${cfg.tcpPort}`
        : `COM-порт ${cfg.port}`;
    setConnected(false);
    setDiag({ text: `Соединение (${label}) отключено.`, tone: 'idle' });
    setRs485Status({ text: `Соединение (${label}) отключено.`, tone: 'idle' });
    pushLogs([{ kind: 'INFO', text: `Соединение (${label}) закрыто.` }]);
  }, [activeConnMode, cfg.port, cfg.tcpHost, cfg.tcpPort, pushLogs]);

  const upsertSnapshots = useCallback((incoming: DeviceSnapshot[], replace = false) => {
    setSimSnapshots((prev) => {
      const map = new Map<number, DeviceSnapshot>();
      if (!replace) {
        for (const s of prev) map.set(s.slaveId, s);
      }
      for (const s of incoming) map.set(s.slaveId, s);
      return Array.from(map.values()).sort((a, b) => a.slaveId - b.slaveId);
    });
  }, []);

  const handleLoadSimTemplate = useCallback(
    (tpl: 'oni_a650' | 'sensor_lft2800' | 'ebyte_m31' | 'warehouse_demo') => {
      if (tpl === 'warehouse_demo') {
        const list = buildWarehouseDemoSnapshots();
        upsertSnapshots(list, true);
        setRs485Status({ text: 'Загружен стенд склада: Ebyte M31 (ID 1) + ONI A650 (ID 2, 3, 4) + LFT2800 (ID 10).', tone: 'ok' });
        pushLogs([{ kind: 'INFO', text: '[SIM] Загружен стенд склада (5 устройств).' }]);
        return;
      }
      if (tpl === 'ebyte_m31') {
        upsertSnapshots([buildEbyteM31Snapshot(1)], false);
        setRs485Status({ text: 'На виртуальную шину добавлен модуль I/O Ebyte M31 (ID 1, 4DI/4DO/4AI).', tone: 'ok' });
        return;
      }
      if (tpl === 'sensor_lft2800') {
        upsertSnapshots([buildLft2800Snapshot(10)], false);
        setRs485Status({ text: 'На виртуальную шину добавлен датчик LFT2800 (ID 10).', tone: 'ok' });
        return;
      }
      upsertSnapshots([buildOniA650Snapshot(5)], false);
      setRs485Status({ text: 'На виртуальную шину добавлен ONI A650 (ID 5, Single WORD).', tone: 'ok' });
    },
    [pushLogs, upsertSnapshots]
  );

  const handleImportSnapshots = useCallback(
    async (files: FileList) => {
      const imported: DeviceSnapshot[] = [];
      for (const file of Array.from(files)) {
        try {
          const parsed = JSON.parse(await file.text());
          const rawList = Array.isArray(parsed)
            ? parsed
            : parsed && Array.isArray(parsed.snapshots)
            ? parsed.snapshots
            : [parsed];
          for (const item of rawList) {
            const norm = normalizeImportedSnapshot(item);
            if (norm) imported.push(norm);
          }
        } catch (err) {
          setRs485Status({
            text: `Ошибка чтения ${file.name}: ${err instanceof Error ? err.message : 'некорректный JSON'}`,
            tone: 'err',
          });
          return;
        }
      }
      if (imported.length === 0) {
        setRs485Status({ text: 'В выбранных файлах не найдено корректных снимков регистров.', tone: 'err' });
        return;
      }
      upsertSnapshots(imported, false);
      setRs485Status({ text: `Импортировано снимков на виртуальную шину: ${imported.length}.`, tone: 'ok' });
      pushLogs([{ kind: 'INFO', text: `[SIM] Импортировано снимков (.json): ${imported.length}.` }]);
    },
    [pushLogs, upsertSnapshots]
  );

  const handleExportSnapshot = useCallback(
    (slaveId: number | 'all') => {
      if (slaveId === 'all') {
        if (simSnapshots.length === 0) {
          setRs485Status({ text: 'Нет снимков на виртуальной шине для экспорта.', tone: 'err' });
          return;
        }
        triggerJsonDownload(`virtual_bus_snapshots_${new Date().toISOString().slice(0, 10)}.json`, {
          format: 'modbus-vfd-lab-bus',
          version: 1,
          snapshots: simSnapshots,
        });
        setRs485Status({ text: `Экспортировано снимков: ${simSnapshots.length}.`, tone: 'ok' });
        return;
      }
      const found = simSnapshots.find((s) => s.slaveId === slaveId);
      if (!found) return;
      const safeName = found.name.replace(/[^a-zA-Z0-9а-яА-Я_-]+/g, '_');
      triggerJsonDownload(`snapshot_id${found.slaveId}_${safeName}.json`, found);
    },
    [simSnapshots]
  );

  const handleToggleSnapshotFlag = useCallback(
    (slaveId: number, field: 'livePhysics' | 'singleWordOnly', val: boolean) => {
      setSimSnapshots((prev) => prev.map((s) => (s.slaveId === slaveId ? { ...s, [field]: val } : s)));
      if (activeConnMode === 'sim' && cfg.slaveId === slaveId) {
        if (field === 'livePhysics') vfdRef.current.livePhysics = val;
        if (field === 'singleWordOnly') vfdRef.current.singleWordOnly = val;
      }
    },
    [activeConnMode, cfg.slaveId]
  );

  const handleSelectSnapshotDevice = useCallback(
    (snap: DeviceSnapshot) => {
      if (snap.kind === 'io') {
        ioRef.current.slaveId = snap.slaveId;
        setView('io');
        setRs485Status({ text: `Открыта панель I/O для модуля ID ${snap.slaveId} (${snap.name}).`, tone: 'ok' });
        return;
      }
      if (snap.kind === 'sensor') {
        setCfg((prev) => ({ ...prev, sensor: { ...prev.sensor, slaveId: snap.slaveId } }));
        setRs485Status({ text: `Выбран Slave ID датчика = ${snap.slaveId} (${snap.name}).`, tone: 'ok' });
        return;
      }
      applyVfdSnapshotToState(snap, vfdRef.current);
      setCfg((prev) => ({
        ...prev,
        slaveId: snap.slaveId,
        maxFreqHz: snap.maxFreqHz || prev.maxFreqHz,
        profile: snap.profile in VFD_PROFILES ? (snap.profile as BuiltInVfdProfileId) : prev.profile,
        registers: { ...snap.registers },
      }));
      setRs485Status({ text: `Выбран снимок ЧРП ID ${snap.slaveId}: ${snap.name}.`, tone: 'ok' });
    },
    []
  );

  const handleDeleteSnapshot = useCallback((slaveId: number | 'all') => {
    if (slaveId === 'all') {
      setSimSnapshots([]);
      setRs485Status({ text: 'Виртуальная шина очищена.', tone: 'idle' });
      return;
    }
    setSimSnapshots((prev) => prev.filter((s) => s.slaveId !== slaveId));
  }, []);

  const handleCaptureCurrentSnapshot = useCallback(
    (opts: { kind: 'vfd' | 'sensor'; slaveId: number; name: string; livePhysics: boolean }) => {
      const snap = captureSnapshotFromSession(cfg, vfdRef.current, sensorsRef.current, opts);
      upsertSnapshots([snap], false);
      const safeName = snap.name.replace(/[^a-zA-Z0-9а-яА-Я_-]+/g, '_');
      triggerJsonDownload(`snapshot_id${snap.slaveId}_${safeName}.json`, snap);
      setRs485Status({
        text: `Снимок «${snap.name}» (ID ${snap.slaveId}) снят, добавлен на шину и сохранён в .json.`,
        tone: 'ok',
      });
      pushLogs([{ kind: 'INFO', text: `[SIM] Снят и сохранён JSON-снимок «${snap.name}» (ID ${snap.slaveId}).` }]);
    },
    [cfg, pushLogs, upsertSnapshots]
  );

  const handleConnectTcpTarget = useCallback(
    (ip: string, tcpPort: number, unitId: number, target: 'vfd' | 'sensor' | 'io' | 'gateway') => {
      const safeUnit = Math.max(0, Math.min(255, Number(unitId) || 1));
      const updated: AppConfig = {
        ...cfg,
        connectionMode: 'tcp',
        tcpHost: ip,
        tcpPort,
        slaveId: target === 'vfd' ? safeUnit : cfg.slaveId,
        sensor: target === 'sensor' ? { ...cfg.sensor, slaveId: safeUnit } : cfg.sensor,
      };
      if (target === 'io') {
        ioRef.current.slaveId = safeUnit;
      }
      setCfg(updated);
      saveConfig(updated, false);
      setConnected(true);
      setActiveConnMode('tcp');
      const roleLabel =
        target === 'vfd'
          ? `как ЧРП (Unit ID ${safeUnit})`
          : target === 'sensor'
          ? `как датчик (Unit ID ${safeUnit})`
          : target === 'io'
          ? `как модуль I/O (Unit ID ${safeUnit})`
          : 'для поиска Unit ID за шлюзом';
      const msg = `Подключено по Modbus TCP ${ip}:${tcpPort} ${roleLabel}.`;
      setDiag({ text: msg, tone: 'ok' });
      setRs485Status({ text: msg, tone: 'ok' });
      pushLogs([{ kind: 'INFO', text: msg }]);
      if (target === 'vfd') setView('hmi');
      else if (target === 'sensor') setView('sensors');
      else if (target === 'io') setView('io');
    },
    [cfg, pushLogs, saveConfig]
  );

  const handleApplySensorSlaveId = (slaveId: number) => {
    const updated: AppConfig = { ...cfg, sensor: { ...cfg.sensor, slaveId } };
    setCfg(updated);
    saveConfig(updated, false);
    pushLogs([{ kind: 'INFO', text: `Из сканера назначен независимый Slave ID датчика = ${slaveId}.` }]);
    setView('sensors');
  };

  const handleApplyIoSlaveId = (slaveId: number) => {
    ioRef.current.slaveId = Math.max(1, Math.min(247, Number(slaveId) || 1));
    pushLogs([{ kind: 'INFO', text: `Из сканера открыт модуль I/O (Slave ID = ${ioRef.current.slaveId}).` }]);
    setView('io');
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

  const handleDownloadAndroidApk = () => {
    const zipBlob = buildZipBlob(
      ANDROID_PROJECT_FILES.map((file) => {
        const formatted = file.crlf ? file.content.replace(/\r?\n/g, '\r\n') : file.content;
        return {
          name: `modbus-vfd-sensor-lab-android/${file.path}`,
          content: formatted,
        };
      })
    );
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modbus-vfd-sensor-lab-android-apk.zip';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#090d14] text-slate-100">
      <header className="sticky top-0 z-20 border-b border-[#1d2a3d] bg-[#0d141f]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-3 py-2 md:gap-4 md:px-6 md:py-2.5">
          <span className="inline-flex min-w-0 items-center gap-2 text-sm font-bold tracking-tight text-slate-50 sm:text-base whitespace-nowrap shrink-0">
            <BrandVfdIcon className="h-7 w-7 shrink-0" />
            <span className="truncate">Modbus VFD &amp; Sensor Lab</span>
          </span>

          <nav className="hidden md:flex items-center gap-4 text-[13px] font-medium overflow-x-auto">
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
              onClick={() => setView('io')}
              className={`inline-flex items-center gap-1.5 border-b-2 pb-1 pt-0.5 transition-colors whitespace-nowrap shrink-0 ${
                view === 'io'
                  ? 'border-sky-400 text-slate-50'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              <ToggleRight className="h-3.5 w-3.5 shrink-0 opacity-85" />
              Модули I/O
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

          <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setRs485Status({ text: '', tone: 'idle' });
                setRs485ModalOpen(true);
              }}
              title="Настройки и подключение RS-485 (RTU), Modbus TCP или Офлайн-симуляция по снимку"
              className={`inline-flex min-h-[38px] md:min-h-0 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                connected
                  ? activeConnMode === 'sim'
                    ? 'border-purple-400/70 bg-purple-950/50 text-purple-200 hover:border-purple-300 hover:bg-purple-950/75'
                    : 'border-emerald-500/60 bg-emerald-950/45 text-emerald-200 hover:border-emerald-400 hover:bg-emerald-950/75'
                  : 'border-[#2c405c] bg-[#142033] text-slate-200 hover:border-cyan-400/70 hover:bg-[#1a2b44]'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  connected
                    ? activeConnMode === 'sim'
                      ? 'bg-purple-400 shadow-[0_0_8px_rgba(192,132,252,0.85)]'
                      : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                    : 'bg-slate-500'
                }`}
              />
              {connected && activeConnMode === 'sim' ? (
                <Cpu className="h-3.5 w-3.5 shrink-0 opacity-90" />
              ) : connected && activeConnMode === 'tcp' ? (
                <Network className="h-3.5 w-3.5 shrink-0 opacity-90" />
              ) : (
                <Plug className="h-3.5 w-3.5 shrink-0 opacity-90" />
              )}
              <span className="font-mono max-w-[115px] truncate sm:max-w-none">
                {connected
                  ? activeConnMode === 'sim'
                    ? `SIM (${simSnapshots.length})`
                    : activeConnMode === 'tcp'
                    ? `TCP: ${cfg.tcpHost}`
                    : `${cfg.port}`
                  : 'RS-485'}
              </span>
            </button>
            <div className="md:hidden">
              <PWAInstallButton compact />
            </div>
            <div className="hidden md:flex items-center gap-2">
              <PWAInstallButton />
              <button
                type="button"
                onClick={handleDownloadZip}
                className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/80 bg-cyan-600 px-3 py-1.5 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-500 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Скачать ZIP (.exe)
              </button>
              <button
                type="button"
                onClick={handleDownloadAndroidApk}
                title="Скачать готовый Android-проект (Kotlin + USB-RS485 OTG + Modbus TCP) для сборки APK"
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-400/70 bg-[#122b57] px-3 py-1.5 text-xs font-bold text-sky-100 transition-colors hover:bg-[#193b75] whitespace-nowrap shrink-0"
              >
                <Smartphone className="h-3.5 w-3.5" />
                Скачать APK
              </button>
            </div>
            <DeveloperEmblemButton onClick={() => setDevModalOpen(true)} />
          </div>
        </div>
      </header>

      <main className="pb-20 md:pb-6">
        {view === 'hmi' && (
          <HmiWorkspace
            cfg={cfg}
            setCfg={setCfg}
            deviceDb={deviceDb}
            setDeviceDb={setDeviceDb}
            connected={connected}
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
            ioRef={ioRef}
            busScanHits={busScanHits}
            onPushLogs={pushLogs}
            onSaveConfig={saveConfig}
            onGoToVfdParams={() => setView('params')}
            onGoToIoModule={(slaveId) => {
              ioRef.current.slaveId = slaveId;
              setView('io');
            }}
          />
        )}
        {view === 'scanner' && (
          <ScannerWorkspace
            cfg={cfg}
            connected={connected}
            faultMode={faultMode}
            vfdRef={vfdRef}
            sensorsRef={sensorsRef}
            busScanHits={busScanHits}
            onPushLogs={pushLogs}
            onApplyFreqRegister={handleApplyFreqRegister}
            onApplySlaveId={handleApplySlaveId}
            onApplySensorSlaveId={handleApplySensorSlaveId}
            onApplyIoSlaveId={handleApplyIoSlaveId}
            onConnectTcpTarget={handleConnectTcpTarget}
            onGoToSensorParams={() => setView('sensor_params')}
            onOpenRs485Modal={() => setRs485ModalOpen(true)}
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
        {view === 'io' && (
          <IoModuleWorkspace
            connected={connected}
            faultMode={faultMode}
            timeoutMs={cfg.timeoutMs}
            ioRef={ioRef}
            logs={logs}
            onPushLogs={pushLogs}
          />
        )}
        {view === 'source' && <SourceCodeViewer onDownloadZip={handleDownloadZip} />}
      </main>

      <nav
        aria-label="Мобильная навигация"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#1d2a3d] bg-[#0b121e]/95 backdrop-blur-md pb-safe md:hidden"
      >
        <div className="grid grid-cols-5 items-center">
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setView('hmi');
            }}
            className={`flex min-h-[54px] flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold transition-colors ${
              view === 'hmi' ? 'text-cyan-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-5 w-5" />
            <span>ЧРП</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setView('params');
            }}
            className={`flex min-h-[54px] flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold transition-colors ${
              view === 'params' ? 'text-cyan-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileSliders className="h-5 w-5" />
            <span>Парам.</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setView('sensors');
            }}
            className={`flex min-h-[54px] flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold transition-colors ${
              view === 'sensors' ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Gauge className="h-5 w-5" />
            <span>Датчики</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setView('scanner');
            }}
            className={`flex min-h-[54px] flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold transition-colors ${
              view === 'scanner' ? 'text-cyan-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Radar className="h-5 w-5" />
            <span>Сканер</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className={`flex min-h-[54px] flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold transition-colors ${
              mobileMenuOpen || view === 'sensor_params' || view === 'io' || view === 'source'
                ? 'text-orange-400'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MoreHorizontal className="h-5 w-5" />
            <span>Ещё</span>
          </button>
        </div>
      </nav>

      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end bg-black/65 backdrop-blur-xs md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="w-full rounded-t-2xl border-t border-[#243651] bg-[#0e1624] p-4 pb-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-600" />
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-100">Разделы и экспорт</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Закрыть меню"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#243651] text-slate-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => {
                  setView('io');
                  setMobileMenuOpen(false);
                }}
                className={`flex min-h-[46px] items-center gap-3 rounded-xl border px-3.5 text-left text-sm font-semibold ${
                  view === 'io'
                    ? 'border-sky-500/70 bg-sky-950/50 text-sky-200'
                    : 'border-[#1f3049] bg-[#121c2e] text-slate-200'
                }`}
              >
                <ToggleRight className="h-4 w-4 shrink-0 text-sky-400" />
                Модули I/O (DO / DI / AI)
              </button>
              <button
                type="button"
                onClick={() => {
                  setView('sensor_params');
                  setMobileMenuOpen(false);
                }}
                className={`flex min-h-[46px] items-center gap-3 rounded-xl border px-3.5 text-left text-sm font-semibold ${
                  view === 'sensor_params'
                    ? 'border-emerald-500/70 bg-emerald-950/50 text-emerald-200'
                    : 'border-[#1f3049] bg-[#121c2e] text-slate-200'
                }`}
              >
                <TableProperties className="h-4 w-4 shrink-0 text-emerald-400" />
                Регистры датчика
              </button>
              <button
                type="button"
                onClick={() => {
                  setView('source');
                  setMobileMenuOpen(false);
                }}
                className={`flex min-h-[46px] items-center gap-3 rounded-xl border px-3.5 text-left text-sm font-semibold ${
                  view === 'source'
                    ? 'border-cyan-500/70 bg-cyan-950/50 text-cyan-200'
                    : 'border-[#1f3049] bg-[#121c2e] text-slate-200'
                }`}
              >
                <Code2 className="h-4 w-4 shrink-0 text-cyan-400" />
                Исходный код Go
              </button>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleDownloadZip();
                  }}
                  className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-cyan-500/70 bg-cyan-600 px-3 text-xs font-bold text-slate-950"
                >
                  <Download className="h-4 w-4 shrink-0" />
                  ZIP (.exe)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleDownloadAndroidApk();
                  }}
                  className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-blue-400/70 bg-[#122b57] px-3 text-xs font-bold text-sky-100"
                >
                  <Smartphone className="h-4 w-4 shrink-0" />
                  Android APK
                </button>
              </div>
              <a
                href="./gen_icons.html"
                className="flex min-h-[44px] items-center gap-3 rounded-xl border border-[#1f3049] bg-[#121c2e] px-3.5 text-sm font-medium text-slate-300"
              >
                <ImageIcon className="h-4 w-4 shrink-0 text-orange-400" />
                Генератор иконок PWA (gen_icons.html)
              </a>
            </div>
          </div>
        </div>
      )}

      <OfflineIndicator />

      <Rs485ConnectionModal
        open={rs485ModalOpen}
        onClose={() => setRs485ModalOpen(false)}
        cfg={cfg}
        setCfg={setCfg}
        connected={connected}
        activeMode={activeConnMode}
        availablePorts={availablePorts}
        onRefreshPorts={handleRefreshPorts}
        onConnect={handleConnect}
        onDisconnect={handleDisconnect}
        statusMsg={rs485Status}
        simSnapshots={simSnapshots}
        onLoadSimTemplate={handleLoadSimTemplate}
        onImportSnapshots={handleImportSnapshots}
        onExportSnapshot={handleExportSnapshot}
        onToggleSnapshotFlag={handleToggleSnapshotFlag}
        onSelectSnapshotDevice={handleSelectSnapshotDevice}
        onDeleteSnapshot={handleDeleteSnapshot}
        onCaptureCurrentSnapshot={handleCaptureCurrentSnapshot}
        onDownloadWindowsZip={handleDownloadZip}
      />
      <DeveloperSupportModal open={devModalOpen} onClose={() => setDevModalOpen(false)} />
    </div>
  );
}
