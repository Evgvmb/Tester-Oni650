import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Download,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  AppConfig,
  BuiltInSensorPresetId,
  BuiltInVfdProfileId,
  CORIOLIS_MODELS,
  CoriolisModelId,
  DecodedTwoRegs,
  FaultMode,
  SENSOR_PRESETS,
  SensorChannel,
  SensorDataType,
  SensorPresetId,
  SnifferEntry,
  VFD_PROFILES,
  VirtualSensorDevice,
  VirtualVfdState,
  bytesToHex,
  decodeSensorChannel,
  decodeTwoRegsAllFormats,
  parseUint16,
  sensorDataTypeRegs,
  simulateModbusExchange,
  simulateSensorExchange,
} from '../lib/modbusSim';
import {
  CustomSensorProfile,
  DeviceDatabase,
  deleteSensorFromDb,
  formatDeviceLabel,
  formatSensorCategoryLabel,
  mergeImportedDb,
  recognizeSimulatedSensor,
  recognizeSimulatedVfd,
  upsertSensorInDb,
} from '../lib/deviceDb';
import { SensorConstructorModal } from './DeviceConstructorModal';
import { LiveCoriolisSensor } from './LiveCoriolisSensor';
import { LivePressureSensor } from './LivePressureSensor';
import { BusScanHit, ScanSummaryModal, countBusScanHits, formatBusHitOption } from './ScanSummaryModal';

interface SensorsWorkspaceProps {
  cfg: AppConfig;
  setCfg: React.Dispatch<React.SetStateAction<AppConfig>>;
  deviceDb: DeviceDatabase;
  setDeviceDb: React.Dispatch<React.SetStateAction<DeviceDatabase>>;
  connected: boolean;
  faultMode: FaultMode;
  sensorsRef: React.MutableRefObject<VirtualSensorDevice[]>;
  vfdRef: React.MutableRefObject<VirtualVfdState>;
  busScanHits: BusScanHit[];
  setBusScanHits: React.Dispatch<React.SetStateAction<BusScanHit[]>>;
  onSwitchToHmi: () => void;
  logs: SnifferEntry[];
  onPushLogs: (items: Array<Omit<SnifferEntry, 'id' | 'timestamp'>>) => void;
  onClearLogs: () => void;
  onSaveConfig: (nextCfg: AppConfig, notify?: boolean) => boolean;
}

interface ChannelReadResult {
  id: string;
  ok: boolean;
  value: number;
  rawValue: number;
  rawHex: string;
  rawDec: string;
  latencyMs: number;
  error?: string;
}

interface SensorTrendSample {
  ts: string;
  v1: number | null;
  v2: number | null;
  row: Array<number | string>;
}

const DATA_TYPES: Array<{ value: SensorDataType; label: string }> = [
  { value: 'UINT16', label: 'UINT16' },
  { value: 'INT16', label: 'INT16 (±)' },
  { value: 'UINT32_ABCD', label: 'UINT32 ABCD' },
  { value: 'UINT32_CDAB', label: 'UINT32 CDAB' },
  { value: 'INT32_ABCD', label: 'INT32 ABCD' },
  { value: 'INT32_CDAB', label: 'INT32 CDAB' },
  { value: 'FLOAT32_ABCD', label: 'FLOAT32 ABCD' },
  { value: 'FLOAT32_CDAB', label: 'FLOAT32 CDAB' },
];

const MASS_UNIT_OPTIONS = [
  { key: 'kg_s', label: 'кг/с (×1)', unit: 'кг/с', mult: 1 },
  { key: 'kg_min', label: 'кг/мин (×60 — Sure)', unit: 'кг/мин', mult: 60 },
  { key: 'kg_h', label: 'кг/ч (×3600)', unit: 'кг/ч', mult: 3600 },
  { key: 'kg_min_raw', label: 'кг/мин (×1, прямое)', unit: 'кг/мин', mult: 1 },
];

const DENSITY_UNIT_OPTIONS = [
  { key: 'g_cm3', label: 'г/см³ (×1)', unit: 'г/см³', mult: 1 },
  { key: 'kg_m3_1000', label: 'кг/м³ (×1000)', unit: 'кг/м³', mult: 1000 },
  { key: 'kg_m3_raw', label: 'кг/м³ (×1, прямое)', unit: 'кг/м³', mult: 1 },
];

const VOL_UNIT_OPTIONS = [
  { key: 'm3_h', label: 'м³/ч (×1)', unit: 'м³/ч', mult: 1 },
  { key: 'l_min', label: 'л/мин (×16.667)', unit: 'л/мин', mult: 16.6667 },
];

function formatValuePrecision(val: number, unit?: string): string {
  if (!Number.isFinite(val)) return 'NaN';
  if (unit === 'м³/ч' && Math.abs(val) < 100) return val.toFixed(3);
  if (unit === 'г/см³') return val.toFixed(4);
  if (Math.abs(val) >= 1000) return val.toFixed(2);
  if (Math.abs(val) >= 100) return val.toFixed(1);
  return val.toFixed(2);
}

export function SensorsWorkspace({
  cfg,
  setCfg,
  deviceDb,
  setDeviceDb,
  connected,
  faultMode,
  sensorsRef,
  vfdRef,
  busScanHits,
  setBusScanHits,
  onSwitchToHmi,
  logs,
  onPushLogs,
  onClearLogs,
  onSaveConfig,
}: SensorsWorkspaceProps) {
  const sensor = cfg.sensor;
  const isCoriolis = sensor.preset === 'coriolis';
  const isLft2800 = sensor.preset === 'pressure_lft2800';
  const activeCustomSensor = deviceDb.sensors.find((s) => s.id === sensor.preset) ?? null;

  const [results, setResults] = useState<Record<string, ChannelReadResult>>({});
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [errCount, setErrCount] = useState(0);
  const [commPulse, setCommPulse] = useState<'idle' | 'ok' | 'err'>('idle');
  const [diag, setDiag] = useState<{ text: string; tone: 'idle' | 'ok' | 'err' }>({
    text: 'Готов к проверке датчиков Modbus RTU. В симуляторе активны: ID 1 (LFT2800 FC03 и Кориолис SMF FC04), ID 11 (XY-MD02), ID 12 (ОВЕН Float32 CDAB), ID 13 (SDM).',
    tone: 'idle',
  });

  const [autoPoll, setAutoPoll] = useState(false);
  const [pollMs, setPollMs] = useState<500 | 1000 | 2000>(1000);
  const [trend, setTrend] = useState<SensorTrendSample[]>([]);

  // Быстрый / умный поиск устройств на шине
  const [scanStart, setScanStart] = useState(1);
  const [scanEnd, setScanEnd] = useState(20);
  const [scanAddr, setScanAddr] = useState('0x0000');
  const [scanRecognize, setScanRecognize] = useState(true);
  const [scanBauds, setScanBauds] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanTotal, setScanTotal] = useState(0);
  const [scanSummaryOpen, setScanSummaryOpen] = useState(false);
  const [selectedBusHitIdx, setSelectedBusHitIdx] = useState(0);
  const scanAbortRef = useRef(false);

  // Конструктор пользовательских датчиков (база ПК)
  const [sensorModalOpen, setSensorModalOpen] = useState(false);
  const [sensorModalEdit, setSensorModalEdit] = useState<CustomSensorProfile | null>(null);
  const [sensorModalAllowDraft, setSensorModalAllowDraft] = useState(false);
  const [confirmDeleteSensorId, setConfirmDeleteSensorId] = useState<string | null>(null);

  // Живой декодер 2 регистров
  const [decFunc, setDecFunc] = useState<'03' | '04'>('03');
  const [decAddr, setDecAddr] = useState('0x000A');
  const [decoded, setDecoded] = useState<DecodedTwoRegs | null>(null);

  // Смена Slave ID датчика
  const [newSlaveId, setNewSlaveId] = useState(2);
  const [confirmSetId, setConfirmSetId] = useState(false);
  const [confirmBroadcastReset, setConfirmBroadcastReset] = useState(false);

  const [copiedLog, setCopiedLog] = useState(false);
  const logBoxRef = useRef<HTMLDivElement | null>(null);
  const trendCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [logs]);

  const pulseLed = useCallback((ok: boolean) => {
    setCommPulse(ok ? 'ok' : 'err');
    window.setTimeout(() => setCommPulse('idle'), 240);
  }, []);

  const updateSensor = useCallback(
    (updater: (prev: AppConfig['sensor']) => AppConfig['sensor']) => {
      setCfg((prev) => ({ ...prev, sensor: updater(prev.sensor) }));
    },
    [setCfg]
  );

  const applyCustomSensorProfile = (cs: CustomSensorProfile, overrideSlaveId?: number) => {
    setResults({});
    setTrend([]);
    const firstCh = cs.channels[0];
    if (firstCh) {
      setDecFunc(firstCh.funcCode);
      setDecAddr(firstCh.addr);
    }
    const targetSlave = overrideSlaveId ?? cs.defaultSlaveId ?? 1;
    updateSensor((s) => ({
      ...s,
      preset: cs.id,
      slaveId: targetSlave,
      gaugeMax: cs.gaugeMax || 100,
      idRegAddr: cs.idRegAddr || '0x0005',
      channels: cs.channels.map((c) => ({ ...c })),
    }));
    setDiag({
      text: `Загружен датчик из вашей базы «★ ${formatDeviceLabel(cs)}» (Slave ID=${targetSlave}, ${cs.defaultBaud} 8${cs.defaultParity}1). Нажмите «ОПРОСИТЬ ДАТЧИК».`,
      tone: 'ok',
    });
  };

  const handlePresetChange = (presetId: SensorPresetId) => {
    setConfirmDeleteSensorId(null);
    if (presetId === '__add_new_sensor__') {
      setSensorModalEdit(null);
      setSensorModalAllowDraft(false);
      setSensorModalOpen(true);
      return;
    }
    if (presetId === 'custom') {
      setSensorModalEdit(null);
      setSensorModalAllowDraft(true);
      setSensorModalOpen(true);
      return;
    }
    const customMatch = deviceDb.sensors.find((s) => s.id === presetId);
    if (customMatch) {
      applyCustomSensorProfile(customMatch);
      return;
    }
    if (presetId === 'coriolis') {
      const corModel = CORIOLIS_MODELS.sure_smf;
      setResults({});
      setTrend([]);
      setDecFunc(corModel.funcCode);
      setDecAddr('0x00AB');
      updateSensor((s) => ({
        ...s,
        preset: 'coriolis',
        coriolisModel: 'sure_smf',
        slaveId: corModel.defaultSlaveId,
        gaugeMax: corModel.gaugeMax,
        idRegAddr: corModel.idRegAddr,
        channels: corModel.channels.map((c) => ({ ...c })),
      }));
      setDiag({
        text: `Выбран «Кориолис — ${corModel.name}» (Slave ID=${corModel.defaultSlaveId}, ${corModel.startInfo}). Нажмите «ОПРОСИТЬ ДАТЧИК» или выберите другую модель в подменю.`,
        tone: 'idle',
      });
      return;
    }

    if (!(presetId in SENSOR_PRESETS)) {
      updateSensor((s) => ({ ...s, preset: 'custom' }));
      return;
    }
    const pr = SENSOR_PRESETS[presetId as BuiltInSensorPresetId];
    setResults({});
    setTrend([]);
    if (presetId === 'pressure_lft2800') {
      setDecFunc('03');
      setDecAddr('0x000A');
    }
    updateSensor((s) => ({
      ...s,
      preset: presetId,
      slaveId: pr.defaultSlaveId,
      gaugeMax: pr.gaugeMax,
      idRegAddr: pr.idRegAddr,
      channels: pr.channels.map((c) => ({ ...c })),
    }));
    setDiag({
      text: `Применён пресет «${pr.name}» (Slave ID=${pr.defaultSlaveId}). Нажмите «ОПРОСИТЬ ДАТЧИК» или включите автоопрос.`,
      tone: 'idle',
    });
  };

  const handleSaveSensorToDb = (
    item: Omit<CustomSensorProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ) => {
    const { db: nextDb, saved } = upsertSensorInDb(deviceDb, item);
    setDeviceDb(nextDb);
    setSensorModalOpen(false);
    setSensorModalEdit(null);
    const nextCfg: AppConfig = {
      ...cfg,
      sensor: {
        ...cfg.sensor,
        preset: saved.id,
        slaveId: saved.defaultSlaveId,
        gaugeMax: saved.gaugeMax,
        idRegAddr: saved.idRegAddr,
        channels: saved.channels.map((c) => ({ ...c })),
      },
    };
    setCfg(nextCfg);
    onSaveConfig(nextCfg, false);
    setResults({});
    setTrend([]);
    onPushLogs([
      {
        kind: 'INFO',
        text: `Датчик «★ ${formatDeviceLabel(saved)}» сохранён в локальную базу (каналов: ${saved.channels.length}, отпечаток: ${saved.fingerprint?.length ?? 0}).`,
      },
    ]);
    setDiag({
      text: `Датчик «★ ${formatDeviceLabel(saved)}» сохранён в вашу базу и выбран (Slave ID=${saved.defaultSlaveId}).`,
      tone: 'ok',
    });
  };

  const handleDeleteCustomSensor = (id: string) => {
    const target = deviceDb.sensors.find((s) => s.id === id);
    const nextDb = deleteSensorFromDb(deviceDb, id);
    setDeviceDb(nextDb);
    setConfirmDeleteSensorId(null);
    if (sensor.preset === id) {
      updateSensor((s) => ({ ...s, preset: 'custom' }));
    }
    onPushLogs([{ kind: 'INFO', text: `Датчик «${formatDeviceLabel(target)}» удалён из базы.` }]);
    setDiag({ text: `Датчик «${formatDeviceLabel(target)}» удалён из вашей базы.`, tone: 'idle' });
  };

  const handleImportDbJson = (rawJson: string) => {
    try {
      const parsed = JSON.parse(rawJson) as Partial<DeviceDatabase>;
      const res = mergeImportedDb(deviceDb, parsed);
      setDeviceDb(res.db);
      onPushLogs([
        {
          kind: 'INFO',
          text: `Импорт базы выполнен: добавлено датчиков ${res.addedSensors}, ЧРП ${res.addedVfds}.`,
        },
      ]);
      setDiag({
        text: `База устройств импортирована (новых датчиков: ${res.addedSensors}, ЧРП: ${res.addedVfds}).`,
        tone: 'ok',
      });
    } catch {
      setDiag({ text: 'Не удалось прочитать JSON-файл базы устройств.', tone: 'err' });
    }
  };

  const handleApplyScannedSensor = (h: BusScanHit, allowSwitchTab = true) => {
    if (allowSwitchTab && h.recognizedKind === 'vfd') {
      const pid = h.recognizedProfileId;
      let nextCfg: AppConfig = {
        ...cfg,
        slaveId: h.slaveId,
        baudRate: h.baudRate || cfg.baudRate,
      };
      if (pid) {
        const customV = deviceDb.vfds.find((v) => v.id === pid);
        if (customV) {
          nextCfg = {
            ...nextCfg,
            profile: customV.id,
            parity: customV.defaultParity ?? nextCfg.parity,
            maxFreqHz: customV.maxFreqHz || 50,
            registers: { ...customV.registers },
          };
        } else if (pid in VFD_PROFILES) {
          const pr = VFD_PROFILES[pid as BuiltInVfdProfileId];
          nextCfg = {
            ...nextCfg,
            profile: pid,
            maxFreqHz: pr.maxFreqHz,
            registers: { ...pr.registers },
          };
        }
      }
      setCfg(nextCfg);
      onSaveConfig(nextCfg, false);
      onSwitchToHmi();
      return;
    }

    if (h.baudRate && h.baudRate !== cfg.baudRate) {
      setCfg((p) => ({ ...p, baudRate: h.baudRate }));
    }
    const pid = h.recognizedProfileId;
    if (pid && pid.startsWith('coriolis:')) {
      const corKey = pid.slice('coriolis:'.length) as Exclude<CoriolisModelId, 'custom_coriolis'>;
      const model = CORIOLIS_MODELS[corKey] ?? CORIOLIS_MODELS.sure_smf;
      setResults({});
      setTrend([]);
      setDecFunc(model.funcCode);
      setDecAddr(model.channels[0]?.addr ?? '0x00A7');
      updateSensor((s) => ({
        ...s,
        preset: 'coriolis',
        coriolisModel: corKey in CORIOLIS_MODELS ? corKey : 'sure_smf',
        slaveId: h.slaveId,
        gaugeMax: model.gaugeMax,
        idRegAddr: model.idRegAddr,
        channels: model.channels.map((c) => ({ ...c })),
      }));
      setDiag({
        text: `Применён распознанный датчик: ${h.recognizedName ?? model.name} (ID=${h.slaveId}, ${h.baudRate} бод). Нажмите «ОПРОСИТЬ ДАТЧИК».`,
        tone: 'ok',
      });
      return;
    }
    if (pid) {
      const custom = deviceDb.sensors.find((s) => s.id === pid);
      if (custom) {
        applyCustomSensorProfile(custom, h.slaveId);
        return;
      }
      if (pid in SENSOR_PRESETS) {
        const pr = SENSOR_PRESETS[pid as BuiltInSensorPresetId];
        setResults({});
        setTrend([]);
        updateSensor((s) => ({
          ...s,
          preset: pid,
          slaveId: h.slaveId,
          gaugeMax: pr.gaugeMax,
          idRegAddr: pr.idRegAddr,
          channels: pr.channels.map((c) => ({ ...c })),
        }));
        setDiag({
          text: `Применён распознанный профиль «${pr.name}» (ID=${h.slaveId}, ${h.baudRate} бод). Нажмите «ОПРОСИТЬ ДАТЧИК».`,
          tone: 'ok',
        });
        return;
      }
    }
    updateSensor((s) => ({ ...s, slaveId: h.slaveId }));
    setDiag({
      text: `Выбран найденный датчик Slave ID=${h.slaveId} (${h.funcCode}, ${h.baudRate} бод). Нажмите «ОПРОСИТЬ ДАТЧИК».`,
      tone: 'ok',
    });
  };

  const handleCoriolisModelChange = (modelId: CoriolisModelId) => {
    if (modelId === 'custom_coriolis') {
      updateSensor((s) => ({ ...s, preset: 'coriolis', coriolisModel: 'custom_coriolis' }));
      return;
    }
    const model = CORIOLIS_MODELS[modelId];
    setResults({});
    setTrend([]);
    const tempCh = model.channels.find((c) => c.beacon) ?? model.channels[0];
    setDecFunc(model.funcCode);
    setDecAddr(tempCh?.addr ?? '0x00A7');
    updateSensor((s) => ({
      ...s,
      preset: 'coriolis',
      coriolisModel: modelId,
      slaveId: model.defaultSlaveId,
      gaugeMax: model.gaugeMax,
      idRegAddr: model.idRegAddr,
      channels: model.channels.map((c) => ({ ...c })),
    }));
    setDiag({
      text: `Загружена карта Кориолиса «${model.name}» (${model.startInfo}). Нажмите «ОПРОСИТЬ ДАТЧИК».`,
      tone: 'idle',
    });
  };

  const handleCoriolisByteOrder = (order: 'ABCD' | 'CDAB') => {
    const dt: SensorDataType = order === 'CDAB' ? 'FLOAT32_CDAB' : 'FLOAT32_ABCD';
    updateSensor((s) => ({
      ...s,
      channels: s.channels.map((c) =>
        c.dataType === 'FLOAT32_ABCD' || c.dataType === 'FLOAT32_CDAB' ? { ...c, dataType: dt } : c
      ),
    }));
  };

  const handleCoriolisFuncCode = (fc: '03' | '04') => {
    setDecFunc(fc);
    updateSensor((s) => ({
      ...s,
      channels: s.channels.map((c) => ({ ...c, funcCode: fc })),
    }));
  };

  const handleCoriolisChannelUnit = (channelId: string, unit: string, multiplier: number) => {
    updateSensor((s) => ({
      ...s,
      channels: s.channels.map((c) => (c.id === channelId ? { ...c, unit, multiplier, scale: 1 } : c)),
    }));
  };

  const pollSensorOnce = useCallback(
    (silent = false) => {
      if (!connected) {
        if (!silent) setDiag({ text: 'COM-порт отключен. Подключите порт на вкладке «Управление ЧРП».', tone: 'err' });
        return;
      }
      const enabled = sensor.channels.filter((c) => c.enabled);
      if (enabled.length === 0) {
        if (!silent) setDiag({ text: 'Включите хотя бы один измерительный канал в левой панели.', tone: 'err' });
        return;
      }

      const logBatch: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [];
      const nextRes: Record<string, ChannelReadResult> = { ...results };
      let totalMs = 0;
      let okCount = 0;
      let firstErr = '';

      for (const ch of enabled) {
        const parsedAddr = parseUint16(ch.addr);
        if (!parsedAddr.ok) {
          const msg = `Адрес ${ch.name}: ${parsedAddr.error}`;
          nextRes[ch.id] = {
            id: ch.id,
            ok: false,
            value: 0,
            rawValue: 0,
            rawHex: '—',
            rawDec: '—',
            latencyMs: 0,
            error: msg,
          };
          if (!firstErr) firstErr = msg;
          continue;
        }
        const qty = sensorDataTypeRegs(ch.dataType);
        const fc: 3 | 4 = ch.funcCode === '04' ? 4 : 3;
        const ex = simulateSensorExchange({
          slaveId: sensor.slaveId,
          funcCode: fc,
          address: parsedAddr.value,
          quantity: qty,
          faultMode,
          timeoutMs: cfg.timeoutMs,
          sensors: sensorsRef.current,
          preferredKind: sensor.preset,
        });
        totalMs += ex.latencyMs;
        logBatch.push({ kind: 'TX', text: bytesToHex(ex.txFrame) });
        if (ex.rxFrame) logBatch.push({ kind: 'RX', text: bytesToHex(ex.rxFrame) });

        if (!ex.ok || !ex.values) {
          const msg = ex.error ?? 'Нет ответа от датчика';
          nextRes[ch.id] = {
            id: ch.id,
            ok: false,
            value: 0,
            rawValue: 0,
            rawHex: '—',
            rawDec: '—',
            latencyMs: ex.latencyMs,
            error: msg,
          };
          if (!firstErr) firstErr = msg;
        } else {
          const dec = decodeSensorChannel(ch.dataType, ex.values, ch.scale, ch.multiplier ?? 1);
          okCount++;
          nextRes[ch.id] = {
            id: ch.id,
            ok: true,
            value: dec.value,
            rawValue: dec.rawValue,
            rawHex: dec.rawHex,
            rawDec: dec.rawDec,
            latencyMs: ex.latencyMs,
          };
        }
      }

      if (okCount === 0 && firstErr) {
        logBatch.push({ kind: 'ERR', text: `Опрос датчика ID=${sensor.slaveId}: ${firstErr}` });
      }
      onPushLogs(logBatch);
      setResults(nextRes);
      setLatencyMs(totalMs);
      pulseLed(okCount > 0);

      if (okCount === 0) {
        setErrCount((c) => c + 1);
        if (!silent) setDiag({ text: firstErr || 'Датчик не ответил', tone: 'err' });
        return;
      }

      const ch1 = enabled[0];
      const ch2 = enabled[1];
      const r1 = ch1 ? nextRes[ch1.id] : undefined;
      const r2 = ch2 ? nextRes[ch2.id] : undefined;
      const nowStr = new Date().toLocaleTimeString('ru-RU', { hour12: false });

      setTrend((prev) => {
        const next = [
          ...prev,
          {
            ts: nowStr,
            v1: r1?.ok ? r1.value : null,
            v2: r2?.ok ? r2.value : null,
            row: enabled.map((c) => (nextRes[c.id]?.ok ? Number(nextRes[c.id].value.toFixed(3)) : '')),
          },
        ];
        return next.length > 120 ? next.slice(-120) : next;
      });

      if (!silent) {
        setDiag({
          text: `Датчик Slave ID=${sensor.slaveId} ответил: считано каналов ${okCount}/${enabled.length} (${totalMs} мс).`,
          tone: 'ok',
        });
      }
    },
    [cfg.timeoutMs, connected, faultMode, onPushLogs, pulseLed, results, sensor, sensorsRef]
  );

  // Автоопрос
  useEffect(() => {
    if (!autoPoll || !connected) return;
    pollSensorOnce(true);
    const id = window.setInterval(() => {
      pollSensorOnce(true);
    }, pollMs);
    return () => window.clearInterval(id);
  }, [autoPoll, connected, pollMs, pollSensorOnce]);

  // Автоматический однократный опрос при входе на экран и при смене пресета/модели Кориолиса
  const lastPollKeyRef = useRef('');
  useEffect(() => {
    if (!connected) return;
    const key = `${sensor.preset}:${sensor.coriolisModel}`;
    if (lastPollKeyRef.current !== key) {
      lastPollKeyRef.current = key;
      const t = window.setTimeout(() => pollSensorOnce(true), 40);
      return () => window.clearTimeout(t);
    }
  }, [connected, sensor.preset, sensor.coriolisModel, pollSensorOnce]);

  // Рисование живого графика датчика
  useEffect(() => {
    const canvas = trendCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const padL = 44;
    const padR = 48;
    const padT = 10;
    const padB = 16;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    ctx.fillStyle = '#060a10';
    ctx.fillRect(padL, padT, plotW, plotH);

    ctx.strokeStyle = '#152236';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
    }

    if (trend.length < 2) {
      ctx.fillStyle = '#475569';
      ctx.textAlign = 'center';
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillText(
        'Включите автоопрос или нажмите «ОПРОСИТЬ ДАТЧИК» для построения живого графика',
        padL + plotW / 2,
        padT + plotH / 2 + 4
      );
      return;
    }

    const v1s = trend.map((p) => p.v1).filter((v): v is number => v !== null);
    const min1 = Math.min(0, ...v1s);
    const max1 = Math.max(sensor.gaugeMax || 10, ...v1s, min1 + 1);
    const span1 = Math.max(0.01, max1 - min1);

    ctx.font = '10px Consolas, monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.textAlign = 'right';
    ctx.fillText(max1.toFixed(1), padL - 4, padT + 8);
    ctx.fillText(((max1 + min1) / 2).toFixed(1), padL - 4, padT + plotH / 2 + 3);
    ctx.fillText(min1.toFixed(1), padL - 4, padT + plotH);

    const stepX = plotW / Math.max(1, trend.length - 1);

    ctx.beginPath();
    let started = false;
    trend.forEach((pt, idx) => {
      if (pt.v1 === null) return;
      const x = padL + idx * stepX;
      const y = padT + plotH - ((pt.v1 - min1) / span1) * plotH;
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 2;
    ctx.stroke();

    const v2s = trend.map((p) => p.v2).filter((v): v is number => v !== null);
    if (v2s.length >= 2) {
      const min2 = Math.min(...v2s) - 1;
      const max2 = Math.max(...v2s) + 1;
      const span2 = Math.max(0.1, max2 - min2);
      ctx.fillStyle = '#4ade80';
      ctx.textAlign = 'left';
      ctx.fillText(max2.toFixed(1), padL + plotW + 4, padT + 8);
      ctx.fillText(min2.toFixed(1), padL + plotW + 4, padT + plotH);

      ctx.beginPath();
      let st2 = false;
      trend.forEach((pt, idx) => {
        if (pt.v2 === null) return;
        const x = padL + idx * stepX;
        const y = padT + plotH - ((pt.v2 - min2) / span2) * plotH;
        if (!st2) {
          ctx.moveTo(x, y);
          st2 = true;
        } else {
          ctx.lineTo(x, y);
        }
      });
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }, [trend, sensor.gaugeMax]);

  const handleFastScan = async () => {
    if (!connected) {
      setDiag({ text: 'COM-порт не подключен.', tone: 'err' });
      return;
    }
    const sId = Math.max(1, Math.min(247, scanStart));
    const eId = Math.max(sId, Math.min(247, scanEnd));
    const parsedAddr = parseUint16(scanAddr);
    const testAddr = parsedAddr.ok ? parsedAddr.value : 0x0000;
    const baudsToScan = scanBauds
      ? Array.from(new Set([cfg.baudRate, 9600, 19200, 38400]))
      : [cfg.baudRate];

    setAutoPoll(false);
    scanAbortRef.current = false;
    setScanning(true);
    setBusScanHits([]);
    setSelectedBusHitIdx(0);
    setScanProgress(0);
    setScanTotal((eId - sId + 1) * baudsToScan.length);
    onPushLogs([
      {
        kind: 'INFO',
        text: `Умный поиск на шине RS-485: ID ${sId}..${eId}, адрес 0x${testAddr.toString(16).toUpperCase().padStart(4, '0')}, скорости [${baudsToScan.join('/')}]${scanRecognize ? ', распознавание FC43 + база' : ''}`,
      },
    ]);

    const hits: BusScanHit[] = [];
    const seenKey = new Set<string>();
    let step = 0;

    for (const baud of baudsToScan) {
      for (let id = sId; id <= eId; id++) {
        if (scanAbortRef.current) break;
        await new Promise((r) => window.setTimeout(r, 16));
        if (scanAbortRef.current) break;
        step++;

        // 1) Проверка виртуального ЧРП на шине (чтобы в сводке были видны и ЧРП, и датчики)
        if (baud === cfg.baudRate) {
          const vfdRes = simulateModbusExchange({
            slaveId: id,
            expectedSlaveId: cfg.slaveId,
            funcCode: 3,
            address: 0x2100,
            quantity: 1,
            faultMode,
            timeoutMs: 120,
            vfd: vfdRef.current,
            regMap: cfg.registers,
          });
          if (vfdRes.ok) {
            const vKey = `${baud}:${id}:vfd`;
            if (!seenKey.has(vKey)) {
              seenKey.add(vKey);
              const recV = scanRecognize ? recognizeSimulatedVfd(id, cfg.profile, deviceDb.vfds) : null;
              hits.push({
                slaveId: id,
                funcCode: 'FC 03',
                latencyMs: vfdRes.latencyMs,
                baudRate: baud,
                recognizedKind: scanRecognize ? 'vfd' : '',
                recognizedProfileId: recV?.profileId,
                recognizedName: recV?.name,
                confidence: recV?.confidence,
                idSource: recV?.idSource,
                deviceVendor: recV?.deviceVendor,
                deviceProduct: recV?.deviceProduct,
              });
              setBusScanHits([...hits]);
            }
          }
        }

        // 2) Проверка виртуальных датчиков (на текущей скорости шины или defaultBaud из базы)
        const customAtBaud = deviceDb.sensors.find((cs) => cs.defaultSlaveId === id && cs.defaultBaud === baud);
        const canRespondAtBaud = baud === cfg.baudRate || Boolean(customAtBaud);

        if (canRespondAtBaud) {
          let res = simulateSensorExchange({
            slaveId: id,
            funcCode: 3,
            address: testAddr,
            quantity: 1,
            faultMode,
            timeoutMs: 120,
            sensors: sensorsRef.current,
            preferredKind: sensor.preset,
          });
          let fcLabel: 'FC 03' | 'FC 04' = 'FC 03';
          let found = res.ok;

          if (!found) {
            const res4 = simulateSensorExchange({
              slaveId: id,
              funcCode: 4,
              address: testAddr,
              quantity: 1,
              faultMode,
              timeoutMs: 120,
              sensors: sensorsRef.current,
              preferredKind: sensor.preset,
            });
            if (res4.ok) {
              res = res4;
              fcLabel = 'FC 04';
              found = true;
            }
          }

          if (found && res.values) {
            const dedup = `${baud}:${id}:sensor`;
            if (!seenKey.has(dedup)) {
              seenKey.add(dedup);
              const v = res.values[0] ?? 0;
              const rec = scanRecognize
                ? recognizeSimulatedSensor(id, fcLabel === 'FC 04' ? '04' : '03', sensorsRef.current, deviceDb.sensors)
                : null;
              hits.push({
                slaveId: id,
                funcCode: fcLabel,
                latencyMs: res.latencyMs,
                sampleValue: `${v} (0x${v.toString(16).toUpperCase().padStart(4, '0')})`,
                baudRate: baud,
                recognizedKind: scanRecognize ? 'sensor' : '',
                recognizedProfileId: rec?.profileId,
                recognizedName: rec?.name,
                confidence: rec?.confidence,
                idSource: rec?.idSource,
                deviceVendor: rec?.deviceVendor,
                deviceProduct: rec?.deviceProduct,
              });
              setBusScanHits([...hits]);
            }
          }
        }
        setScanProgress(step);
      }
      if (scanAbortRef.current) break;
    }

    setScanning(false);
    const cnt = countBusScanHits(hits);
    onPushLogs([
      {
        kind: 'INFO',
        text: `Поиск завершен: всего ${cnt.total} (ЧРП: ${cnt.vfd}, датчиков: ${cnt.sensor}, неизвестных: ${cnt.unknown}).`,
      },
    ]);
    if (!scanAbortRef.current) {
      setSelectedBusHitIdx(0);
      setScanSummaryOpen(true);
    }
  };

  const handleDecodeNow = () => {
    if (!connected) {
      setDiag({ text: 'COM-порт не подключен.', tone: 'err' });
      return;
    }
    const parsedAddr = parseUint16(decAddr);
    if (!parsedAddr.ok) {
      setDiag({ text: `Адрес декодера: ${parsedAddr.error}`, tone: 'err' });
      return;
    }
    const fc: 3 | 4 = decFunc === '04' ? 4 : 3;
    const ex = simulateSensorExchange({
      slaveId: sensor.slaveId,
      funcCode: fc,
      address: parsedAddr.value,
      quantity: 2,
      faultMode,
      timeoutMs: cfg.timeoutMs,
      sensors: sensorsRef.current,
      preferredKind: sensor.preset,
    });
    const batch: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [{ kind: 'TX', text: bytesToHex(ex.txFrame) }];
    if (ex.rxFrame) batch.push({ kind: 'RX', text: bytesToHex(ex.rxFrame) });
    pulseLed(ex.ok);

    if (!ex.ok || !ex.values) {
      batch.push({ kind: 'ERR', text: `Декодер ID=${sensor.slaveId}: ${ex.error ?? 'нет ответа'}` });
      onPushLogs(batch);
      setDiag({ text: ex.error ?? 'Ошибка чтения декодера', tone: 'err' });
      return;
    }

    onPushLogs(batch);
    const dec = decodeTwoRegsAllFormats(ex.values[0] ?? 0, ex.values[1] ?? 0);
    setDecoded(dec);
    setDiag({
      text: `Декодер ID=${sensor.slaveId}, адрес ${decAddr} (FC ${decFunc}): считано 2 регистра за ${ex.latencyMs} мс.`,
      tone: 'ok',
    });
  };

  const handleConfirmChangeSlaveId = () => {
    setConfirmSetId(false);
    if (!connected) {
      setDiag({ text: 'COM-порт не подключен.', tone: 'err' });
      return;
    }
    const parsedReg = parseUint16(sensor.idRegAddr);
    if (!parsedReg.ok) {
      setDiag({ text: `Регистр адреса: ${parsedReg.error}`, tone: 'err' });
      return;
    }
    const targetId = Math.max(1, Math.min(247, newSlaveId));
    const ex = simulateSensorExchange({
      slaveId: sensor.slaveId,
      funcCode: 6,
      address: parsedReg.value,
      singleValue: targetId,
      faultMode,
      timeoutMs: cfg.timeoutMs,
      sensors: sensorsRef.current,
      preferredKind: sensor.preset,
    });
    const batch: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [{ kind: 'TX', text: bytesToHex(ex.txFrame) }];
    if (ex.rxFrame) batch.push({ kind: 'RX', text: bytesToHex(ex.rxFrame) });

    if (!ex.ok) {
      batch.push({ kind: 'ERR', text: `Смена Slave ID датчика: ${ex.error ?? 'ошибка'}` });
      onPushLogs(batch);
      setDiag({ text: ex.error ?? 'Не удалось сменить Slave ID датчика', tone: 'err' });
      return;
    }

    batch.push({
      kind: 'INFO',
      text: `Датчику ID=${sensor.slaveId} записан новый Slave ID=${targetId} (регистр ${sensor.idRegAddr}, ${ex.latencyMs} мс).`,
    });
    onPushLogs(batch);
    updateSensor((s) => ({ ...s, slaveId: targetId }));
    setDiag({
      text: `Новый Slave ID=${targetId} записан в регистр ${sensor.idRegAddr} (${ex.latencyMs} мс).`,
      tone: 'ok',
    });
  };

  const handleConfirmBroadcastResetLft = () => {
    setConfirmBroadcastReset(false);
    if (!connected) {
      setDiag({ text: 'COM-порт не подключен.', tone: 'err' });
      return;
    }
    const ex = simulateSensorExchange({
      slaveId: 0,
      funcCode: 6,
      address: 0x0005,
      singleValue: 1,
      faultMode,
      timeoutMs: cfg.timeoutMs,
      sensors: sensorsRef.current,
      preferredKind: 'pressure_lft2800',
    });
    onPushLogs([
      { kind: 'TX', text: bytesToHex(ex.txFrame) },
      { kind: 'INFO', text: 'Отправлена широковещательная команда LFT2800 (00 06 00 05 00 01 59 DA): сброс адреса на ID=1 (без ответа).' },
    ]);
    updateSensor((s) => ({ ...s, slaveId: 1 }));
    setDiag({
      text: 'Широковещательная команда сброса адреса LFT2800 → ID=1 отправлена (00 06 00 05 00 01 59 DA). Ответ не требуется.',
      tone: 'ok',
    });
  };

  const handleExportCsv = () => {
    if (trend.length === 0) {
      setDiag({ text: 'Нет накопленных точек для экспорта CSV.', tone: 'err' });
      return;
    }
    const enabled = sensor.channels.filter((c) => c.enabled);
    const header = ['Время', ...enabled.map((c) => `${c.name} (${c.unit || 'ед.'})`)].join(';');
    const rows = trend.map((pt) => [pt.ts, ...pt.row].join(';'));
    const blob = new Blob([`\uFEFF${[header, ...rows].join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sensor-${sensor.preset}-id${sensor.slaveId}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setDiag({ text: `Экспортирован CSV-журнал (${trend.length} замеров).`, tone: 'ok' });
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
    a.download = `modbus-sensor-log-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const enabledChannels = sensor.channels.filter((c) => c.enabled);
  const primaryCh = enabledChannels[0] ?? sensor.channels[0];
  const secondaryCh = enabledChannels[1];
  const primaryRes = primaryCh ? results[primaryCh.id] : undefined;
  const secondaryRes = secondaryCh ? results[secondaryCh.id] : undefined;

  // Данные для живого Кориолиса
  const corMassCh = sensor.channels.find((c) => c.id === 'cor_mass') ?? enabledChannels[0];
  const corDensCh = sensor.channels.find((c) => c.id === 'cor_dens') ?? enabledChannels[1];
  const corTempCh = sensor.channels.find((c) => c.id === 'cor_temp' || c.beacon) ?? enabledChannels[2];
  const corVolCh = sensor.channels.find((c) => c.id === 'cor_vol') ?? enabledChannels[3];
  const corMassRes = corMassCh ? results[corMassCh.id] : undefined;
  const corDensRes = corDensCh ? results[corDensCh.id] : undefined;
  const corTempRes = corTempCh ? results[corTempCh.id] : undefined;

  const activeCoriolisMeta =
    sensor.coriolisModel !== 'custom_coriolis' ? CORIOLIS_MODELS[sensor.coriolisModel] : null;
  const activeCoriolisByteOrder: 'ABCD' | 'CDAB' =
    corMassCh?.dataType === 'FLOAT32_CDAB' ? 'CDAB' : 'ABCD';
  const activeCoriolisFunc: '03' | '04' = corMassCh?.funcCode === '03' ? '03' : '04';

  const currentMassOpt =
    MASS_UNIT_OPTIONS.find(
      (o) => o.unit === corMassCh?.unit && Math.abs(o.mult - (corMassCh?.multiplier ?? 1)) < 0.01
    )?.key ?? 'kg_min';
  const currentDensOpt =
    DENSITY_UNIT_OPTIONS.find(
      (o) => o.unit === corDensCh?.unit && Math.abs(o.mult - (corDensCh?.multiplier ?? 1)) < 0.01
    )?.key ?? 'kg_m3_1000';
  const currentVolOpt =
    VOL_UNIT_OPTIONS.find(
      (o) => o.unit === corVolCh?.unit && Math.abs(o.mult - (corVolCh?.multiplier ?? 1)) < 0.1
    )?.key ?? 'm3_h';

  const updateChannelField = (idx: number, patch: Partial<SensorChannel>) => {
    updateSensor((s) => ({
      ...s,
      preset: s.preset === 'coriolis' ? 'coriolis' : 'custom',
      coriolisModel: s.preset === 'coriolis' ? 'custom_coriolis' : s.coriolisModel,
      channels: s.channels.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
    }));
  };

  const addChannel = () => {
    if (sensor.channels.length >= 6) return;
    const n = sensor.channels.length + 1;
    updateSensor((s) => ({
      ...s,
      preset: s.preset === 'coriolis' ? 'coriolis' : 'custom',
      coriolisModel: s.preset === 'coriolis' ? 'custom_coriolis' : s.coriolisModel,
      channels: [
        ...s.channels,
        {
          id: `ch_${Date.now()}`,
          name: `Канал ${n}`,
          funcCode: s.preset === 'coriolis' ? activeCoriolisFunc : '03',
          addr: `0x000${n - 1}`,
          dataType: s.preset === 'coriolis' ? (activeCoriolisByteOrder === 'CDAB' ? 'FLOAT32_CDAB' : 'FLOAT32_ABCD') : 'UINT16',
          scale: 1,
          multiplier: 1,
          unit: '',
          enabled: true,
        },
      ],
    }));
  };

  const removeChannel = (idx: number) => {
    if (sensor.channels.length <= 1) return;
    updateSensor((s) => ({
      ...s,
      preset: s.preset === 'coriolis' ? 'coriolis' : 'custom',
      coriolisModel: s.preset === 'coriolis' ? 'custom_coriolis' : s.coriolisModel,
      channels: s.channels.filter((_, i) => i !== idx),
    }));
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-4 sm:px-6">
      {/* Статусная строка шины */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#1e2c40] bg-[#0e1521] px-4 py-2.5 text-xs text-slate-300">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold text-slate-100">Проверка датчиков Modbus RTU</span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className={`font-mono ${connected ? 'text-emerald-400' : 'text-red-400'}`}>
            {connected
              ? `● Линия: ${cfg.port} · ${cfg.baudRate} ${cfg.dataBits}${cfg.parity}${cfg.stopBits}`
              : '○ Порт отключен (подключите на экране ЧРП)'}
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="font-mono text-cyan-300">Slave ID датчика: {sensor.slaveId}</span>
        </div>
        <div className="font-mono text-[11px] text-slate-400">
          Симулятор RS-485: ID 1 (LFT2800 / Кориолис SMF) · ID 11 (XY-MD02) · ID 12 (ОВЕН) · ID 13 (SDM)
        </div>
      </div>

      {/* 2-колоночная HMI-компоновка */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[350px_1fr]">
        {/* Левая колонка */}
        <aside className="flex flex-col gap-4">
          {/* Пресет и параметры датчика */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex items-center justify-between border-b border-[#1d2a3d] pb-2">
              <h2 className="text-sm font-semibold text-slate-100">Настройки датчика Modbus</h2>
              <button
                type="button"
                onClick={() => {
                  if (onSaveConfig(cfg, false)) {
                    setDiag({ text: 'Настройки датчика и каналы сохранены.', tone: 'ok' });
                  }
                }}
                className="inline-flex items-center gap-1 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-[#1f2e45] whitespace-nowrap"
              >
                <Save className="h-3.5 w-3.5" />
                Сохранить
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="sensorPreset" className="mb-1 block text-xs text-slate-400">
                  Тип датчика (пресет карты регистров)
                </label>
                <select
                  id="sensorPreset"
                  value={sensor.preset}
                  onChange={(e) => handlePresetChange(e.target.value as SensorPresetId)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                >
                  {deviceDb.sensors.length > 0 && (
                    <optgroup label="★ Моя база датчиков">
                      {deviceDb.sensors.map((cs) => (
                        <option key={cs.id} value={cs.id}>
                          ★ {formatDeviceLabel(cs)} · {formatSensorCategoryLabel(cs)} (ID {cs.defaultSlaveId})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Заводские пресеты">
                    <option value="pressure_lft2800">Датчик давления LFT2800 (по умолчанию)</option>
                    <option value="coriolis">Кориолисовый расходомер (Кориолис)</option>
                    <option value="temp_hum_xy">Температура / Влажность (XY-MD02 / SHT20)</option>
                    <option value="oven_mv110">Модуль входов (ОВЕН МВ110, Float32 CDAB)</option>
                    <option value="sdm_meter">Счётчик / Анализатор сети (SDM)</option>
                  </optgroup>
                  <optgroup label="Пользовательский">
                    <option value="custom">Пользовательский (конструктор)</option>
                    <option value="__add_new_sensor__">+ Добавить свой датчик в базу...</option>
                  </optgroup>
                </select>

                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSensorModalEdit(null);
                      setSensorModalAllowDraft(false);
                      setSensorModalOpen(true);
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-cyan-500/50 bg-cyan-950/50 px-2 py-1 text-[11px] font-semibold text-cyan-300 hover:bg-cyan-900/60 whitespace-nowrap"
                  >
                    <Plus className="h-3 w-3" />
                    В базу
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSensorModalEdit(activeCustomSensor);
                      setSensorModalAllowDraft(false);
                      setSensorModalOpen(true);
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-[#2a3c57] bg-[#162235] px-2 py-1 text-[11px] font-semibold text-slate-200 hover:bg-[#1f314d] whitespace-nowrap"
                  >
                    <Pencil className="h-3 w-3" />
                    {activeCustomSensor ? 'Изменить' : 'Копия в базу'}
                  </button>
                  {activeCustomSensor && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteSensorId(activeCustomSensor.id)}
                      className="inline-flex items-center justify-center gap-1 rounded border border-red-900/80 bg-red-950/50 px-2 py-1 text-[11px] font-semibold text-red-300 hover:bg-red-900/60"
                      title="Удалить датчик из базы"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>

                {activeCustomSensor && (
                  <div className="mt-2 rounded border border-cyan-900/70 bg-[#0b1322] px-2.5 py-1.5 text-[11px] text-slate-300">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-cyan-300">
                        ★ {formatDeviceLabel(activeCustomSensor)}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {activeCustomSensor.defaultBaud} 8{activeCustomSensor.defaultParity}1
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-sky-300/90">
                      Категория: {formatSensorCategoryLabel(activeCustomSensor)}
                    </div>
                    {activeCustomSensor.note && (
                      <div className="mt-0.5 text-[10.5px] text-slate-400">{activeCustomSensor.note}</div>
                    )}
                    <div className="mt-0.5 font-mono text-[10px] text-emerald-400/90">
                      Каналов: {activeCustomSensor.channels.length} · Отпечаток:{' '}
                      {activeCustomSensor.fingerprint?.length ?? 0} т.
                    </div>
                  </div>
                )}

                {confirmDeleteSensorId && activeCustomSensor?.id === confirmDeleteSensorId && (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded border border-red-800/80 bg-red-950/40 px-2.5 py-1.5 text-[11px] text-red-200">
                    <span>Удалить из базы?</span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomSensor(confirmDeleteSensorId)}
                        className="rounded border border-red-700 bg-red-800/80 px-2 py-0.5 font-semibold text-white hover:bg-red-700"
                      >
                        Да
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSensorId(null)}
                        className="rounded border border-[#2a3c57] bg-[#162235] px-2 py-0.5 text-slate-200"
                      >
                        Отмена
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Подменю выбора модели Кориолиса (по принципу выбора ЧРП) */}
              {isCoriolis && (
                <div className="space-y-2.5 rounded-md border border-sky-900/70 bg-[#0b1322] p-3">
                  <div>
                    <label htmlFor="coriolisModelSelect" className="mb-1 block text-xs font-medium text-sky-300">
                      Модель Кориолиса (карта регистров)
                    </label>
                    <select
                      id="coriolisModelSelect"
                      value={sensor.coriolisModel}
                      onChange={(e) => handleCoriolisModelChange(e.target.value as CoriolisModelId)}
                      className="w-full rounded border border-sky-700/70 bg-[#070d18] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                    >
                      <option value="sure_smf">Sure / SMF (FT-01, по умолчанию)</option>
                      <option value="krohne_optimass">KROHNE OPTIMASS (MFC 300 / 400)</option>
                      <option value="emerson_micromotion">Emerson Micro Motion (1700 / 2700)</option>
                      <option value="eh_promass">Endress+Hauser Promass (83 / 100 / 300)</option>
                      <option value="emis_mass260">ЭМИС-МАСС 260</option>
                      <option value="custom_coriolis">Пользовательский Кориолис</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="mb-1 block text-[11px] text-slate-400">Порядок байт Float32</span>
                      <div className="grid grid-cols-2 gap-1 rounded border border-[#22324a] bg-[#070b12] p-0.5">
                        <button
                          type="button"
                          onClick={() => handleCoriolisByteOrder('ABCD')}
                          className={`rounded py-1 font-mono text-[11px] font-semibold transition-colors ${
                            activeCoriolisByteOrder === 'ABCD'
                              ? 'bg-cyan-600 text-slate-950'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          ABCD
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCoriolisByteOrder('CDAB')}
                          className={`rounded py-1 font-mono text-[11px] font-semibold transition-colors ${
                            activeCoriolisByteOrder === 'CDAB'
                              ? 'bg-cyan-600 text-slate-950'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          CDAB
                        </button>
                      </div>
                    </div>

                    <div>
                      <span className="mb-1 block text-[11px] text-slate-400">Функция Modbus</span>
                      <div className="grid grid-cols-2 gap-1 rounded border border-[#22324a] bg-[#070b12] p-0.5">
                        <button
                          type="button"
                          onClick={() => handleCoriolisFuncCode('03')}
                          className={`rounded py-1 font-mono text-[11px] font-semibold transition-colors ${
                            activeCoriolisFunc === '03'
                              ? 'bg-cyan-600 text-slate-950'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          03 (4x)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCoriolisFuncCode('04')}
                          className={`rounded py-1 font-mono text-[11px] font-semibold transition-colors ${
                            activeCoriolisFunc === '04'
                              ? 'bg-cyan-600 text-slate-950'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          04 (3x)
                        </button>
                      </div>
                    </div>
                  </div>

                  {activeCoriolisMeta && (
                    <div className="font-mono text-[10.5px] text-slate-400">
                      Старт: <span className="text-sky-300">{activeCoriolisMeta.startInfo}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="sensorSlaveId" className="mb-1 block text-xs text-slate-400">
                    Slave ID датчика
                  </label>
                  <input
                    id="sensorSlaveId"
                    type="number"
                    min={1}
                    max={247}
                    value={sensor.slaveId}
                    onChange={(e) =>
                      updateSensor((s) => ({
                        ...s,
                        slaveId: Math.max(1, Math.min(247, Number(e.target.value) || 1)),
                      }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="sensorGaugeMax" className="mb-1 block text-xs text-slate-400">
                    {isCoriolis ? 'Шкала расхода (макс.)' : 'Шкала манометра'}
                  </label>
                  <input
                    id="sensorGaugeMax"
                    type="number"
                    min={0.1}
                    step="any"
                    value={sensor.gaugeMax}
                    onChange={(e) =>
                      updateSensor((s) => ({
                        ...s,
                        gaugeMax: Math.max(0.1, Number(e.target.value) || 10),
                      }))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Умный поиск датчика */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <h2 className="mb-3 border-b border-[#1d2a3d] pb-2 text-sm font-semibold text-slate-100">
              Умный поиск датчика (FC43 + база)
            </h2>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">От ID</label>
                <input
                  type="number"
                  min={1}
                  max={247}
                  value={scanStart}
                  onChange={(e) => setScanStart(Number(e.target.value) || 1)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">До ID</label>
                <input
                  type="number"
                  min={1}
                  max={247}
                  value={scanEnd}
                  onChange={(e) => setScanEnd(Number(e.target.value) || 20)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Регистр</label>
                <input
                  value={scanAddr}
                  onChange={(e) => setScanAddr(e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
            </div>

            <div className="mt-2.5 space-y-1.5">
              <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-slate-300 select-none">
                <input
                  type="checkbox"
                  checked={scanRecognize}
                  onChange={(e) => setScanRecognize(e.target.checked)}
                  className="h-3.5 w-3.5 accent-cyan-400"
                />
                <span>Распознавать марку/модель (FC43 + база)</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-slate-300 select-none">
                <input
                  type="checkbox"
                  checked={scanBauds}
                  onChange={(e) => setScanBauds(e.target.checked)}
                  className="h-3.5 w-3.5 accent-cyan-400"
                />
                <span>Автоперебор скоростей (9600 / 19200 / 38400)</span>
              </label>
            </div>

            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                disabled={scanning}
                onClick={handleFastScan}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-cyan-500/80 bg-cyan-600 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-500 disabled:opacity-50"
              >
                <Search className="h-3.5 w-3.5" />
                {scanning ? `Поиск ${scanProgress}/${scanTotal}...` : 'Найти и распознать'}
              </button>
              {scanning && (
                <button
                  type="button"
                  onClick={() => {
                    scanAbortRef.current = true;
                  }}
                  className="inline-flex items-center gap-1 rounded border border-red-900 bg-red-950/70 px-2.5 py-1.5 text-xs font-semibold text-red-200 hover:bg-red-900"
                >
                  <Square className="h-3 w-3" />
                  Стоп
                </button>
              )}
            </div>

            {scanTotal > 0 && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded border border-[#1d2b40] bg-[#070b12]">
                <div
                  className="h-full bg-cyan-400 transition-all"
                  style={{ width: `${Math.round((scanProgress / scanTotal) * 100)}%` }}
                />
              </div>
            )}

            {busScanHits.length > 0 && (() => {
              const cnt = countBusScanHits(busScanHits);
              const safeIdx = Math.min(selectedBusHitIdx, busScanHits.length - 1);
              return (
                <div className="mt-2.5 rounded-md border border-[#1e314b] bg-[#0a1322] p-2.5">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="font-mono text-[10.5px] font-semibold text-sky-300">
                      На шине: ЧРП {cnt.vfd} · Датч. {cnt.sensor}
                      {cnt.unknown > 0 ? ` · Неизв. ${cnt.unknown}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => setScanSummaryOpen(true)}
                      className="rounded border border-[#2a3c57] bg-[#162235] px-2 py-0.5 text-[10.5px] font-semibold text-slate-200 hover:bg-[#1f314d] whitespace-nowrap"
                    >
                      Итоги ({cnt.total})
                    </button>
                  </div>
                  <div className="flex gap-1.5">
                    <select
                      aria-label="Выбор найденного устройства на шине"
                      value={safeIdx}
                      onChange={(e) => {
                        const idx = Number(e.target.value);
                        setSelectedBusHitIdx(idx);
                        const chosen = busScanHits[idx];
                        if (chosen) handleApplyScannedSensor(chosen, true);
                      }}
                      className="min-w-0 flex-1 rounded border border-[#2b3d58] bg-[#070b12] px-2 py-1 font-mono text-[11px] text-slate-100"
                    >
                      {busScanHits.map((h, i) => (
                        <option key={`${h.baudRate}-${h.slaveId}-${h.recognizedKind || 'u'}-${i}`} value={i}>
                          {formatBusHitOption(h)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const chosen = busScanHits[safeIdx];
                        if (chosen) handleApplyScannedSensor(chosen, true);
                      }}
                      className="shrink-0 rounded border border-cyan-500/70 bg-cyan-950/60 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-900/70"
                    >
                      Выбрать
                    </button>
                  </div>
                </div>
              );
            })()}
          </section>

          {/* Настройка каналов */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex items-center justify-between border-b border-[#1d2a3d] pb-2">
              <h2 className="text-sm font-semibold text-slate-100">Каналы опроса (до 6)</h2>
              <button
                type="button"
                disabled={sensor.channels.length >= 6}
                onClick={addChannel}
                className="inline-flex items-center gap-1 rounded border border-[#2a3c57] bg-[#172233] px-2 py-1 text-xs font-medium text-slate-200 hover:bg-[#1f2e45] disabled:opacity-40"
              >
                <Plus className="h-3 w-3" />
                Канал
              </button>
            </div>

            <div className="space-y-2.5">
              {sensor.channels.map((ch, idx) => (
                <div key={ch.id} className="space-y-2 rounded border border-[#1d2b40] bg-[#0a1019] p-2.5">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={ch.enabled}
                      onChange={(e) => updateChannelField(idx, { enabled: e.target.checked })}
                      className="h-3.5 w-3.5 accent-cyan-400"
                    />
                    <input
                      type="text"
                      value={ch.name}
                      onChange={(e) => updateChannelField(idx, { name: e.target.value })}
                      placeholder="Название"
                      className="flex-1 rounded border border-[#2b3d58] bg-[#070b12] px-2 py-1 text-xs text-slate-100"
                    />
                    {sensor.channels.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeChannel(idx)}
                        className="rounded border border-[#2b3d58] bg-[#162132] px-2 py-0.5 text-xs text-slate-400 hover:text-red-300"
                        title="Удалить канал"
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <select
                      value={ch.funcCode}
                      onChange={(e) => updateChannelField(idx, { funcCode: e.target.value as '03' | '04' })}
                      className="rounded border border-[#2b3d58] bg-[#070b12] px-1.5 py-1 font-mono text-[11px] text-slate-100"
                    >
                      <option value="03">FC 03</option>
                      <option value="04">FC 04</option>
                    </select>
                    <input
                      value={ch.addr}
                      onChange={(e) => updateChannelField(idx, { addr: e.target.value })}
                      placeholder="0x0000"
                      className="rounded border border-[#2b3d58] bg-[#070b12] px-1.5 py-1 font-mono text-[11px] text-slate-100"
                    />
                    <input
                      value={ch.unit}
                      onChange={(e) => updateChannelField(idx, { unit: e.target.value })}
                      placeholder="Ед."
                      className="rounded border border-[#2b3d58] bg-[#070b12] px-1.5 py-1 font-mono text-[11px] text-slate-100"
                    />
                  </div>
                  <div className="grid grid-cols-[1fr_76px_76px] gap-1.5">
                    <select
                      value={ch.dataType}
                      onChange={(e) => updateChannelField(idx, { dataType: e.target.value as SensorDataType })}
                      className="rounded border border-[#2b3d58] bg-[#070b12] px-1.5 py-1 font-mono text-[11px] text-slate-100"
                    >
                      {DATA_TYPES.map((dt) => (
                        <option key={dt.value} value={dt.value}>
                          {dt.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0.0001}
                      step="any"
                      value={ch.multiplier ?? 1}
                      onChange={(e) =>
                        updateChannelField(idx, { multiplier: Math.max(0.0001, Number(e.target.value) || 1) })
                      }
                      title="Множитель (×)"
                      placeholder="×1"
                      className="rounded border border-[#2b3d58] bg-[#070b12] px-1.5 py-1 font-mono text-[11px] text-slate-100"
                    />
                    <input
                      type="number"
                      min={0.0001}
                      step="any"
                      value={ch.scale}
                      onChange={(e) => updateChannelField(idx, { scale: Math.max(0.0001, Number(e.target.value) || 1) })}
                      title="Делитель (÷)"
                      placeholder="÷1"
                      className="rounded border border-[#2b3d58] bg-[#070b12] px-1.5 py-1 font-mono text-[11px] text-slate-100"
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Смена Slave ID датчика */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <h2 className="mb-3 flex items-center gap-1.5 border-b border-[#1d2a3d] pb-2 text-sm font-semibold text-slate-100">
              <Wrench className="h-3.5 w-3.5 text-amber-400" />
              Смена Slave ID датчика (FC 06)
            </h2>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Регистр адреса</label>
                <input
                  value={sensor.idRegAddr}
                  onChange={(e) => updateSensor((s) => ({ ...s, idRegAddr: e.target.value }))}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Новый Slave ID</label>
                <input
                  type="number"
                  min={1}
                  max={247}
                  value={newSlaveId}
                  onChange={(e) => setNewSlaveId(Math.max(1, Math.min(247, Number(e.target.value) || 1)))}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setConfirmBroadcastReset(false);
                setConfirmSetId(true);
              }}
              className="mt-2.5 w-full rounded border border-[#2a3c57] bg-[#172233] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#1f2e45]"
            >
              Записать новый Slave ID
            </button>

            {isLft2800 && (
              <button
                type="button"
                onClick={() => {
                  setConfirmSetId(false);
                  setConfirmBroadcastReset(true);
                }}
                className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded border border-amber-800/70 bg-amber-950/30 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-950/60"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Сброс неизвестного ID → 1 (Broadcast)
              </button>
            )}

            {confirmSetId && (
              <div className="mt-2.5 space-y-2 rounded border border-amber-600/80 bg-amber-950/50 p-2.5 text-xs text-amber-200">
                <div>
                  Записать датчику ID={sensor.slaveId} новый адрес ID={newSlaveId} в регистр {sensor.idRegAddr}?
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleConfirmChangeSlaveId}
                    className="rounded border border-cyan-500 bg-cyan-600 px-2.5 py-1 text-xs font-bold text-slate-950 hover:bg-cyan-500"
                  >
                    Подтвердить
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmSetId(false)}
                    className="rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs text-slate-200 hover:bg-[#1f2e45]"
                  >
                    Отмена
                  </button>
                </div>
              </div>
            )}

            {confirmBroadcastReset && (
              <div className="mt-2.5 space-y-2 rounded border border-amber-600/80 bg-amber-950/50 p-2.5 text-xs text-amber-200">
                <div>
                  Отправить широковещательный пакет LFT2800 <span className="font-mono">00 06 00 05 00 01 59 DA</span>? На линии должен быть подключен только этот датчик!
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleConfirmBroadcastResetLft}
                    className="rounded border border-amber-500 bg-amber-500 px-2.5 py-1 text-xs font-bold text-slate-950 hover:bg-amber-400"
                  >
                    Отправить сброс
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmBroadcastReset(false)}
                    className="rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs text-slate-200 hover:bg-[#1f2e45]"
                  >
                    Отмена
                  </button>
                </div>
              </div>
            )}
          </section>
        </aside>

        {/* Правая область */}
        <div className="flex min-w-0 flex-col gap-4">
          {/* Главная панель: Живой датчик (Манометр или Кориолис) + карточки каналов */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a3d] pb-2.5">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="text-sm font-semibold text-slate-100">
                  {isCoriolis
                    ? `Мониторинг Кориолиса — ${activeCoriolisMeta?.name ?? 'Пользовательская карта'}`
                    : isLft2800
                    ? 'Мониторинг датчика давления LFT2800 (эталонный)'
                    : activeCustomSensor
                    ? `Мониторинг · ${formatSensorCategoryLabel(activeCustomSensor)} · ★ ${formatDeviceLabel(activeCustomSensor)}`
                    : 'Мониторинг и диагностика датчика'}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-3 font-mono text-xs text-slate-400">
                  <span>
                    Отклик: <strong className="text-sky-300">{latencyMs !== null ? `${latencyMs} мс` : '—'}</strong>
                  </span>
                  <span>
                    Ошибок:{' '}
                    <strong className={errCount > 0 ? 'text-red-400' : 'text-emerald-300'}>{errCount}</strong>
                  </span>
                </div>
                <label className="inline-flex cursor-pointer select-none items-center gap-2 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={autoPoll}
                    onChange={(e) => setAutoPoll(e.target.checked)}
                    className="h-4 w-4 rounded accent-cyan-400"
                  />
                  <span>Автоопрос</span>
                </label>
                <select
                  aria-label="Период автоопроса датчика"
                  value={pollMs}
                  onChange={(e) => setPollMs(Number(e.target.value) as 500 | 1000 | 2000)}
                  className="rounded border border-[#2b3d58] bg-[#090e17] px-2 py-1 font-mono text-xs text-slate-100"
                >
                  <option value={500}>500 мс</option>
                  <option value={1000}>1 сек</option>
                  <option value={2000}>2 сек</option>
                </select>
                <button
                  type="button"
                  onClick={() => pollSensorOnce(false)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-cyan-500/80 bg-cyan-600 px-3.5 py-1.5 text-xs font-bold tracking-wide text-slate-950 hover:bg-cyan-500"
                >
                  <Activity className="h-4 w-4" />
                  ОПРОСИТЬ ДАТЧИК
                </button>
              </div>
            </div>

            {/* Панель быстрого пересчёта единиц (появляется при выборе Кориолиса) */}
            {isCoriolis && (
              <div className="mb-3 space-y-2 rounded-md border border-[#1d2e47] bg-[#0a121f] px-3 py-2.5">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div>
                    <label htmlFor="corMassUnitSel" className="mb-1 block text-[11px] text-slate-400">
                      Ед. масс. расхода
                    </label>
                    <select
                      id="corMassUnitSel"
                      value={currentMassOpt}
                      onChange={(e) => {
                        const opt = MASS_UNIT_OPTIONS.find((o) => o.key === e.target.value);
                        if (opt && corMassCh) handleCoriolisChannelUnit(corMassCh.id, opt.unit, opt.mult);
                      }}
                      className="w-full rounded border border-[#2b3d58] bg-[#070b12] px-2 py-1 font-mono text-xs text-slate-100"
                    >
                      {MASS_UNIT_OPTIONS.map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="corDensUnitSel" className="mb-1 block text-[11px] text-slate-400">
                      Ед. плотности
                    </label>
                    <select
                      id="corDensUnitSel"
                      value={currentDensOpt}
                      onChange={(e) => {
                        const opt = DENSITY_UNIT_OPTIONS.find((o) => o.key === e.target.value);
                        if (opt && corDensCh) handleCoriolisChannelUnit(corDensCh.id, opt.unit, opt.mult);
                      }}
                      className="w-full rounded border border-[#2b3d58] bg-[#070b12] px-2 py-1 font-mono text-xs text-slate-100"
                    >
                      {DENSITY_UNIT_OPTIONS.map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="corVolUnitSel" className="mb-1 block text-[11px] text-slate-400">
                      Ед. объёмн. расхода
                    </label>
                    <select
                      id="corVolUnitSel"
                      value={currentVolOpt}
                      onChange={(e) => {
                        const opt = VOL_UNIT_OPTIONS.find((o) => o.key === e.target.value);
                        if (opt && corVolCh) handleCoriolisChannelUnit(corVolCh.id, opt.unit, opt.mult);
                      }}
                      className="w-full rounded border border-[#2b3d58] bg-[#070b12] px-2 py-1 font-mono text-xs text-slate-100"
                    >
                      {VOL_UNIT_OPTIONS.map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#162235] pt-1.5 text-[11px] text-slate-400">
                  <span>
                    Подсказка: сверьте <span className="font-medium text-amber-300">Температуру (°C)</span> с дисплеем расходомера для проверки порядка байт <span className="font-mono text-slate-200">ABCD / CDAB</span>.
                  </span>
                  <span className="font-mono text-slate-500">
                    FC{activeCoriolisFunc} · Float32 {activeCoriolisByteOrder}
                  </span>
                </div>
              </div>
            )}

            {/* Паспортная памятка LFT2800 */}
            {isLft2800 && (
              <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#182436] pb-2.5 font-mono text-[11px] text-slate-400">
                <span className="text-sky-300">T2800 / LFT2800 V1.3</span>
                <span aria-hidden="true">·</span>
                <span>9600 8-N-1 · FC 03</span>
                <span aria-hidden="true">·</span>
                <span>ID: 0x0005</span>
                <span aria-hidden="true">·</span>
                <span>Скорость: 0x0004</span>
                <span aria-hidden="true">·</span>
                <span>Знаки: 0x0007</span>
                <span aria-hidden="true">·</span>
                <span>Ед.: 0x0009 (3=кПа, 1=Бар)</span>
                <span aria-hidden="true">·</span>
                <span>Float Swap: 0x000E</span>
              </div>
            )}

            <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-[240px_1fr]">
              {isCoriolis ? (
                <LiveCoriolisSensor
                  massFlow={corMassRes?.ok ? corMassRes.value : null}
                  massUnit={corMassCh?.unit ?? 'кг/мин'}
                  density={corDensRes?.ok ? corDensRes.value : null}
                  densityUnit={corDensCh?.unit ?? 'кг/м³'}
                  temperature={corTempRes?.ok ? corTempRes.value : null}
                  maxFlow={sensor.gaugeMax}
                  modelTag={activeCoriolisMeta?.shortTag ?? 'CORIOLIS'}
                  commPulse={commPulse}
                />
              ) : (
                <LivePressureSensor
                  value={primaryRes?.ok ? primaryRes.value : null}
                  maxVal={sensor.gaugeMax}
                  title={primaryCh?.name ?? 'Давление'}
                  unit={primaryCh?.unit ?? ''}
                  commPulse={commPulse}
                />
              )}

              <div className="grid grid-cols-1 content-start gap-2.5 sm:grid-cols-2">
                {enabledChannels.length === 0 ? (
                  <div className="col-span-full rounded border border-[#1d2b40] bg-[#070b12] p-8 text-center text-xs text-slate-400">
                    Включите хотя бы один канал в левой панели.
                  </div>
                ) : (
                  enabledChannels.map((ch, idx) => {
                    const r = results[ch.id];
                    const isErr = r && !r.ok;
                    const valText =
                      r && r.ok
                        ? formatValuePrecision(r.value, ch.unit)
                        : isErr
                        ? 'ERR'
                        : '--.--';
                    const colorCls = isErr
                      ? 'text-red-400'
                      : ch.beacon
                      ? 'text-amber-300'
                      : idx === 0
                      ? 'text-cyan-400'
                      : idx === 1
                      ? 'text-emerald-400'
                      : 'text-sky-300';

                    const mult = ch.multiplier ?? 1;
                    const rawMeta = r
                      ? r.ok
                        ? mult !== 1 && ch.rawUnit
                          ? `HEX: ${r.rawHex} · сырое: ${r.rawDec} ${ch.rawUnit} (×${mult}) · ${r.latencyMs} мс`
                          : `HEX: ${r.rawHex} (raw: ${r.rawDec}) · ${r.latencyMs} мс`
                        : r.error
                      : `${ch.dataType}${mult !== 1 ? ` · ×${mult}` : ''}${ch.scale !== 1 ? ` · ÷${ch.scale}` : ''}`;

                    return (
                      <div
                        key={ch.id}
                        className={`flex min-h-[108px] flex-col justify-between rounded-md border p-3.5 ${
                          isErr
                            ? 'border-red-900 bg-red-950/30'
                            : ch.beacon
                            ? 'border-amber-700/70 bg-[#12161c]'
                            : 'border-[#24364f] bg-[#070b12]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-200">
                            {ch.name}
                            {ch.beacon && (
                              <span className="ml-2 font-mono text-[10px] font-normal text-amber-400">
                                · маячок
                              </span>
                            )}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            FC{ch.funcCode} {ch.addr}
                            {ch.modbusLabel ? ` (${ch.modbusLabel})` : ''}
                          </span>
                        </div>
                        <div className={`my-1 font-mono text-3xl font-bold tabular-nums ${colorCls}`}>
                          {valText}
                          {ch.unit && <span className="ml-1.5 text-sm font-medium text-sky-300/80">{ch.unit}</span>}
                        </div>
                        <div className="break-words font-mono text-[11px] text-slate-500">{rawMeta}</div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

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

          {/* Живой декодер регистров */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <h2 className="mb-3 border-b border-[#1d2a3d] pb-2 text-sm font-semibold text-slate-100">
              Живой декодер регистров датчика (2 регистра во всех форматах)
            </h2>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[165px_135px_1fr_auto] sm:items-end">
              <div>
                <label className="mb-1 block text-xs text-slate-400">Функция</label>
                <select
                  value={decFunc}
                  onChange={(e) => setDecFunc(e.target.value as '03' | '04')}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                >
                  <option value="03">FC 03 — Holding</option>
                  <option value="04">FC 04 — Input</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Адрес (HEX/DEC)</label>
                <input
                  value={decAddr}
                  onChange={(e) => setDecAddr(e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
              <div className="pb-1.5 text-xs text-slate-400">
                Мгновенно показывает UINT16, INT16, INT32 и FLOAT32 (ABCD / CDAB) для подбора формата без даташита.
              </div>
              <button
                type="button"
                onClick={handleDecodeNow}
                className="whitespace-nowrap rounded-md border border-cyan-500/80 bg-cyan-600 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-500"
              >
                Декодировать
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="rounded border border-[#1d2b40] bg-[#070b12] px-2.5 py-2">
                <div className="text-[10px] text-slate-400">RAW HEX (Reg0 Reg1)</div>
                <div className="font-mono text-xs font-bold text-sky-300">{decoded ? decoded.rawHex : '—'}</div>
              </div>
              <div className="rounded border border-[#1d2b40] bg-[#070b12] px-2.5 py-2">
                <div className="text-[10px] text-slate-400">UINT16 / INT16 (Reg0)</div>
                <div className="font-mono text-xs font-bold text-slate-100">
                  {decoded ? `${decoded.uint16_0} / ${decoded.int16_0}` : '—'}
                </div>
              </div>
              <div className="rounded border border-[#1d2b40] bg-[#070b12] px-2.5 py-2">
                <div className="text-[10px] text-slate-400">UINT32 (ABCD / CDAB)</div>
                <div className="font-mono text-xs font-bold text-slate-100">
                  {decoded ? `${decoded.uint32_abcd} / ${decoded.uint32_cdab}` : '—'}
                </div>
              </div>
              <div className="rounded border border-[#1d2b40] bg-[#070b12] px-2.5 py-2">
                <div className="text-[10px] text-slate-400">INT32 (ABCD / CDAB)</div>
                <div className="font-mono text-xs font-bold text-slate-100">
                  {decoded ? `${decoded.int32_abcd} / ${decoded.int32_cdab}` : '—'}
                </div>
              </div>
              <div className="rounded border border-[#1d2b40] bg-[#070b12] px-2.5 py-2">
                <div className="text-[10px] text-slate-400">FLOAT32 (ABCD Big-End.)</div>
                <div className="font-mono text-xs font-bold text-emerald-400">{decoded ? decoded.float_abcd : '—'}</div>
              </div>
              <div className="rounded border border-[#1d2b40] bg-[#070b12] px-2.5 py-2">
                <div className="text-[10px] text-slate-400">FLOAT32 (CDAB Word-Swap)</div>
                <div className="font-mono text-xs font-bold text-amber-400">{decoded ? decoded.float_cdab : '—'}</div>
              </div>
            </div>
          </section>

          {/* Живой график датчика + CSV */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-4 font-mono">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-cyan-400" />
                  <span className="text-slate-300">{primaryCh?.name ?? 'Канал 1'}:</span>
                  <strong className="text-cyan-400">
                    {primaryRes?.ok ? `${formatValuePrecision(primaryRes.value, primaryCh?.unit)} ${primaryCh?.unit ?? ''}` : '—'}
                  </strong>
                </span>
                {secondaryCh && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400" />
                    <span className="text-slate-300">{secondaryCh.name}:</span>
                    <strong className="text-emerald-400">
                      {secondaryRes?.ok ? `${formatValuePrecision(secondaryRes.value, secondaryCh.unit)} ${secondaryCh.unit}` : '—'}
                    </strong>
                  </span>
                )}
                <span className="text-slate-500">Точек: {trend.length}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1 rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-[#1f2e45]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Экспорт CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTrend([]);
                    setErrCount(0);
                  }}
                  className="rounded border border-[#2a3c57] bg-[#172233] px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-[#1f2e45]"
                >
                  Очистить
                </button>
              </div>
            </div>
            <canvas ref={trendCanvasRef} width={900} height={116} className="block h-[116px] w-full rounded" />
          </section>

          {/* Общий HEX Sniffer */}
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
              className="h-44 overflow-y-auto rounded border border-[#1d2b40] bg-[#06090f] p-3 font-mono text-xs leading-relaxed"
            >
              {logs.length === 0 ? (
                <div className="text-slate-500">Лог пуст. Нажмите «ОПРОСИТЬ ДАТЧИК».</div>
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

      <SensorConstructorModal
        open={sensorModalOpen}
        editItem={sensorModalEdit}
        initialChannels={sensor.channels}
        initialSlaveId={sensor.slaveId}
        initialGaugeMax={sensor.gaugeMax}
        initialIdRegAddr={sensor.idRegAddr}
        initialBaud={cfg.baudRate}
        initialParity={cfg.parity}
        allowDraftBtn={sensorModalAllowDraft}
        connected={connected}
        db={deviceDb}
        onClose={() => {
          setSensorModalOpen(false);
          setSensorModalEdit(null);
        }}
        onKeepDraft={() => {
          setSensorModalOpen(false);
          setSensorModalEdit(null);
          updateSensor((s) => ({ ...s, preset: 'custom' }));
          setDiag({ text: 'Включён пользовательский режим (черновик). Каналы можно сохранить в базу позже.', tone: 'idle' });
        }}
        onSave={handleSaveSensorToDb}
        onImportDb={handleImportDbJson}
      />

      <ScanSummaryModal
        open={scanSummaryOpen}
        hits={busScanHits}
        onClose={() => setScanSummaryOpen(false)}
        onSelectHit={(h) => handleApplyScannedSensor(h, true)}
        onAddToDb={(h) => {
          if (h.recognizedKind === 'vfd') {
            handleApplyScannedSensor(h, true);
            return;
          }
          updateSensor((s) => ({ ...s, slaveId: h.slaveId }));
          setSensorModalEdit(null);
          setSensorModalAllowDraft(false);
          setSensorModalOpen(true);
        }}
      />
    </div>
  );
}
