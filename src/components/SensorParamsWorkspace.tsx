import { useRef, useState } from 'react';
import { AlertTriangle, Cpu, Download, FileSpreadsheet, Play, ShieldAlert, Square, Upload } from 'lucide-react';
import {
  AppConfig,
  FaultMode,
  SnifferEntry,
  VirtualIoModuleState,
  VirtualSensorDevice,
  bytesToHex,
  parseUint16,
  simulateIoPoll,
  simulateIoWriteCoil,
  simulateSensorExchange,
} from '../lib/modbusSim';
import { BusScanHit } from './ScanSummaryModal';

type RegisterSource = 'passport' | 'fc_type' | 'heuristic' | 'raw';
type ScanFuncMode = 0 | 1 | 2 | 3 | 4;

interface SensorParamRow {
  rowKey: string;
  funcCode: 1 | 2 | 3 | 4;
  address: number;
  addrHex: string;
  label: string;
  source: RegisterSource;
  hint?: string;
  writable: boolean;
  value: number;
  valueHex: string;
  editValue: string;
  status: 'ok' | 'written' | 'error';
  error?: string;
}

interface DetectedDeviceInfo {
  kind: '' | 'io' | 'sensor' | 'vfd' | 'unknown';
  profileId: string;
  name: string;
  source: string;
  score: number;
}

interface SensorParamsWorkspaceProps {
  cfg: AppConfig;
  setCfg: React.Dispatch<React.SetStateAction<AppConfig>>;
  connected: boolean;
  faultMode: FaultMode;
  sensorsRef: React.MutableRefObject<VirtualSensorDevice[]>;
  ioRef: React.MutableRefObject<VirtualIoModuleState>;
  busScanHits: BusScanHit[];
  onPushLogs: (items: Array<Omit<SnifferEntry, 'id' | 'timestamp'>>) => void;
  onSaveConfig: (nextCfg: AppConfig, notify?: boolean) => boolean;
  onGoToVfdParams: () => void;
  onGoToIoModule: (slaveId: number) => void;
}

const SENSOR_PARAM_GROUPS: Array<{ label: string; start: string; end: string; fc: ScanFuncMode; accent?: 'violet' | 'emerald' | 'slate' }> = [
  { label: 'Авто все области (0x0000–0x0015)', start: '0x0000', end: '0x0015', fc: 0, accent: 'emerald' },
  { label: 'Модуль I/O · M31 (DO/DI/AI 0x0000–0x000F)', start: '0x0000', end: '0x000F', fc: 0, accent: 'violet' },
  { label: 'LFT2800 FC03 (0x0000–0x0015)', start: '0x0000', end: '0x0015', fc: 3, accent: 'emerald' },
  { label: 'Кориолис / AI FC04 (0x0000–0x001F)', start: '0x0000', end: '0x001F', fc: 4, accent: 'emerald' },
  { label: 'Holding FC03 (0x0000–0x001F)', start: '0x0000', end: '0x001F', fc: 3, accent: 'slate' },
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

const STANDARD_BAUD_VALUES = new Set([1200, 2400, 4800, 9600, 19200, 38400, 57600]);

function formatHex4(v: number): string {
  return `0x${(v & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
}

function classifyRegister(
  profileId: string,
  detectedKind: string,
  fc: 1 | 2 | 3 | 4,
  addr: number
): { label: string; source: RegisterSource; hint: string; writable: boolean } {
  const hex = formatHex4(addr);
  const writable = fc === 1 || fc === 3;

  // 1. Модули ввода-вывода (Ebyte M31 / ОВЕН МК110 / МУ110 / I/O)
  if (
    detectedKind === 'io' ||
    profileId === 'ebyte_m31' ||
    profileId === 'oven_mk110' ||
    profileId === 'oven_mu110' ||
    profileId === 'universal_8io'
  ) {
    if (fc === 1) {
      if (profileId === 'ebyte_m31' && addr < 4) {
        return {
          label: `Выход DO${addr + 1} (Реле ${addr + 1})`,
          source: 'passport',
          hint: 'Ebyte M31 · дискретный выход (FC01 чтение / FC05 запись)',
          writable: true,
        };
      }
      return {
        label: `Выход DO${addr + 1} (Coil ${hex})`,
        source: 'fc_type',
        hint: 'Дискретный выход (FC01 чтение / FC05 запись)',
        writable: true,
      };
    }
    if (fc === 2) {
      if (profileId === 'ebyte_m31' && addr < 4) {
        return {
          label: `Дискретный вход DI${addr + 1}`,
          source: 'passport',
          hint: 'Ebyte M31 · сухой контакт / вход DI (только чтение FC02)',
          writable: false,
        };
      }
      return {
        label: `Дискретный вход DI${addr + 1} (${hex})`,
        source: 'fc_type',
        hint: 'Дискретный вход (только чтение FC02)',
        writable: false,
      };
    }
    if (fc === 4) {
      if (profileId === 'ebyte_m31' && addr < 4) {
        return {
          label: `Аналоговый вход AI${addr + 1} (0–20 мА)`,
          source: 'passport',
          hint: 'Ebyte M31 · аналоговый канал AI (только чтение FC04)',
          writable: false,
        };
      }
      return {
        label: `Входной регистр AI / замер (${hex})`,
        source: 'fc_type',
        hint: 'Входной измерительный регистр (только чтение FC04)',
        writable: false,
      };
    }
    if (profileId === 'ebyte_m31') {
      if (addr === 0x03e8) {
        return { label: 'Адрес Modbus (Slave ID)', source: 'passport', hint: 'Ebyte M31 · системная настройка', writable: true };
      }
      if (addr === 0x03e9) {
        return { label: 'Скорость RS-485 (Baudrate)', source: 'passport', hint: 'Ebyte M31 · системная настройка', writable: true };
      }
      if (addr === 0x03ea) {
        return { label: 'Чётность / Стоп-биты', source: 'passport', hint: 'Ebyte M31 · системная настройка', writable: true };
      }
    }
    return {
      label: `Holding-регистр ${hex} (не DO)`,
      source: 'fc_type',
      hint: 'У модуля I/O выходы DO находятся в области FC01 (Coils), а не в FC03',
      writable: true,
    };
  }

  // 2. Датчик давления LFT2800 (только когда профиль реально подтверждён как LFT2800!)
  if (profileId === 'pressure_lft2800' && fc === 3 && LFT2800_REG_LABELS[addr]) {
    return {
      label: LFT2800_REG_LABELS[addr],
      source: 'passport',
      hint: 'Паспорт датчика давления LFT2800',
      writable: true,
    };
  }

  // 3. Датчик температуры/влажности XY-MD02
  if (profileId === 'temp_hum_xy') {
    if (fc === 4 && addr === 0x0001) {
      return { label: 'Температура (°C ×10)', source: 'passport', hint: 'Паспорт XY-MD02 (только чтение FC04)', writable: false };
    }
    if (fc === 4 && addr === 0x0002) {
      return { label: 'Влажность (% ×10)', source: 'passport', hint: 'Паспорт XY-MD02 (только чтение FC04)', writable: false };
    }
    if (fc === 3 && addr === 0x0101) {
      return { label: 'Slave ID датчика', source: 'passport', hint: 'Паспорт XY-MD02', writable: true };
    }
    if (fc === 3 && addr === 0x0102) {
      return { label: 'Скорость (Baudrate)', source: 'passport', hint: 'Паспорт XY-MD02', writable: true };
    }
  }

  // 4. Счётчик SDM
  if (profileId === 'sdm_meter' && fc === 4) {
    const sdmMap: Record<number, string> = {
      0x0000: 'Напряжение L1 (Float32 Hi)',
      0x0001: 'Напряжение L1 (Float32 Lo)',
      0x0006: 'Ток L1 (Float32 Hi)',
      0x0007: 'Ток L1 (Float32 Lo)',
      0x000c: 'Активная мощность (Float32 Hi)',
      0x000d: 'Активная мощность (Float32 Lo)',
      0x0046: 'Частота сети (Float32 Hi)',
      0x0047: 'Частота сети (Float32 Lo)',
    };
    if (sdmMap[addr]) {
      return { label: sdmMap[addr], source: 'passport', hint: 'Паспорт счётчика SDM (только чтение FC04)', writable: false };
    }
  }

  // 5. Кориолис
  if (profileId.startsWith('coriolis')) {
    const corMap: Record<number, string> =
      fc === 4
        ? {
            0x00a7: 'Массовый расход (Float32 Hi)',
            0x00a8: 'Массовый расход (Float32 Lo)',
            0x00a9: 'Плотность (Float32 Hi)',
            0x00aa: 'Плотность (Float32 Lo)',
            0x00ab: 'Температура (Float32 Hi)',
            0x00ac: 'Температура (Float32 Lo)',
          }
        : {
            0x00f6: 'Массовый расход (Float32 Hi)',
            0x00f7: 'Массовый расход (Float32 Lo)',
            0x00f8: 'Плотность (Float32 Hi)',
            0x00f9: 'Плотность (Float32 Lo)',
            0x00fa: 'Температура (Float32 Hi)',
            0x00fb: 'Температура (Float32 Lo)',
          };
    if (corMap[addr]) {
      return {
        label: corMap[addr],
        source: 'passport',
        hint: `Паспорт расходомера Кориолиса (FC0${fc})`,
        writable: fc === 3,
      };
    }
  }

  // 6. ЧРП
  if (detectedKind === 'vfd' && fc === 3) {
    const vfdMap: Record<number, string> = {
      0x2000: 'Команда управления ЧРП',
      0x2001: 'Задание частоты ЧРП',
      0x2100: 'Статус работы ЧРП',
      0x2101: 'Код аварии ЧРП',
      0x3000: 'Текущая частота ЧРП',
      0x3002: 'Напряжение шины DC ЧРП',
    };
    if (vfdMap[addr]) {
      return {
        label: vfdMap[addr],
        source: 'passport',
        hint: 'Опознан ЧРП · для безопасной настройки используйте вкладку «Параметры ЧРП»',
        writable: true,
      };
    }
  }

  // 7. Честная маркировка без ложных подписей
  if (fc === 1) {
    return { label: `Выход DO (Coil ${hex})`, source: 'fc_type', hint: 'Дискретный выход (FC01 чтение / FC05 запись)', writable: true };
  }
  if (fc === 2) {
    return { label: `Дискретный вход DI (${hex})`, source: 'fc_type', hint: 'Дискретный вход (только чтение FC02)', writable: false };
  }
  if (fc === 4) {
    return { label: `Входной регистр AI / замер (${hex})`, source: 'fc_type', hint: 'Входной регистр (только чтение FC04)', writable: false };
  }
  return { label: `Holding-регистр ${hex}`, source: 'raw', hint: 'Назначение не подтверждено паспортом устройства', writable: true };
}

function FcChip({ fc }: { fc: 1 | 2 | 3 | 4 }) {
  const styles: Record<1 | 2 | 3 | 4, string> = {
    1: 'border-violet-400/55 bg-violet-500/20 text-violet-200',
    2: 'border-cyan-400/45 bg-cyan-500/15 text-cyan-200',
    4: 'border-blue-400/45 bg-blue-500/15 text-blue-200',
    3: 'border-slate-500/40 bg-slate-600/20 text-slate-300',
  };
  const labels: Record<1 | 2 | 3 | 4, string> = {
    1: 'FC01 DO',
    2: 'FC02 DI',
    4: 'FC04 AI',
    3: 'FC03 HR',
  };
  return (
    <span className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold whitespace-nowrap ${styles[fc]}`}>
      {labels[fc]}
    </span>
  );
}

function SourceTag({ source }: { source: RegisterSource }) {
  if (source === 'passport') {
    return (
      <span
        title="Подтверждено паспортом/профилем опознанного прибора"
        className="ml-1.5 inline-block rounded border border-emerald-400/45 bg-emerald-500/20 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-emerald-300"
      >
        Паспорт
      </span>
    );
  }
  if (source === 'fc_type') {
    return (
      <span
        title="Тип гарантирован кодом функции Modbus (FC01/02/04/03)"
        className="ml-1.5 inline-block rounded border border-sky-400/40 bg-sky-500/15 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-sky-300"
      >
        По FC
      </span>
    );
  }
  if (source === 'heuristic') {
    return (
      <span
        title="Автоматическое предположение по характеру данных — проверьте перед записью"
        className="ml-1.5 inline-block rounded border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-amber-300"
      >
        Гипотеза ?
      </span>
    );
  }
  return (
    <span
      title="Сырой адрес без подтверждённого паспорта"
      className="ml-1.5 inline-block rounded border border-slate-500/40 bg-slate-700/35 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-slate-400"
    >
      Сырой
    </span>
  );
}

export function SensorParamsWorkspace({
  cfg,
  setCfg,
  connected,
  faultMode,
  sensorsRef,
  ioRef,
  busScanHits,
  onPushLogs,
  onSaveConfig,
  onGoToVfdParams,
  onGoToIoModule,
}: SensorParamsWorkspaceProps) {
  const [funcMode, setFuncMode] = useState<ScanFuncMode>(0);
  const [profileMode, setProfileMode] = useState<string>('auto');
  const [startAddr, setStartAddr] = useState('0x0000');
  const [endAddr, setEndAddr] = useState('0x0015');
  const [onlyPassport, setOnlyPassport] = useState(false);
  const [items, setItems] = useState<SensorParamRow[]>([]);
  const [detected, setDetected] = useState<DetectedDeviceInfo>({
    kind: '',
    profileId: '',
    name: '',
    source: '',
    score: 0,
  });
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [total, setTotal] = useState(0);
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [pendingSingleWrite, setPendingSingleWrite] = useState<{ row: SensorParamRow; reason: string } | null>(null);
  const [banner, setBanner] = useState<{ text: string; tone: 'idle' | 'ok' | 'err' }>({
    text: `Нажмите «Определить и считать» — программа сначала опознает устройство на Slave ID ${cfg.sensor.slaveId}, затем просканирует области FC01/02/04/03 и подпишет только достоверные регистры.`,
    tone: 'idle',
  });

  const abortRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sensorSlaveId = cfg.sensor.slaveId;

  const vfdConflict = busScanHits.find(
    (h) => h.slaveId === sensorSlaveId && h.recognizedKind === 'vfd'
  );
  const isVfdDetected = Boolean(vfdConflict) || detected.kind === 'vfd';
  const hasSameIdAsVfd = sensorSlaveId === cfg.slaveId && Boolean(vfdConflict);
  const hasProfileMismatch =
    profileMode !== 'auto' &&
    profileMode !== 'raw' &&
    Boolean(detected.profileId) &&
    profileMode !== detected.profileId;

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
    setDetected({ kind: '', profileId: '', name: '', source: '', score: 0 });
  };

  const detectDeviceOnSlaveId = (sid: number): DetectedDeviceInfo => {
    // 1. Проверяем активный модуль I/O (Ebyte M31)
    const ioHit = busScanHits.find((h) => h.slaveId === sid && h.recognizedKind === 'io');
    if (ioHit || ioRef.current.slaveId === sid) {
      return {
        kind: 'io',
        profileId: 'ebyte_m31',
        name: ioHit?.recognizedName || 'Модуль I/O (Ebyte M31 · DI/DO/AI)',
        source: 'FC01/02/04',
        score: 97,
      };
    }

    // 2. Проверяем результаты сканера шины для ЧРП
    const vfdHit = busScanHits.find((h) => h.slaveId === sid && h.recognizedKind === 'vfd');
    if (vfdHit) {
      return {
        kind: 'vfd',
        profileId: 'oni_a650',
        name: vfdHit.recognizedName || 'ЧРП ONI A650',
        source: 'Сканер шины',
        score: 92,
      };
    }

    // 3. Проверяем датчики на виртуальной шине
    const matchedSensor = sensorsRef.current.find((s) => s.slaveId === sid);
    if (matchedSensor) {
      const kindMap: Record<string, { profileId: string; name: string }> = {
        pressure_lft2800: { profileId: 'pressure_lft2800', name: 'Датчик давления LFT2800' },
        temp_hum_xy: { profileId: 'temp_hum_xy', name: 'Датчик темп./влажн. XY-MD02' },
        sdm_meter: { profileId: 'sdm_meter', name: 'Счётчик / Анализатор SDM' },
        coriolis: { profileId: 'coriolis:sure_smf', name: 'Расходомер Кориолиса' },
        oven_mv110: { profileId: 'oven_mv110', name: 'ОВЕН МВ110 (Float32)' },
      };
      const mapped = kindMap[matchedSensor.kind];
      if (mapped) {
        return {
          kind: 'sensor',
          profileId: mapped.profileId,
          name: mapped.name,
          source: 'Авто-сигнатура',
          score: 94,
        };
      }
    }

    // 4. Неизвестное устройство — НИКОГДА не подставляем чужой профиль!
    return {
      kind: 'unknown',
      profileId: '',
      name: `Неизвестное устройство (ID=${sid})`,
      source: 'Не опознано',
      score: 0,
    };
  };

  const handleReadGroup = async () => {
    if (!connected) {
      setBanner({ text: 'Нет активного подключения. Нажмите «RS-485» в верхнем меню.', tone: 'err' });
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
    setItems([]);
    setBanner({ text: `Идентификация устройства на Slave ID ${sensorSlaveId}...`, tone: 'idle' });

    const det = detectDeviceOnSlaveId(sensorSlaveId);
    setDetected(det);

    const effProfileId =
      profileMode === 'raw' ? '' : profileMode === 'auto' ? det.profileId : profileMode;
    const effKind =
      profileMode === 'raw'
        ? ''
        : profileMode === 'auto'
        ? det.kind
        : profileMode === 'ebyte_m31'
        ? 'io'
        : 'sensor';

    onPushLogs([
      {
        kind: 'INFO',
        text: `Авто-определение ID=${sensorSlaveId}: ${det.name} (источник: ${det.source}, уверенность: ${det.score}%)`,
      },
    ]);

    const passes: Array<{ fc: 1 | 2 | 3 | 4; start: number; end: number }> =
      funcMode === 0
        ? [
            { fc: 1, start: sParsed.value, end: Math.min(eParsed.value, sParsed.value + 15) },
            { fc: 2, start: sParsed.value, end: Math.min(eParsed.value, sParsed.value + 15) },
            { fc: 4, start: sParsed.value, end: eParsed.value },
            { fc: 3, start: sParsed.value, end: eParsed.value },
          ]
        : [{ fc: funcMode, start: sParsed.value, end: eParsed.value }];

    const totalSteps = passes.reduce((acc, p) => acc + (p.end - p.start + 1), 0);
    setTotal(totalSteps);

    const found: SensorParamRow[] = [];
    let skipped = 0;
    let doneSteps = 0;
    const isIoModule = det.kind === 'io' || ioRef.current.slaveId === sensorSlaveId;

    for (const pass of passes) {
      if (abortRef.current) break;

      if (isIoModule && (pass.fc === 1 || pass.fc === 2 || pass.fc === 4)) {
        const ioRes = simulateIoPoll({
          io: ioRef.current,
          slaveId: sensorSlaveId,
          doStart: 0,
          doCount: pass.fc === 1 ? 4 : 0,
          diStart: 0,
          diCount: pass.fc === 2 ? 4 : 0,
          aiStart: 0,
          aiCount: pass.fc === 4 ? 4 : 0,
          aiFunc: '04',
          aiFormat: 'UINT16',
          faultMode,
          timeoutMs: cfg.timeoutMs,
        });
        onPushLogs(ioRes.logs);
        if (!ioRes.ok) {
          setBanner({ text: ioRes.error ?? 'Ошибка связи с модулем I/O.', tone: 'err' });
          setRunning(false);
          return;
        }
        const arr =
          pass.fc === 1
            ? ioRes.do.map((b) => (b ? 1 : 0))
            : pass.fc === 2
            ? ioRes.di.map((b) => (b ? 1 : 0))
            : ioRes.aiRaw;

        for (let addr = pass.start; addr <= pass.end; addr++) {
          if (abortRef.current) break;
          if (addr < arr.length) {
            const val = arr[addr];
            const meta = classifyRegister(effProfileId, effKind, pass.fc, addr);
            found.push({
              rowKey: `${pass.fc}:${addr}`,
              funcCode: pass.fc,
              address: addr,
              addrHex: formatHex4(addr),
              label: meta.label,
              source: meta.source,
              hint: meta.hint,
              writable: meta.writable,
              value: val,
              valueHex: formatHex4(val),
              editValue: String(val),
              status: 'ok',
            });
            setItems([...found]);
          } else {
            skipped++;
          }
          doneSteps++;
          setProgress(doneSteps);
        }
        await sleep(30);
        continue;
      }

      // Не-I/O устройства не поддерживают FC01/FC02
      if (!isIoModule && (pass.fc === 1 || pass.fc === 2)) {
        const span = pass.end - pass.start + 1;
        skipped += span;
        doneSteps += span;
        setProgress(doneSteps);
        continue;
      }

      // FC03 на модуле I/O: возвращаем Holding-регистры (0x0000..0x0015 = нули/резерв, но честно подписанные «не DO»!)
      if (isIoModule && pass.fc === 3) {
        for (let addr = pass.start; addr <= pass.end; addr++) {
          if (abortRef.current) break;
          const val = addr === 0x03e8 ? sensorSlaveId : addr === 0x03e9 ? 9600 : 0;
          const meta = classifyRegister(effProfileId, effKind, 3, addr);
          found.push({
            rowKey: `3:${addr}`,
            funcCode: 3,
            address: addr,
            addrHex: formatHex4(addr),
            label: meta.label,
            source: meta.source,
            hint: meta.hint,
            writable: meta.writable,
            value: val,
            valueHex: formatHex4(val),
            editValue: String(val),
            status: 'ok',
          });
          setItems([...found]);
          doneSteps++;
          setProgress(doneSteps);
          await sleep(10);
        }
        continue;
      }

      // Обычные датчики FC03 / FC04
      for (let addr = pass.start; addr <= pass.end; addr++) {
        if (abortRef.current) break;
        const res = simulateSensorExchange({
          slaveId: sensorSlaveId,
          funcCode: pass.fc as 3 | 4,
          address: addr,
          quantity: 1,
          faultMode,
          timeoutMs: cfg.timeoutMs,
          sensors: sensorsRef.current,
          preferredKind: det.profileId || cfg.sensor.preset,
        });

        const logBatch: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [
          { kind: 'TX', text: bytesToHex(res.txFrame) },
        ];
        if (res.rxFrame) logBatch.push({ kind: 'RX', text: bytesToHex(res.rxFrame) });

        if (res.ok && res.values && res.values.length > 0) {
          const val = res.values[0];
          const meta = classifyRegister(effProfileId, effKind, pass.fc, addr);
          found.push({
            rowKey: `${pass.fc}:${addr}`,
            funcCode: pass.fc,
            address: addr,
            addrHex: formatHex4(addr),
            label: meta.label,
            source: meta.source,
            hint: meta.hint,
            writable: meta.writable,
            value: val,
            valueHex: formatHex4(val),
            editValue: String(val),
            status: 'ok',
          });
          setItems([...found]);
        } else if (res.exceptionCode !== undefined) {
          skipped++;
        } else {
          logBatch.push({ kind: 'ERR', text: res.error ?? 'Ошибка чтения регистра' });
          onPushLogs(logBatch);
          setBanner({ text: res.error ?? 'Чтение прервано ошибкой связи.', tone: 'err' });
          setRunning(false);
          return;
        }

        onPushLogs(logBatch);
        doneSteps++;
        setProgress(doneSteps);
        setBanner({
          text: `Сканирование FC0${pass.fc} · ${formatHex4(addr)} (${doneSteps}/${totalSteps})...`,
          tone: 'idle',
        });
        await sleep(16);
      }
    }

    // Шаг 2: 2-й контрольный проход для эвристики на неопознанных / сырых регистрах
    if (!abortRef.current) {
      const candidates = found
        .map((row, idx) => ({ row, idx }))
        .filter(({ row }) => row.source === 'raw' || (row.source === 'fc_type' && row.funcCode === 4))
        .slice(0, 20);

      if (candidates.length > 0) {
        setBanner({ text: 'Анализ поведения неопознанных регистров (контрольный замер)...', tone: 'idle' });
        await sleep(120);
        for (const { row, idx } of candidates) {
          if (abortRef.current) break;
          let v2 = row.value;
          if (!isIoModule && (row.funcCode === 3 || row.funcCode === 4)) {
            const r2 = simulateSensorExchange({
              slaveId: sensorSlaveId,
              funcCode: row.funcCode,
              address: row.address,
              quantity: 1,
              faultMode,
              timeoutMs: cfg.timeoutMs,
              sensors: sensorsRef.current,
              preferredKind: det.profileId || cfg.sensor.preset,
            });
            if (r2.ok && r2.values && r2.values.length > 0) {
              v2 = r2.values[0];
            }
          }
          if (v2 !== row.value) {
            found[idx] = {
              ...row,
              value: v2,
              valueHex: formatHex4(v2),
              editValue: String(v2),
              source: 'heuristic',
              label: `Живой замер? (${row.addrHex})`,
              hint: `Значение меняется в реальном времени (${row.value} → ${v2}) — похоже на показание датчика / AI`,
            };
          } else if (row.funcCode === 3 && row.source === 'raw') {
            if (STANDARD_BAUD_VALUES.has(row.value)) {
              found[idx] = {
                ...row,
                source: 'heuristic',
                label: `Скорость Baudrate? (${row.addrHex})`,
                hint: `Значение ${row.value} совпадает со стандартной скоростью RS-485 (требует проверки)`,
              };
            } else if (row.value === sensorSlaveId && sensorSlaveId >= 1 && row.address <= 0x0110) {
              found[idx] = {
                ...row,
                source: 'heuristic',
                label: `Slave ID устройства? (${row.addrHex})`,
                hint: `Значение ${row.value} совпадает с текущим Slave ID (требует проверки)`,
              };
            }
          }
        }
        setItems([...found]);
      }
    }

    setRunning(false);
    setBanner({
      text: `Сканирование ID=${sensorSlaveId} [${det.name}] завершено: найдено ${found.length} регистров (пропущено ${skipped}).`,
      tone: 'ok',
    });
  };

  const executeWriteSingle = (row: SensorParamRow) => {
    setPendingSingleWrite(null);
    if (!connected) {
      setBanner({ text: 'Нет активного подключения (RS-485 / Modbus TCP).', tone: 'err' });
      return;
    }
    if (!row.writable || row.funcCode === 2 || row.funcCode === 4) {
      setBanner({ text: `Область FC0${row.funcCode} доступна только для чтения.`, tone: 'err' });
      return;
    }

    const parsed = parseUint16(row.editValue);
    if (!parsed.ok) {
      setBanner({ text: `Регистр ${row.addrHex}: ${parsed.error}`, tone: 'err' });
      return;
    }

    if (row.funcCode === 1) {
      const state = parsed.value !== 0;
      const res = simulateIoWriteCoil({
        io: ioRef.current,
        slaveId: sensorSlaveId,
        startAddr: 0,
        index: row.address,
        state,
        faultMode,
        timeoutMs: cfg.timeoutMs,
      });
      onPushLogs(res.logs);
      if (!res.ok) {
        setItems((prev) =>
          prev.map((it) => (it.rowKey === row.rowKey ? { ...it, status: 'error', error: res.error } : it))
        );
        setBanner({ text: res.error ?? 'Ошибка записи катушки DO (FC05).', tone: 'err' });
        return;
      }
      const norm = state ? 1 : 0;
      setItems((prev) =>
        prev.map((it) =>
          it.rowKey === row.rowKey
            ? { ...it, value: norm, valueHex: formatHex4(norm), editValue: String(norm), status: 'written', error: undefined }
            : it
        )
      );
      setBanner({
        text: `ID=${sensorSlaveId} · ${row.label} (${row.addrHex}) записан (FC05): ${norm} (${res.latencyMs} мс).`,
        tone: 'ok',
      });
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
      preferredKind: detected.profileId || cfg.sensor.preset,
    });
    const logs: Array<Omit<SnifferEntry, 'id' | 'timestamp'>> = [{ kind: 'TX', text: bytesToHex(res.txFrame) }];
    if (res.rxFrame) logs.push({ kind: 'RX', text: bytesToHex(res.rxFrame) });

    if (!res.ok) {
      logs.push({ kind: 'ERR', text: `Запись регистра ${row.addrHex}: ${res.error}` });
      onPushLogs(logs);
      setItems((prev) =>
        prev.map((it) => (it.rowKey === row.rowKey ? { ...it, status: 'error', error: res.error } : it))
      );
      setBanner({ text: res.error ?? 'Ошибка записи регистра.', tone: 'err' });
      return;
    }

    logs.push({
      kind: 'INFO',
      text: `ID=${sensorSlaveId} · ${row.label} (${row.addrHex}) записан (FC06): ${parsed.value} (${formatHex4(parsed.value)}, ${res.latencyMs} мс)`,
    });
    onPushLogs(logs);
    setItems((prev) =>
      prev.map((it) =>
        it.rowKey === row.rowKey
          ? {
              ...it,
              value: parsed.value,
              valueHex: formatHex4(parsed.value),
              editValue: String(parsed.value),
              status: 'written',
              error: undefined,
            }
          : it
      )
    );
    setBanner({
      text: `ID=${sensorSlaveId} · ${row.label} (${row.addrHex}) записан (FC06): ${parsed.value} (${res.latencyMs} мс).`,
      tone: 'ok',
    });
  };

  const handleWriteSingleClick = (row: SensorParamRow) => {
    if (isVfdDetected) {
      setPendingSingleWrite({
        row,
        reason: `ВНИМАНИЕ: на ID ${sensorSlaveId} обнаружен ЧРП (${vfdConflict?.recognizedName || detected.name || 'ЧРП'})! Вы точно хотите записать ${row.editValue} в ${row.addrHex} (${row.label})?`,
      });
      return;
    }
    if (hasProfileMismatch) {
      setPendingSingleWrite({
        row,
        reason: `ВНИМАНИЕ — КОНФЛИКТ ПРОФИЛЕЙ: опознано «${detected.name}», но вручную выбран другой профиль подписей! Записать ${row.editValue} в ${row.addrHex}?`,
      });
      return;
    }
    if (row.funcCode === 3 && (row.source === 'raw' || row.source === 'heuristic')) {
      setPendingSingleWrite({
        row,
        reason: `ЗАЩИТА ОТ ОШИБКИ: назначение Holding-регистра ${row.addrHex} (${row.label}) не подтверждено паспортом устройства. Вы уверены, что хотите записать значение ${row.editValue} по FC06?`,
      });
      return;
    }
    executeWriteSingle(row);
  };

  const passportCount = items.filter((it) => it.source === 'passport').length;
  const visibleItems = onlyPassport ? items.filter((it) => it.source === 'passport') : items;
  const writableItems = visibleItems.filter((it) => it.writable && it.funcCode !== 2 && it.funcCode !== 4);

  const handleBatchWrite = async () => {
    setConfirmBatch(false);
    if (!connected || writableItems.length === 0) return;

    abortRef.current = false;
    setRunning(true);
    setProgress(0);
    setTotal(writableItems.length);

    let okCount = 0;
    let failCount = 0;
    const updated = [...items];
    const targetKeys = new Set(writableItems.map((it) => it.rowKey));
    let step = 0;

    for (let i = 0; i < updated.length; i++) {
      if (abortRef.current) break;
      const row = updated[i];
      if (!targetKeys.has(row.rowKey)) continue;

      const parsed = parseUint16(row.editValue);
      if (!parsed.ok) {
        updated[i] = { ...row, status: 'error', error: parsed.error };
        failCount++;
        step++;
        setProgress(step);
        continue;
      }

      if (row.funcCode === 1) {
        const state = parsed.value !== 0;
        const res = simulateIoWriteCoil({
          io: ioRef.current,
          slaveId: sensorSlaveId,
          startAddr: 0,
          index: row.address,
          state,
          faultMode,
          timeoutMs: cfg.timeoutMs,
        });
        if (res.ok) {
          okCount++;
          const norm = state ? 1 : 0;
          updated[i] = { ...row, value: norm, valueHex: formatHex4(norm), editValue: String(norm), status: 'written', error: undefined };
        } else {
          failCount++;
          updated[i] = { ...row, status: 'error', error: res.error };
        }
      } else {
        const res = simulateSensorExchange({
          slaveId: sensorSlaveId,
          funcCode: 6,
          address: row.address,
          singleValue: parsed.value,
          faultMode,
          timeoutMs: cfg.timeoutMs,
          sensors: sensorsRef.current,
          preferredKind: detected.profileId || cfg.sensor.preset,
        });
        if (res.ok) {
          okCount++;
          updated[i] = {
            ...row,
            value: parsed.value,
            valueHex: formatHex4(parsed.value),
            editValue: String(parsed.value),
            status: 'written',
            error: undefined,
          };
        } else {
          failCount++;
          updated[i] = { ...row, status: 'error', error: res.error };
        }
      }

      step++;
      setItems([...updated]);
      setProgress(step);
      await sleep(22);
    }

    setRunning(false);
    onPushLogs([
      {
        kind: 'INFO',
        text: `Пакетная запись регистров ID=${sensorSlaveId} завершена: успешно ${okCount}, ошибок ${failCount}.`,
      },
    ]);
    setBanner({
      text: `Пакетная запись завершена: успешно ${okCount}, ошибок ${failCount}.`,
      tone: failCount > 0 ? 'err' : 'ok',
    });
  };

  const handleExportJson = () => {
    if (visibleItems.length === 0) {
      setBanner({ text: 'Нет регистров для экспорта.', tone: 'err' });
      return;
    }
    const profId = detected.profileId || profileMode || 'unknown';
    const payload = {
      deviceType: detected.kind || 'sensor',
      exportedAt: new Date().toISOString(),
      detectedProfile: profId,
      detectedName: detected.name,
      slaveId: sensorSlaveId,
      parameters: visibleItems.map((it) => {
        const parsed = parseUint16(it.editValue);
        return {
          funcCode: it.funcCode,
          label: it.label,
          source: it.source,
          writable: it.writable,
          address: it.address,
          addrHex: it.addrHex,
          value: parsed.ok ? parsed.value : it.value,
        };
      }),
    };
    downloadFile(
      `device-backup-${profId.replace(/[^a-z0-9_-]/gi, '_')}-id${sensorSlaveId}-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
    setBanner({ text: `Бэкап регистров сохранён в JSON (${visibleItems.length} записей).`, tone: 'ok' });
  };

  const handleExportCsv = () => {
    if (visibleItems.length === 0) {
      setBanner({ text: 'Нет регистров для экспорта.', tone: 'err' });
      return;
    }
    const profId = detected.profileId || 'device';
    const header = 'FC;Регистр;Достоверность;Адрес HEX;Адрес DEC;Значение DEC;Значение HEX';
    const rows = visibleItems.map(
      (it) => `FC0${it.funcCode};${it.label};${it.source};${it.addrHex};${it.address};${it.value};${it.valueHex}`
    );
    downloadFile(
      `device-regs-${profId.replace(/[^a-z0-9_-]/gi, '_')}-id${sensorSlaveId}-${new Date().toISOString().slice(0, 10)}.csv`,
      '\uFEFF' + [header, ...rows].join('\r\n'),
      'text/csv;charset=utf-8'
    );
    setBanner({ text: `Протокол регистров экспортирован в CSV (${visibleItems.length} строк).`, tone: 'ok' });
  };

  const handleImportJson = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const list = Array.isArray(parsed.parameters) ? parsed.parameters : [];
        const looksLikeLegacyVfd =
          !parsed.deviceType &&
          (Boolean(parsed.profile) ||
            list.some((p: { code?: string }) => typeof p.code === 'string' && /^P\d{2}\.\d{2}$/.test(p.code)));
        if (parsed.deviceType === 'vfd' || looksLikeLegacyVfd) {
          setBanner({
            text: 'Блокировка защиты: это файл бэкапа от ЧРП. Откройте вкладку «Параметры ЧРП».',
            tone: 'err',
          });
          return;
        }
        if (list.length === 0) {
          setBanner({ text: 'В JSON-файле не найден массив parameters.', tone: 'err' });
          return;
        }
        const loaded: SensorParamRow[] = list.map(
          (p: {
            funcCode?: number;
            address?: number;
            addrHex?: string;
            label?: string;
            code?: string;
            source?: RegisterSource;
            writable?: boolean;
            value?: number;
          }) => {
            const addr = Number(p.address) || 0;
            const val = Number(p.value) || 0;
            const fc = (p.funcCode === 1 || p.funcCode === 2 || p.funcCode === 4 ? p.funcCode : 3) as 1 | 2 | 3 | 4;
            const fallback = classifyRegister('', '', fc, addr);
            return {
              rowKey: `${fc}:${addr}`,
              funcCode: fc,
              address: addr,
              addrHex: p.addrHex || formatHex4(addr),
              label: p.label || p.code || fallback.label,
              source: p.source || fallback.source,
              writable: p.writable !== undefined ? Boolean(p.writable) : fallback.writable,
              value: val,
              valueHex: formatHex4(val),
              editValue: String(val),
              status: 'ok',
            };
          }
        );
        setItems(loaded);
        setBanner({
          text: `Загружен бэкап «${file.name}» (${loaded.length} регистров). Проверьте значения перед записью в ID=${sensorSlaveId}.`,
          tone: 'ok',
        });
      } catch (err) {
        setBanner({ text: `Ошибка чтения JSON: ${(err as Error).message}`, tone: 'err' });
      }
    };
    reader.readAsText(file);
  };

  const pct = total > 0 ? Math.round((progress / total) * 100) : 0;
  const unconfirmedWritableCount = writableItems.filter(
    (it) => it.funcCode === 3 && (it.source === 'raw' || it.source === 'heuristic')
  ).length;

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-4 sm:px-6 space-y-4">
      {isVfdDetected && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/70 bg-amber-950/40 px-4 py-3 text-xs text-amber-200">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <p className="font-semibold text-amber-100">
                Защита устройства: на Slave ID {sensorSlaveId} обнаружен ЧРП (
                {vfdConflict?.recognizedName || detected.name || 'Частотный преобразователь'}), а не датчик!
              </p>
              <p className="mt-0.5 text-amber-200/85">
                {hasSameIdAsVfd
                  ? 'Запись регистров по этому ID может сбить параметры частотного преобразователя. Перейдите в «Параметры ЧРП» или укажите другой Slave ID.'
                  : 'Проверьте Slave ID перед записью (FC06), чтобы не перезаписать регистры ЧРП.'}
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

      {hasProfileMismatch && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-500/75 bg-red-950/45 px-4 py-3 text-xs text-red-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <div>
              <p className="font-semibold text-red-100">
                Конфликт профилей подписей! На шине опознано «{detected.name}», но вручную выбран другой профиль.
              </p>
              <p className="mt-0.5 text-red-200/85">
                Подписи регистров могут не соответствовать реальному устройству. Рекомендуется вернуть режим «Авто».
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setProfileMode('auto')}
            className="rounded border border-red-400/70 bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-red-100 hover:bg-red-500/30 whitespace-nowrap shrink-0"
          >
            Вернуть режим «Авто»
          </button>
        </div>
      )}

      <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a3d] pb-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold text-slate-100">
              Регистры устройства Modbus · авто-определение и бэкап (JSON / CSV)
            </h2>
            <span className="font-mono text-xs text-emerald-400">
              Цель: Устройство · Slave ID {sensorSlaveId}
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
              disabled={writableItems.length === 0 || running}
              onClick={() => setConfirmBatch(true)}
              className="inline-flex items-center gap-1.5 rounded border border-emerald-500/80 bg-emerald-600 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-500 disabled:opacity-40"
            >
              Записать изменяемые
            </button>
          </div>
        </div>

        {detected.name && (
          <div
            className={`mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${
              detected.kind === 'io'
                ? 'border-violet-400/55 bg-violet-950/30 text-violet-100'
                : detected.kind === 'sensor'
                ? 'border-emerald-400/50 bg-emerald-950/25 text-emerald-100'
                : detected.kind === 'vfd'
                ? 'border-amber-500/60 bg-amber-950/30 text-amber-100'
                : 'border-[#263954] bg-[#0c1421] text-slate-200'
            }`}
          >
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 shrink-0 opacity-85" />
              <span>
                <strong>Опознанное устройство:</strong> {detected.name}
                <span className="ml-1.5 text-slate-400">
                  {detected.score > 0 ? `· уверенность ${detected.score}% ` : ''}
                  {detected.source ? `· ${detected.source}` : ''}
                </span>
              </span>
            </div>
            <div className="flex gap-2">
              {detected.kind === 'io' && (
                <button
                  type="button"
                  onClick={() => onGoToIoModule(sensorSlaveId)}
                  className="rounded border border-violet-400/60 bg-violet-500/20 px-2.5 py-1 text-[11px] font-semibold text-violet-100 hover:bg-violet-500/30"
                >
                  Открыть «Модуль I/O»
                </button>
              )}
              {detected.kind === 'vfd' && (
                <button
                  type="button"
                  onClick={onGoToVfdParams}
                  className="rounded border border-sky-400/60 bg-sky-500/20 px-2.5 py-1 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/30"
                >
                  Открыть «Параметры ЧРП»
                </button>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-[95px_200px_220px_110px_110px_1fr] md:items-end">
          <div>
            <label className="mb-1 block text-xs text-slate-400">Slave ID</label>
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
            <label className="mb-1 block text-xs text-slate-400">Область / Функция</label>
            <select
              value={funcMode}
              onChange={(e) => setFuncMode(Number(e.target.value) as ScanFuncMode)}
              className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
            >
              <option value={0}>Авто (FC01/02/04/03)</option>
              <option value={1}>FC 01 — Coils (DO / Реле)</option>
              <option value={2}>FC 02 — Discrete Inputs (DI)</option>
              <option value={4}>FC 04 — Input (AI / Датчики)</option>
              <option value={3}>FC 03 — Holding Registers</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Профиль подписей</label>
            <select
              value={profileMode}
              onChange={(e) => setProfileMode(e.target.value)}
              className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="auto">Авто (по опознанному прибору)</option>
              <option value="raw">Без подписей (сырые адреса)</option>
              <option value="ebyte_m31">Ebyte M31 (I/O · DI/DO/AI)</option>
              <option value="pressure_lft2800">Датчик давления LFT2800</option>
              <option value="temp_hum_xy">Датчик темп./влажн. XY-MD02</option>
              <option value="sdm_meter">Счётчик / Анализатор SDM</option>
              <option value="coriolis:sure_smf">Кориолис (Sure / SMF)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Нач. адрес</label>
            <input
              value={startAddr}
              onChange={(e) => setStartAddr(e.target.value)}
              className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Кон. адрес</label>
            <input
              value={endAddr}
              onChange={(e) => setEndAddr(e.target.value)}
              className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-1.5 font-mono text-xs text-slate-100"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={running}
              onClick={handleReadGroup}
              className="inline-flex items-center gap-1.5 rounded border border-emerald-500/80 bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              Определить и считать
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

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500">Быстрые диапазоны:</span>
            {SENSOR_PARAM_GROUPS.map((g) => (
              <button
                key={g.label}
                type="button"
                onClick={() => {
                  setFuncMode(g.fc);
                  setStartAddr(g.start);
                  setEndAddr(g.end);
                }}
                className={`rounded border border-[#24364f] bg-[#131e2e] px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-[#1b2b42] ${
                  g.accent === 'violet'
                    ? 'text-violet-300'
                    : g.accent === 'slate'
                    ? 'text-slate-300'
                    : 'text-emerald-300'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
          <label
            title="Показать только подтверждённые паспортом рабочие регистры (зелёные) и скрыть резерв/сырые адреса"
            className="inline-flex cursor-pointer select-none items-center gap-1.5 rounded border border-emerald-400/45 bg-emerald-950/35 px-2.5 py-1 text-xs font-semibold text-emerald-300 whitespace-nowrap"
          >
            <input
              type="checkbox"
              checked={onlyPassport}
              onChange={(e) => setOnlyPassport(e.target.checked)}
              className="h-3.5 w-3.5 cursor-pointer accent-emerald-500"
            />
            <span>Только «Паспорт» (зелёные)</span>
            {items.length > 0 && (
              <span className="font-mono text-[11px] text-emerald-200/80">
                ({passportCount} из {items.length})
              </span>
            )}
          </label>
        </div>

        {pendingSingleWrite && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-600/80 bg-red-950/50 px-3 py-2 text-xs text-red-200">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
              {pendingSingleWrite.reason}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => executeWriteSingle(pendingSingleWrite.row)}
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
              {isVfdDetected ? `ВНИМАНИЕ: на ID ${sensorSlaveId} обнаружен ЧРП! ` : ''}
              {hasProfileMismatch ? 'КОНФЛИКТ ПРОФИЛЕЙ подписей! ' : ''}
              {unconfirmedWritableCount > 0
                ? `Среди них ${unconfirmedWritableCount} неподтверждённых FC03-регистров (Сырой / Гипотеза). `
                : ''}
              Записать {writableItems.length} изменяемых регистров (FC05/FC06) в устройство Slave ID {sensorSlaveId}? Регистры только для чтения (FC02/FC04) будут пропущены.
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
                <th className="px-3 py-2">Тип (FC)</th>
                <th className="px-3 py-2">Назначение регистра и достоверность</th>
                <th className="px-3 py-2">Адрес (HEX)</th>
                <th className="px-3 py-2">Адрес (DEC)</th>
                <th className="px-3 py-2">Считано (DEC)</th>
                <th className="px-3 py-2">HEX</th>
                <th className="px-3 py-2">Новое значение</th>
                <th className="px-3 py-2">Статус</th>
                <th className="px-3 py-2 text-right">Действие</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center font-sans text-slate-500">
                    Нет данных. Нажмите «Определить и считать» для авто-определения устройства Slave ID {sensorSlaveId} или загрузите JSON-бэкап.
                  </td>
                </tr>
              ) : visibleItems.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center font-sans text-slate-400">
                    Нет регистров с меткой «Паспорт» (0 из {items.length}). Снимите галочку «Только «Паспорт» (зелёные)», чтобы увидеть все считанные адреса.
                  </td>
                </tr>
              ) : (
                visibleItems.map((row) => {
                  const isWritable = row.writable && row.funcCode !== 2 && row.funcCode !== 4;
                  const labelColor =
                    row.source === 'passport'
                      ? 'text-emerald-300'
                      : row.source === 'heuristic'
                      ? 'text-amber-200'
                      : row.source === 'fc_type'
                      ? 'text-sky-200'
                      : 'text-slate-300';
                  return (
                    <tr key={row.rowKey} className="border-b border-[#131c2b] hover:bg-[#0f1726]">
                      <td className="px-3 py-2">
                        <FcChip fc={row.funcCode} />
                      </td>
                      <td className={`px-3 py-2 font-sans font-medium ${labelColor}`}>
                        <div className="flex flex-wrap items-center">
                          <span>{row.label}</span>
                          <SourceTag source={row.source} />
                        </div>
                        {row.hint && <div className="mt-0.5 text-[10px] font-normal text-slate-400">{row.hint}</div>}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-slate-200">{row.addrHex}</td>
                      <td className="px-3 py-2 tabular-nums text-slate-500">{row.address}</td>
                      <td className="px-3 py-2 tabular-nums">
                        {row.funcCode === 1 || row.funcCode === 2 ? (
                          row.value ? (
                            <span className="font-bold text-emerald-400">1 (ВКЛ)</span>
                          ) : (
                            <span className="text-slate-400">0 (ВЫКЛ)</span>
                          )
                        ) : (
                          <span className="font-semibold text-slate-100">{row.value}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-slate-400">{row.valueHex}</td>
                      <td className="px-3 py-1.5">
                        {!isWritable ? (
                          <span className="font-sans text-[11px] text-slate-500">Только чтение</span>
                        ) : row.funcCode === 1 ? (
                          <select
                            value={Number(row.editValue) ? '1' : '0'}
                            onChange={(e) => {
                              const v = e.target.value;
                              setItems((prev) =>
                                prev.map((it) => (it.rowKey === row.rowKey ? { ...it, editValue: v } : it))
                              );
                            }}
                            className="w-24 rounded border border-[#2b3d58] bg-[#0a0f17] px-2 py-1 font-mono text-xs text-slate-100 focus:border-violet-400 focus:outline-none"
                          >
                            <option value="0">0 (ВЫКЛ)</option>
                            <option value="1">1 (ВКЛ)</option>
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={row.editValue}
                            onChange={(e) => {
                              const v = e.target.value;
                              setItems((prev) =>
                                prev.map((it) => (it.rowKey === row.rowKey ? { ...it, editValue: v } : it))
                              );
                            }}
                            className="w-24 rounded border border-[#2b3d58] bg-[#0a0f17] px-2 py-1 font-mono text-xs text-slate-100 focus:border-emerald-400 focus:outline-none"
                          />
                        )}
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
                        {!isWritable ? (
                          <span className="font-sans text-[11px] text-slate-500">RO</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleWriteSingleClick(row)}
                            className="rounded border border-[#2a3c57] bg-[#162233] px-2.5 py-1 text-[11px] font-semibold text-slate-100 hover:bg-[#1f3047] whitespace-nowrap"
                          >
                            {row.funcCode === 1 ? 'Записать (FC05)' : 'Записать (FC06)'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
