export type BuiltInVfdProfileId = 'oni_a650' | 'oni_a400' | 'delta_vfd' | 'vesper_e2';
export type VfdProfileId = BuiltInVfdProfileId | 'custom' | (string & {});

export interface RegisterMap {
  cmdFunc: '06' | '05';
  cmdAddr: string;
  cmdStartVal: string;
  cmdRevVal: string;
  cmdStopVal: string;
  cmdCoastVal: string;
  cmdResetVal: string;
  freqSetAddr: string;
  freqSetScale: number;
  freqReadFunc: '03' | '04';
  freqReadAddr: string;
  freqReadScale: number;
  statusReadFunc: '03' | '04';
  statusReadAddr: string;
  faultReadFunc: '03' | '04';
  faultReadAddr: string;
  currReadAddr: string;
  currReadScale: number;
  voltReadAddr: string;
  voltReadScale: number;
  dcBusReadAddr: string;
  dcBusReadScale: number;
  rpmReadAddr: string;
  rpmReadScale: number;
}

export type SensorDataType =
  | 'UINT16'
  | 'INT16'
  | 'UINT32_ABCD'
  | 'UINT32_CDAB'
  | 'INT32_ABCD'
  | 'INT32_CDAB'
  | 'FLOAT32_ABCD'
  | 'FLOAT32_CDAB';

export type BuiltInSensorPresetId =
  | 'pressure_lft2800'
  | 'coriolis'
  | 'temp_hum_xy'
  | 'oven_mv110'
  | 'sdm_meter';

export type SensorPresetId = BuiltInSensorPresetId | 'custom' | (string & {});

export type CoriolisModelId =
  | 'sure_smf'
  | 'krohne_optimass'
  | 'emerson_micromotion'
  | 'eh_promass'
  | 'emis_mass260'
  | 'custom_coriolis';

export interface SensorChannel {
  id: string;
  name: string;
  funcCode: '03' | '04';
  addr: string;
  dataType: SensorDataType;
  scale: number;
  multiplier?: number;
  rawUnit?: string;
  unit: string;
  enabled: boolean;
  beacon?: boolean;
  modbusLabel?: string;
}

export interface SensorConfig {
  preset: SensorPresetId;
  coriolisModel: CoriolisModelId;
  slaveId: number;
  gaugeMax: number;
  idRegAddr: string;
  channels: SensorChannel[];
}

export interface AppConfig {
  profile: VfdProfileId;
  connectionMode: 'rtu' | 'tcp' | 'sim';
  port: string;
  baudRate: number;
  dataBits: number;
  parity: 'N' | 'E' | 'O';
  stopBits: 1 | 2;
  tcpHost: string;
  tcpPort: number;
  slaveId: number;
  timeoutMs: number;
  stopOnClose: boolean;
  maxFreqHz: number;
  registers: RegisterMap;
  sensor: SensorConfig;
}

export type FaultMode = 'normal' | 'timeout' | 'crc' | 'exception_addr' | 'vfd_fault';

export interface SnifferEntry {
  id: number;
  timestamp: string;
  kind: 'TX' | 'RX' | 'ERR' | 'INFO';
  text: string;
}

export interface VfdProfilePreset {
  id: BuiltInVfdProfileId;
  name: string;
  maxFreqHz: number;
  registers: RegisterMap;
}

export const VFD_PROFILES: Record<BuiltInVfdProfileId, VfdProfilePreset> = {
  oni_a650: {
    id: 'oni_a650',
    name: 'ONI A650 (по умолчанию)',
    maxFreqHz: 50,
    registers: {
      cmdFunc: '06',
      cmdAddr: '0x2000',
      cmdStartVal: '0x0001',
      cmdRevVal: '0x0002',
      cmdStopVal: '0x0005',
      cmdCoastVal: '0x0006',
      cmdResetVal: '0x0007',
      freqSetAddr: '0x2001',
      freqSetScale: 100,
      freqReadFunc: '03',
      freqReadAddr: '0x3000',
      freqReadScale: 100,
      statusReadFunc: '03',
      statusReadAddr: '0x2100',
      faultReadFunc: '03',
      faultReadAddr: '0x2101',
      currReadAddr: '0x3004',
      currReadScale: 10,
      voltReadAddr: '0x3003',
      voltReadScale: 1,
      dcBusReadAddr: '0x3002',
      dcBusReadScale: 10,
      rpmReadAddr: '0x3005',
      rpmReadScale: 1,
    },
  },
  oni_a400: {
    id: 'oni_a400',
    name: 'ONI A400',
    maxFreqHz: 50,
    registers: {
      cmdFunc: '06',
      cmdAddr: '0x2000',
      cmdStartVal: '0x0001',
      cmdRevVal: '0x0002',
      cmdStopVal: '0x0005',
      cmdCoastVal: '0x0006',
      cmdResetVal: '0x0007',
      freqSetAddr: '0x2001',
      freqSetScale: 100,
      freqReadFunc: '03',
      freqReadAddr: '0x3000',
      freqReadScale: 100,
      statusReadFunc: '03',
      statusReadAddr: '0x2100',
      faultReadFunc: '03',
      faultReadAddr: '0x2101',
      currReadAddr: '0x3004',
      currReadScale: 10,
      voltReadAddr: '0x3003',
      voltReadScale: 1,
      dcBusReadAddr: '0x3002',
      dcBusReadScale: 10,
      rpmReadAddr: '0x3005',
      rpmReadScale: 1,
    },
  },
  delta_vfd: {
    id: 'delta_vfd',
    name: 'Delta VFD-M / E / MS300',
    maxFreqHz: 50,
    registers: {
      cmdFunc: '06',
      cmdAddr: '0x2000',
      cmdStartVal: '0x0012',
      cmdRevVal: '0x0022',
      cmdStopVal: '0x0001',
      cmdCoastVal: '0x0001',
      cmdResetVal: '0x0002',
      freqSetAddr: '0x2001',
      freqSetScale: 100,
      freqReadFunc: '03',
      freqReadAddr: '0x2103',
      freqReadScale: 100,
      statusReadFunc: '03',
      statusReadAddr: '0x2101',
      faultReadFunc: '03',
      faultReadAddr: '0x2100',
      currReadAddr: '0x2104',
      currReadScale: 10,
      voltReadAddr: '0x2106',
      voltReadScale: 10,
      dcBusReadAddr: '0x2105',
      dcBusReadScale: 10,
      rpmReadAddr: '0x2107',
      rpmReadScale: 1,
    },
  },
  vesper_e2: {
    id: 'vesper_e2',
    name: 'Веспер E2-8300 / EI-7011',
    maxFreqHz: 50,
    registers: {
      cmdFunc: '06',
      cmdAddr: '0x0001',
      cmdStartVal: '0x0001',
      cmdRevVal: '0x0003',
      cmdStopVal: '0x0000',
      cmdCoastVal: '0x0004',
      cmdResetVal: '0x0008',
      freqSetAddr: '0x0002',
      freqSetScale: 100,
      freqReadFunc: '03',
      freqReadAddr: '0x0011',
      freqReadScale: 100,
      statusReadFunc: '03',
      statusReadAddr: '0x0010',
      faultReadFunc: '03',
      faultReadAddr: '0x0016',
      currReadAddr: '0x0012',
      currReadScale: 10,
      voltReadAddr: '0x0013',
      voltReadScale: 1,
      dcBusReadAddr: '0x0014',
      dcBusReadScale: 1,
      rpmReadAddr: '0x0015',
      rpmReadScale: 1,
    },
  },
};

export interface CoriolisModelPreset {
  id: Exclude<CoriolisModelId, 'custom_coriolis'>;
  name: string;
  shortTag: string;
  defaultSlaveId: number;
  funcCode: '03' | '04';
  byteOrder: 'ABCD' | 'CDAB';
  startInfo: string;
  gaugeMax: number;
  idRegAddr: string;
  channels: SensorChannel[];
}

export const CORIOLIS_MODELS: Record<Exclude<CoriolisModelId, 'custom_coriolis'>, CoriolisModelPreset> = {
  sure_smf: {
    id: 'sure_smf',
    name: 'Sure / SMF (FT-01, по умолчанию)',
    shortTag: 'SURE SMF',
    defaultSlaveId: 1,
    funcCode: '04',
    byteOrder: 'ABCD',
    startInfo: '0x00A7 (30168–30175 · 4 × Float32 ABCD)',
    gaugeMax: 60,
    idRegAddr: '0x0001',
    channels: [
      {
        id: 'cor_mass',
        name: 'Массовый расход',
        funcCode: '04',
        addr: '0x00A7',
        modbusLabel: '30168–30169',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 60,
        rawUnit: 'кг/с',
        unit: 'кг/мин',
        enabled: true,
      },
      {
        id: 'cor_dens',
        name: 'Плотность среды',
        funcCode: '04',
        addr: '0x00A9',
        modbusLabel: '30170–30171',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1000,
        rawUnit: 'г/см³',
        unit: 'кг/м³',
        enabled: true,
      },
      {
        id: 'cor_temp',
        name: 'Температура среды',
        funcCode: '04',
        addr: '0x00AB',
        modbusLabel: '30172–30173',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1,
        rawUnit: '°C',
        unit: '°C',
        enabled: true,
        beacon: true,
      },
      {
        id: 'cor_vol',
        name: 'Объёмный расход',
        funcCode: '04',
        addr: '0x00AD',
        modbusLabel: '30174–30175',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1,
        rawUnit: 'м³/ч',
        unit: 'м³/ч',
        enabled: true,
      },
    ],
  },
  krohne_optimass: {
    id: 'krohne_optimass',
    name: 'KROHNE OPTIMASS (MFC 300 / 400)',
    shortTag: 'KROHNE',
    defaultSlaveId: 1,
    funcCode: '04',
    byteOrder: 'ABCD',
    startInfo: '0x7530 (330001–330008 · Float32 ABCD)',
    gaugeMax: 60,
    idRegAddr: '0x0001',
    channels: [
      {
        id: 'cor_mass',
        name: 'Массовый расход',
        funcCode: '04',
        addr: '0x7530',
        modbusLabel: '330001–330002',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 60,
        rawUnit: 'кг/с',
        unit: 'кг/мин',
        enabled: true,
      },
      {
        id: 'cor_dens',
        name: 'Плотность среды',
        funcCode: '04',
        addr: '0x7532',
        modbusLabel: '330003–330004',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1,
        rawUnit: 'кг/м³',
        unit: 'кг/м³',
        enabled: true,
      },
      {
        id: 'cor_temp',
        name: 'Температура среды',
        funcCode: '04',
        addr: '0x7534',
        modbusLabel: '330005–330006',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1,
        rawUnit: '°C',
        unit: '°C',
        enabled: true,
        beacon: true,
      },
      {
        id: 'cor_vol',
        name: 'Объёмный расход',
        funcCode: '04',
        addr: '0x7536',
        modbusLabel: '330007–330008',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1,
        rawUnit: 'м³/ч',
        unit: 'м³/ч',
        enabled: true,
      },
    ],
  },
  emerson_micromotion: {
    id: 'emerson_micromotion',
    name: 'Emerson Micro Motion (1700 / 2700)',
    shortTag: 'MICRO MOTION',
    defaultSlaveId: 1,
    funcCode: '03',
    byteOrder: 'ABCD',
    startInfo: '0x00F6 (40247–40254 · Float32 ABCD)',
    gaugeMax: 60,
    idRegAddr: '0x0001',
    channels: [
      {
        id: 'cor_mass',
        name: 'Массовый расход',
        funcCode: '03',
        addr: '0x00F6',
        modbusLabel: '40247–40248',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1,
        rawUnit: 'кг/мин',
        unit: 'кг/мин',
        enabled: true,
      },
      {
        id: 'cor_dens',
        name: 'Плотность среды',
        funcCode: '03',
        addr: '0x00F8',
        modbusLabel: '40249–40250',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1000,
        rawUnit: 'г/см³',
        unit: 'кг/м³',
        enabled: true,
      },
      {
        id: 'cor_temp',
        name: 'Температура среды',
        funcCode: '03',
        addr: '0x00FA',
        modbusLabel: '40251–40252',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1,
        rawUnit: '°C',
        unit: '°C',
        enabled: true,
        beacon: true,
      },
      {
        id: 'cor_vol',
        name: 'Объёмный расход',
        funcCode: '03',
        addr: '0x00FC',
        modbusLabel: '40253–40254',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1,
        rawUnit: 'м³/ч',
        unit: 'м³/ч',
        enabled: true,
      },
    ],
  },
  eh_promass: {
    id: 'eh_promass',
    name: 'Endress+Hauser Promass (83 / 100 / 300)',
    shortTag: 'E+H PROMASS',
    defaultSlaveId: 1,
    funcCode: '03',
    byteOrder: 'ABCD',
    startInfo: '0x07D6 (2007–2022 · Float32 ABCD)',
    gaugeMax: 60,
    idRegAddr: '0x0001',
    channels: [
      {
        id: 'cor_mass',
        name: 'Массовый расход',
        funcCode: '03',
        addr: '0x07D6',
        modbusLabel: '42007–42008',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1,
        rawUnit: 'кг/мин',
        unit: 'кг/мин',
        enabled: true,
      },
      {
        id: 'cor_dens',
        name: 'Плотность среды',
        funcCode: '03',
        addr: '0x07DE',
        modbusLabel: '42015–42016',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1,
        rawUnit: 'кг/м³',
        unit: 'кг/м³',
        enabled: true,
      },
      {
        id: 'cor_temp',
        name: 'Температура среды',
        funcCode: '03',
        addr: '0x07E4',
        modbusLabel: '42021–42022',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1,
        rawUnit: '°C',
        unit: '°C',
        enabled: true,
        beacon: true,
      },
      {
        id: 'cor_vol',
        name: 'Объёмный расход',
        funcCode: '03',
        addr: '0x07D8',
        modbusLabel: '42009–42010',
        dataType: 'FLOAT32_ABCD',
        scale: 1,
        multiplier: 1,
        rawUnit: 'м³/ч',
        unit: 'м³/ч',
        enabled: true,
      },
    ],
  },
  emis_mass260: {
    id: 'emis_mass260',
    name: 'ЭМИС-МАСС 260',
    shortTag: 'ЭМИС-260',
    defaultSlaveId: 1,
    funcCode: '04',
    byteOrder: 'CDAB',
    startInfo: '0x0000 (30001–30008 · Float32 CDAB)',
    gaugeMax: 60,
    idRegAddr: '0x0001',
    channels: [
      {
        id: 'cor_mass',
        name: 'Массовый расход',
        funcCode: '04',
        addr: '0x0000',
        modbusLabel: '30001–30002',
        dataType: 'FLOAT32_CDAB',
        scale: 1,
        multiplier: 1,
        rawUnit: 'кг/мин',
        unit: 'кг/мин',
        enabled: true,
      },
      {
        id: 'cor_dens',
        name: 'Плотность среды',
        funcCode: '04',
        addr: '0x0004',
        modbusLabel: '30005–30006',
        dataType: 'FLOAT32_CDAB',
        scale: 1,
        multiplier: 1,
        rawUnit: 'кг/м³',
        unit: 'кг/м³',
        enabled: true,
      },
      {
        id: 'cor_temp',
        name: 'Температура среды',
        funcCode: '04',
        addr: '0x0006',
        modbusLabel: '30007–30008',
        dataType: 'FLOAT32_CDAB',
        scale: 1,
        multiplier: 1,
        rawUnit: '°C',
        unit: '°C',
        enabled: true,
        beacon: true,
      },
      {
        id: 'cor_vol',
        name: 'Объёмный расход',
        funcCode: '04',
        addr: '0x0002',
        modbusLabel: '30003–30004',
        dataType: 'FLOAT32_CDAB',
        scale: 1,
        multiplier: 1,
        rawUnit: 'м³/ч',
        unit: 'м³/ч',
        enabled: true,
      },
    ],
  },
};

export interface SensorPreset {
  id: BuiltInSensorPresetId;
  name: string;
  defaultSlaveId: number;
  gaugeMax: number;
  idRegAddr: string;
  channels: SensorChannel[];
}

export const SENSOR_PRESETS: Record<BuiltInSensorPresetId, SensorPreset> = {
  pressure_lft2800: {
    id: 'pressure_lft2800',
    name: 'Датчик давления LFT2800 (по умолчанию)',
    defaultSlaveId: 1,
    gaugeMax: 100,
    idRegAddr: '0x0005',
    channels: [
      { id: 'ch1', name: 'Давление (INT16)', funcCode: '03', addr: '0x0000', dataType: 'INT16', scale: 100, multiplier: 1, unit: 'кПа', enabled: true },
      { id: 'ch2', name: 'Температура (INT16)', funcCode: '03', addr: '0x0001', dataType: 'INT16', scale: 10, multiplier: 1, unit: '°C', enabled: true },
      { id: 'ch3', name: 'Давление (Float32)', funcCode: '03', addr: '0x000A', dataType: 'FLOAT32_ABCD', scale: 1, multiplier: 1, unit: 'кПа', enabled: true },
      { id: 'ch4', name: 'Температура (Float32)', funcCode: '03', addr: '0x000C', dataType: 'FLOAT32_ABCD', scale: 1, multiplier: 1, unit: '°C', enabled: true },
    ],
  },
  coriolis: {
    id: 'coriolis',
    name: 'Кориолисовый расходомер (Sure / SMF)',
    defaultSlaveId: CORIOLIS_MODELS.sure_smf.defaultSlaveId,
    gaugeMax: CORIOLIS_MODELS.sure_smf.gaugeMax,
    idRegAddr: CORIOLIS_MODELS.sure_smf.idRegAddr,
    channels: CORIOLIS_MODELS.sure_smf.channels.map((c) => ({ ...c })),
  },
  temp_hum_xy: {
    id: 'temp_hum_xy',
    name: 'Температура / Влажность (XY-MD02 / SHT20)',
    defaultSlaveId: 11,
    gaugeMax: 100,
    idRegAddr: '0x0101',
    channels: [
      { id: 'ch1', name: 'Температура', funcCode: '04', addr: '0x0001', dataType: 'INT16', scale: 10, multiplier: 1, unit: '°C', enabled: true },
      { id: 'ch2', name: 'Влажность', funcCode: '04', addr: '0x0002', dataType: 'UINT16', scale: 10, multiplier: 1, unit: '%', enabled: true },
    ],
  },
  oven_mv110: {
    id: 'oven_mv110',
    name: 'Модуль входов (ОВЕН МВ110, Float32 CDAB)',
    defaultSlaveId: 12,
    gaugeMax: 16,
    idRegAddr: '0x0010',
    channels: [
      { id: 'ch1', name: 'Вход 1 (Давление)', funcCode: '03', addr: '0x0004', dataType: 'FLOAT32_CDAB', scale: 1, multiplier: 1, unit: 'бар', enabled: true },
      { id: 'ch2', name: 'Вход 2 (Темп.)', funcCode: '03', addr: '0x000A', dataType: 'FLOAT32_CDAB', scale: 1, multiplier: 1, unit: '°C', enabled: true },
      { id: 'ch3', name: 'Вход 3', funcCode: '03', addr: '0x0010', dataType: 'FLOAT32_CDAB', scale: 1, multiplier: 1, unit: 'ед.', enabled: false },
    ],
  },
  sdm_meter: {
    id: 'sdm_meter',
    name: 'Счётчик / Анализатор сети (SDM)',
    defaultSlaveId: 13,
    gaugeMax: 260,
    idRegAddr: '0x0014',
    channels: [
      { id: 'ch1', name: 'Напряжение L1', funcCode: '04', addr: '0x0000', dataType: 'FLOAT32_ABCD', scale: 1, multiplier: 1, unit: 'В', enabled: true },
      { id: 'ch2', name: 'Ток L1', funcCode: '04', addr: '0x0006', dataType: 'FLOAT32_ABCD', scale: 1, multiplier: 1, unit: 'А', enabled: true },
      { id: 'ch3', name: 'Мощность', funcCode: '04', addr: '0x000C', dataType: 'FLOAT32_ABCD', scale: 1, multiplier: 1, unit: 'Вт', enabled: true },
      { id: 'ch4', name: 'Частота сети', funcCode: '04', addr: '0x0046', dataType: 'FLOAT32_ABCD', scale: 1, multiplier: 1, unit: 'Гц', enabled: true },
    ],
  },
};

export const DEFAULT_SENSOR_CONFIG: SensorConfig = {
  preset: 'pressure_lft2800',
  coriolisModel: 'sure_smf',
  slaveId: 1,
  gaugeMax: 100,
  idRegAddr: '0x0005',
  channels: SENSOR_PRESETS.pressure_lft2800.channels.map((c) => ({ ...c })),
};

export const DEFAULT_CONFIG: AppConfig = {
  profile: 'oni_a650',
  connectionMode: 'rtu',
  port: 'COM3',
  baudRate: 9600,
  dataBits: 8,
  parity: 'N',
  stopBits: 1,
  tcpHost: '192.168.1.10',
  tcpPort: 502,
  slaveId: 1,
  timeoutMs: 500,
  stopOnClose: true,
  maxFreqHz: 50,
  registers: { ...VFD_PROFILES.oni_a650.registers },
  sensor: {
    ...DEFAULT_SENSOR_CONFIG,
    channels: DEFAULT_SENSOR_CONFIG.channels.map((c) => ({ ...c })),
  },
};

export function decodeVfdStatus(code: number): {
  label: string;
  tone: 'run' | 'stop' | 'fault' | 'neutral';
} {
  switch (code) {
    case 0x0000:
      return { label: 'Останов (STOP)', tone: 'stop' };
    case 0x0001:
      return { label: 'Работа вперед (RUN FWD)', tone: 'run' };
    case 0x0002:
      return { label: 'Работа назад (RUN REV)', tone: 'run' };
    case 0x0003:
      return { label: 'Останов (STOP)', tone: 'stop' };
    case 0x0004:
      return { label: 'Авария (FAULT)', tone: 'fault' };
    case 0x0005:
      return { label: 'Нет питания (POFF)', tone: 'fault' };
    default:
      return {
        label: `Код 0x${(code & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`,
        tone: 'neutral',
      };
  }
}

export function decodeVfdFault(code: number): string {
  switch (code) {
    case 0:
      return 'Нет аварий (OK)';
    case 1:
      return 'OUt1 — Защита IGBT фазы U';
    case 2:
      return 'OUt2 — Защита IGBT фазы V';
    case 3:
      return 'OUt3 — Защита IGBT фазы W';
    case 4:
      return 'OC1 — Перегрузка по току при разгоне';
    case 5:
      return 'OC2 — Перегрузка по току при торможении';
    case 6:
      return 'OC3 — Перегрузка по току при пост. скорости';
    case 7:
      return 'OV1 — Перенапряжение шины DC при разгоне';
    case 8:
      return 'OV2 — Перенапряжение шины DC при торможении';
    case 9:
      return 'OV3 — Перенапряжение шины DC при пост. скорости';
    case 10:
      return 'UV — Пониженное напряжение шины DC';
    case 11:
      return 'OL1 — Перегрузка двигателя';
    case 12:
      return 'OL2 — Перегрузка преобразователя (ЧРП)';
    case 13:
      return 'SPI — Обрыв входной фазы';
    case 14:
      return 'SPO — Обрыв выходной фазы';
    case 15:
      return 'OH1 — Перегрев выпрямителя';
    case 16:
      return 'OH2 — Перегрев IGBT-модуля';
    case 17:
      return 'EF — Внешняя авария';
    case 18:
      return 'CE — Ошибка связи Modbus RS-485';
    case 19:
      return 'ItE — Ошибка датчика тока';
    case 20:
      return 'tE — Ошибка автонастройки двигателя';
    case 21:
      return 'EEP — Ошибка памяти EEPROM';
    case 22:
      return 'PIDE — Обрыв обратной связи ПИД';
    case 23:
      return 'bCE — Ошибка тормозного блока';
    case 24:
      return 'END — Истекло время наработки';
    case 25:
      return 'OL3 — Перегрузка по току (электронная)';
    default:
      return `Авария ЧРП — код ${code} (0x${(code & 0xffff).toString(16).toUpperCase().padStart(4, '0')})`;
  }
}

export function formatParamCode(addr: number): string {
  const group = (addr >>> 8) & 0xff;
  const sub = addr & 0xff;
  if (group <= 0x1f && sub <= 99) {
    return `P${String(group).padStart(2, '0')}.${String(sub).padStart(2, '0')}`;
  }
  return `0x${(addr & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
}

export function formatTimestamp(d = new Date()): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

export function parseUint16(input: string): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, error: 'Пустое значение' };
  }
  const lower = trimmed.toLowerCase();
  let parsed: number;
  if (lower.startsWith('0x')) {
    if (!/^0x[0-9a-f]+$/.test(lower)) {
      return { ok: false, error: `Некорректное HEX-значение "${input}"` };
    }
    parsed = parseInt(lower.slice(2), 16);
  } else if (lower.endsWith('h')) {
    const body = lower.slice(0, -1);
    if (!/^[0-9a-f]+$/.test(body)) {
      return { ok: false, error: `Некорректное HEX-значение "${input}"` };
    }
    parsed = parseInt(body, 16);
  } else {
    if (!/^\d+$/.test(trimmed)) {
      return { ok: false, error: `Некорректное число "${input}" (ожидается 0x0000..0xFFFF или 0..65535)` };
    }
    parsed = parseInt(trimmed, 10);
  }

  if (Number.isNaN(parsed) || parsed < 0 || parsed > 0xffff) {
    return { ok: false, error: `Значение "${input}" вне диапазона uint16 (0..65535)` };
  }
  return { ok: true, value: parsed };
}

export function crc16Modbus(bytes: number[]): [number, number] {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b & 0xff;
    for (let i = 0; i < 8; i++) {
      if ((crc & 1) !== 0) {
        crc = (crc >>> 1) ^ 0xa001;
      } else {
        crc = crc >>> 1;
      }
    }
  }
  return [crc & 0xff, (crc >>> 8) & 0xff];
}

export function withCrc(pduWithAddr: number[]): number[] {
  const [lo, hi] = crc16Modbus(pduWithAddr);
  return [...pduWithAddr, lo, hi];
}

export function bytesToHex(bytes: number[]): string {
  return bytes.map((b) => (b & 0xff).toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

export function u16ToBytes(val: number): [number, number] {
  return [(val >>> 8) & 0xff, val & 0xff];
}

export function exceptionText(code: number): string {
  switch (code) {
    case 0x01:
      return 'Illegal Function — функция не поддерживается преобразователем';
    case 0x02:
      return 'Illegal Data Address — неверный адрес регистра в карте ЧРП';
    case 0x03:
      return 'Illegal Data Value — недопустимое значение данных';
    case 0x04:
      return 'Server Device Failure — внутренняя ошибка ЧРП';
    case 0x06:
      return 'Server Device Busy — ЧРП занят обработкой команды';
    default:
      return `Код исключения 0x${code.toString(16).toUpperCase().padStart(2, '0')}`;
  }
}

export interface VirtualVfdState {
  running: boolean;
  direction: 'fwd' | 'rev';
  faultCode: number;
  setpointHz: number;
  actualHz: number;
  registers: Map<number, number>;
  coils?: Map<number, boolean>;
  discrete?: Map<number, boolean>;
  livePhysics?: boolean;
  singleWordOnly?: boolean;
  exceptions?: Record<string, number>;
}

export function createInitialVfdState(): VirtualVfdState {
  const regs = new Map<number, number>();
  // Группа P00 — базовые параметры ONI A650
  regs.set(0x0000, 1);
  regs.set(0x0001, 2);
  regs.set(0x0002, 9);
  regs.set(0x0003, 5000);
  regs.set(0x0004, 5000);
  regs.set(0x0005, 0);
  regs.set(0x0006, 0);
  regs.set(0x0007, 1);
  regs.set(0x0008, 100);
  regs.set(0x0009, 100);
  regs.set(0x000a, 1);
  regs.set(0x000b, 80);
  regs.set(0x000c, 0);
  regs.set(0x000d, 0);
  regs.set(0x000e, 0);
  regs.set(0x000f, 0);
  regs.set(0x0010, 5000);
  regs.set(0x0011, 100);
  regs.set(0x0012, 100);
  regs.set(0x0013, 0);
  regs.set(0x0014, 0);
  regs.set(0x0015, 0);

  // Группа P01 — пуск/останов
  regs.set(0x0100, 0);
  regs.set(0x0101, 50);
  regs.set(0x0102, 0);
  regs.set(0x0103, 0);
  regs.set(0x0104, 0);
  regs.set(0x0105, 0);
  regs.set(0x0108, 0);

  // Группа P02 — параметры двигателя (380В, 50Гц, 1450 об/мин, 4.0 кВт, 8.8 А)
  regs.set(0x0200, 0);
  regs.set(0x0201, 40);
  regs.set(0x0202, 5000);
  regs.set(0x0203, 1450);
  regs.set(0x0204, 380);
  regs.set(0x0205, 88);

  // Группа P14 — Modbus
  regs.set(0x0e00, 1);
  regs.set(0x0e01, 3);
  regs.set(0x0e02, 0);
  regs.set(0x0e03, 5);
  regs.set(0x0e04, 0);

  // Регистры управления
  regs.set(0x2000, 0x0005);
  regs.set(0x2001, 2500);

  // Статус и код аварии
  regs.set(0x2100, 0x0000);
  regs.set(0x2101, 0x0000);

  // Мониторинг состояния ЧРП (ONI A650)
  regs.set(0x3000, 0);
  regs.set(0x3001, 2500);
  regs.set(0x3002, 5380);
  regs.set(0x3003, 0);
  regs.set(0x3004, 0);
  regs.set(0x3005, 0);
  regs.set(0x3006, 0);
  regs.set(0x3007, 385);
  regs.set(0x3008, 0x0000);

  return {
    running: false,
    direction: 'fwd',
    faultCode: 0,
    setpointHz: 25.0,
    actualHz: 0.0,
    registers: regs,
  };
}

export function syncDynamicVfdRegisters(vfd: VirtualVfdState, regMap: RegisterMap): void {
  if (vfd.livePhysics === false) return;
  const freqReadAddrParsed = parseUint16(regMap.freqReadAddr);
  const statusReadAddrParsed = parseUint16(regMap.statusReadAddr);
  const faultReadAddrParsed = parseUint16(regMap.faultReadAddr);
  const currAddrParsed = parseUint16(regMap.currReadAddr);
  const voltAddrParsed = parseUint16(regMap.voltReadAddr);
  const dcAddrParsed = parseUint16(regMap.dcBusReadAddr);
  const rpmAddrParsed = parseUint16(regMap.rpmReadAddr);

  const scaledActual = Math.max(0, Math.min(65535, Math.round(vfd.actualHz * (regMap.freqReadScale || 100))));
  const scaledSet = Math.max(0, Math.min(65535, Math.round(vfd.setpointHz * (regMap.freqSetScale || 100))));

  let statusVal = 0x0000;
  if (vfd.faultCode > 0) {
    statusVal = 0x0004;
  } else if (vfd.running) {
    statusVal = vfd.direction === 'rev' ? 0x0002 : 0x0001;
  }

  const dcBusV = vfd.running ? 536.2 : 538.4;
  const outVoltV = Math.min(380, vfd.actualHz * 7.6);
  const outCurrA = vfd.running ? 1.8 + vfd.actualHz * 0.14 : 0.0;
  const rpmVal = vfd.actualHz * 29.0;

  vfd.registers.set(0x2100, statusVal);
  vfd.registers.set(0x2101, vfd.faultCode);
  if (statusReadAddrParsed.ok) vfd.registers.set(statusReadAddrParsed.value, statusVal);
  if (faultReadAddrParsed.ok) vfd.registers.set(faultReadAddrParsed.value, vfd.faultCode);

  vfd.registers.set(0x3000, scaledActual);
  if (freqReadAddrParsed.ok) vfd.registers.set(freqReadAddrParsed.value, scaledActual);

  vfd.registers.set(0x3001, scaledSet);
  const dcScaled = Math.round(dcBusV * (regMap.dcBusReadScale || 10));
  const voltScaled = Math.round(outVoltV * (regMap.voltReadScale || 1));
  const currScaled = Math.round(outCurrA * (regMap.currReadScale || 10));
  const rpmScaled = Math.round(rpmVal * (regMap.rpmReadScale || 1));

  vfd.registers.set(0x3002, dcScaled);
  vfd.registers.set(0x3003, voltScaled);
  vfd.registers.set(0x3004, currScaled);
  vfd.registers.set(0x3005, rpmScaled);

  if (dcAddrParsed.ok) vfd.registers.set(dcAddrParsed.value, dcScaled);
  if (voltAddrParsed.ok) vfd.registers.set(voltAddrParsed.value, voltScaled);
  if (currAddrParsed.ok) vfd.registers.set(currAddrParsed.value, currScaled);
  if (rpmAddrParsed.ok) vfd.registers.set(rpmAddrParsed.value, rpmScaled);

  vfd.registers.set(0x3006, vfd.running ? Math.round((vfd.actualHz / 50) * 650) : 0);
  vfd.registers.set(0x3007, vfd.running ? 412 : 385);
  vfd.registers.set(0x3008, statusVal);
}

export interface SimExchangeResult {
  ok: boolean;
  txFrame: number[];
  rxFrame?: number[];
  values?: number[];
  exceptionCode?: number;
  latencyMs: number;
  error?: string;
}

export function simulateModbusExchange(params: {
  slaveId: number;
  expectedSlaveId?: number;
  strictMap?: boolean;
  funcCode: 1 | 2 | 3 | 4 | 5 | 6 | 16;
  address: number;
  quantity?: number;
  singleValue?: number;
  multiValues?: number[];
  faultMode: FaultMode;
  timeoutMs: number;
  vfd: VirtualVfdState;
  regMap: RegisterMap;
}): SimExchangeResult {
  const { slaveId, expectedSlaveId, strictMap, funcCode, address, faultMode, timeoutMs, vfd, regMap } = params;

  if (faultMode === 'vfd_fault' && vfd.faultCode === 0) {
    vfd.faultCode = 4; // OC1 — перегрузка по току при разгоне
    vfd.running = false;
  }

  let txBody: number[] = [];
  if (funcCode === 1 || funcCode === 2 || funcCode === 3 || funcCode === 4) {
    const qty = params.quantity ?? 1;
    txBody = [slaveId, funcCode, ...u16ToBytes(address), ...u16ToBytes(qty)];
  } else if (funcCode === 5 || funcCode === 6) {
    const val = funcCode === 5 ? ((params.singleValue ?? 0) !== 0 ? 0xff00 : 0x0000) : (params.singleValue ?? 0);
    txBody = [slaveId, funcCode, ...u16ToBytes(address), ...u16ToBytes(val)];
  } else {
    const vals = params.multiValues ?? [];
    const byteCount = vals.length * 2;
    txBody = [slaveId, 16, ...u16ToBytes(address), ...u16ToBytes(vals.length), byteCount];
    for (const v of vals) {
      txBody.push(...u16ToBytes(v));
    }
  }
  const txFrame = withCrc(txBody);

  if (faultMode === 'timeout' || (expectedSlaveId !== undefined && slaveId !== expectedSlaveId)) {
    return {
      ok: false,
      txFrame,
      latencyMs: timeoutMs,
      error: `Таймаут ответа (Timeout, ${timeoutMs} мс): ЧРП не ответил за отведенное время. Проверьте линии A/B RS-485, Slave ID, скорость и четность.`,
    };
  }

  const latencyMs = 14 + Math.floor(Math.random() * 16);

  if (faultMode === 'exception_addr') {
    const rxFrame = withCrc([slaveId, funcCode | 0x80, 0x02]);
    return {
      ok: false,
      txFrame,
      rxFrame,
      exceptionCode: 0x02,
      latencyMs,
      error: `Исключение Modbus (FC 0x${(funcCode | 0x80).toString(16).toUpperCase()}, код 0x02): ${exceptionText(0x02)}`,
    };
  }

  syncDynamicVfdRegisters(vfd, regMap);

  let rxBody: number[] = [];
  let values: number[] = [];

  if (funcCode === 1 || funcCode === 2) {
    const qty = Math.max(1, Math.min(2000, params.quantity ?? 4));
    const byteCnt = Math.ceil(qty / 8);
    const packed = new Array<number>(byteCnt).fill(0);
    const bitMap = funcCode === 1 ? vfd.coils : vfd.discrete;
    for (let i = 0; i < qty; i++) {
      const bit = bitMap?.get(address + i) ?? (funcCode === 2 && i % 2 === 0);
      values.push(bit ? 1 : 0);
      if (bit) packed[Math.floor(i / 8)] |= 1 << (i % 8);
    }
    rxBody = [slaveId, funcCode, byteCnt, ...packed];
  } else if (funcCode === 3 || funcCode === 4) {
    const qty = params.quantity ?? 1;
    if (vfd.singleWordOnly && qty > 1) {
      const rxFrame = withCrc([slaveId, funcCode | 0x80, 0x03]);
      return {
        ok: false,
        txFrame,
        rxFrame,
        exceptionCode: 0x03,
        latencyMs,
        error: `Исключение Modbus (FC 0x${(funcCode | 0x80).toString(16).toUpperCase()}, код 0x03): ${exceptionText(0x03)} (Single WORD режим снимка)`,
      };
    }
    if (vfd.exceptions) {
      const fcTag = funcCode === 4 ? '04' : '03';
      for (let i = 0; i < qty; i++) {
        const key = `${fcTag}:0x${((address + i) & 0xffff).toString(16).padStart(4, '0')}`;
        const exc = vfd.exceptions[key];
        if (exc !== undefined) {
          const rxFrame = withCrc([slaveId, funcCode | 0x80, exc]);
          return {
            ok: false,
            txFrame,
            rxFrame,
            exceptionCode: exc,
            latencyMs,
            error: `Исключение Modbus из снимка (FC 0x${(funcCode | 0x80).toString(16).toUpperCase()}, код 0x${exc.toString(16).toUpperCase().padStart(2, '0')}): ${exceptionText(exc)}`,
          };
        }
      }
    }
    if (strictMap) {
      for (let i = 0; i < qty; i++) {
        if (!vfd.registers.has(address + i)) {
          const rxFrame = withCrc([slaveId, funcCode | 0x80, 0x02]);
          return {
            ok: false,
            txFrame,
            rxFrame,
            exceptionCode: 0x02,
            latencyMs,
            error: `Исключение Modbus (FC 0x${(funcCode | 0x80).toString(16).toUpperCase()}, код 0x02): ${exceptionText(0x02)}`,
          };
        }
      }
    }
    rxBody = [slaveId, funcCode, qty * 2];
    for (let i = 0; i < qty; i++) {
      const regVal = vfd.registers.get(address + i) ?? 0;
      values.push(regVal);
      rxBody.push(...u16ToBytes(regVal));
    }
  } else if (funcCode === 5) {
    const val = params.singleValue ?? 0;
    const coilOn = val !== 0;
    if (!vfd.coils) vfd.coils = new Map<number, boolean>();
    vfd.coils.set(address, coilOn);
    if (vfd.livePhysics !== false) {
      const cmdAddrParsed = parseUint16(regMap.cmdAddr);
      if (cmdAddrParsed.ok && address === cmdAddrParsed.value) {
        vfd.running = coilOn && vfd.faultCode === 0;
      }
    }
    rxBody = [slaveId, 5, ...u16ToBytes(address), ...u16ToBytes(coilOn ? 0xff00 : 0x0000)];
    values = [coilOn ? 0xff00 : 0x0000];
  } else if (funcCode === 6) {
    const val = params.singleValue ?? 0;
    vfd.registers.set(address, val);

    if (vfd.livePhysics !== false) {
      const cmdAddrParsed = parseUint16(regMap.cmdAddr);
      const startParsed = parseUint16(regMap.cmdStartVal);
      const revParsed = parseUint16(regMap.cmdRevVal);
      const stopParsed = parseUint16(regMap.cmdStopVal);
      const coastParsed = parseUint16(regMap.cmdCoastVal);
      const resetParsed = parseUint16(regMap.cmdResetVal);
      const freqSetParsed = parseUint16(regMap.freqSetAddr);

      if (cmdAddrParsed.ok && address === cmdAddrParsed.value) {
        if (resetParsed.ok && val === resetParsed.value) {
          vfd.faultCode = 0;
        } else if (startParsed.ok && val === startParsed.value) {
          if (vfd.faultCode === 0) {
            vfd.direction = 'fwd';
            vfd.running = true;
          }
        } else if (revParsed.ok && val === revParsed.value) {
          if (vfd.faultCode === 0) {
            vfd.direction = 'rev';
            vfd.running = true;
          }
        } else if (stopParsed.ok && val === stopParsed.value) {
          vfd.running = false;
        } else if (coastParsed.ok && val === coastParsed.value) {
          vfd.running = false;
        }
      }
      if (freqSetParsed.ok && address === freqSetParsed.value) {
        vfd.setpointHz = val / (regMap.freqSetScale || 100);
      }
    }

    rxBody = [slaveId, 6, ...u16ToBytes(address), ...u16ToBytes(val)];
    values = [val];
  } else {
    const vals = params.multiValues ?? [];
    vals.forEach((v, idx) => {
      vfd.registers.set(address + idx, v);
    });
    rxBody = [slaveId, 16, ...u16ToBytes(address), ...u16ToBytes(vals.length)];
    values = vals;
  }

  const rxFrame = withCrc(rxBody);

  if (faultMode === 'crc') {
    const corrupted = [...rxFrame];
    corrupted[corrupted.length - 1] ^= 0xff;
    const expectedHex = bytesToHex(rxFrame.slice(-2));
    const gotHex = bytesToHex(corrupted.slice(-2));
    return {
      ok: false,
      txFrame,
      rxFrame: corrupted,
      latencyMs,
      error: `Ошибка контрольной суммы CRC (получено ${gotHex}, ожидалось ${expectedHex}): помехи на линии RS-485 или несовпадение четности/стоп-битов.`,
    };
  }

  return {
    ok: true,
    txFrame,
    rxFrame,
    values,
    latencyMs,
  };
}

// --- Декодирование и симуляция промышленных Modbus-датчиков (RS-485) ---

export function sensorDataTypeRegs(dt: SensorDataType): 1 | 2 {
  switch (dt) {
    case 'UINT32_ABCD':
    case 'UINT32_CDAB':
    case 'INT32_ABCD':
    case 'INT32_CDAB':
    case 'FLOAT32_ABCD':
    case 'FLOAT32_CDAB':
      return 2;
    default:
      return 1;
  }
}

function float32ToRegs(val: number, wordSwap: boolean): [number, number] {
  const buf = new ArrayBuffer(4);
  const dv = new DataView(buf);
  dv.setFloat32(0, val, false);
  const hi = dv.getUint16(0, false);
  const lo = dv.getUint16(2, false);
  return wordSwap ? [lo, hi] : [hi, lo];
}

function regsToFloat32(r0: number, r1: number, wordSwap: boolean): number {
  const buf = new ArrayBuffer(4);
  const dv = new DataView(buf);
  if (wordSwap) {
    dv.setUint16(0, r1 & 0xffff, false);
    dv.setUint16(2, r0 & 0xffff, false);
  } else {
    dv.setUint16(0, r0 & 0xffff, false);
    dv.setUint16(2, r1 & 0xffff, false);
  }
  return dv.getFloat32(0, false);
}

export function decodeSensorChannel(
  dt: SensorDataType,
  regs: number[],
  scale: number,
  multiplier = 1
): { value: number; rawValue: number; rawHex: string; rawDec: string } {
  const div = scale > 0 ? scale : 1;
  const mult = multiplier > 0 ? multiplier : 1;
  if (regs.length === 0) return { value: 0, rawValue: 0, rawHex: '—', rawDec: '—' };
  const hex4 = (v: number) => `0x${(v & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;

  if (regs.length === 1 || sensorDataTypeRegs(dt) === 1) {
    const r0 = regs[0] & 0xffff;
    if (dt === 'INT16') {
      const iv = r0 >= 0x8000 ? r0 - 0x10000 : r0;
      return { value: (iv * mult) / div, rawValue: iv, rawHex: hex4(r0), rawDec: String(iv) };
    }
    return { value: (r0 * mult) / div, rawValue: r0, rawHex: hex4(r0), rawDec: String(r0) };
  }

  const r0 = regs[0] & 0xffff;
  const r1 = regs[1] & 0xffff;
  const rawHex = `${hex4(r0)} ${hex4(r1)}`;
  const abcd = ((r0 << 16) | r1) >>> 0;
  const cdab = ((r1 << 16) | r0) >>> 0;
  const toI32 = (u: number) => (u >= 0x80000000 ? u - 0x100000000 : u);

  switch (dt) {
    case 'UINT32_ABCD':
      return { value: (abcd * mult) / div, rawValue: abcd, rawHex, rawDec: String(abcd) };
    case 'UINT32_CDAB':
      return { value: (cdab * mult) / div, rawValue: cdab, rawHex, rawDec: String(cdab) };
    case 'INT32_ABCD': {
      const iv = toI32(abcd);
      return { value: (iv * mult) / div, rawValue: iv, rawHex, rawDec: String(iv) };
    }
    case 'INT32_CDAB': {
      const iv = toI32(cdab);
      return { value: (iv * mult) / div, rawValue: iv, rawHex, rawDec: String(iv) };
    }
    case 'FLOAT32_ABCD': {
      const f = regsToFloat32(r0, r1, false);
      if (!Number.isFinite(f)) return { value: 0, rawValue: 0, rawHex, rawDec: 'NaN' };
      return { value: (f * mult) / div, rawValue: f, rawHex, rawDec: f.toFixed(4) };
    }
    case 'FLOAT32_CDAB': {
      const f = regsToFloat32(r0, r1, true);
      if (!Number.isFinite(f)) return { value: 0, rawValue: 0, rawHex, rawDec: 'NaN' };
      return { value: (f * mult) / div, rawValue: f, rawHex, rawDec: f.toFixed(4) };
    }
    default:
      return { value: (r0 * mult) / div, rawValue: r0, rawHex: hex4(r0), rawDec: String(r0) };
  }
}

export interface DecodedTwoRegs {
  rawHex: string;
  uint16_0: number;
  int16_0: number;
  uint32_abcd: number;
  uint32_cdab: number;
  int32_abcd: number;
  int32_cdab: number;
  float_abcd: string;
  float_cdab: string;
}

export function decodeTwoRegsAllFormats(r0Raw: number, r1Raw: number): DecodedTwoRegs {
  const r0 = r0Raw & 0xffff;
  const r1 = r1Raw & 0xffff;
  const hex4 = (v: number) => `0x${v.toString(16).toUpperCase().padStart(4, '0')}`;
  const abcd = ((r0 << 16) | r1) >>> 0;
  const cdab = ((r1 << 16) | r0) >>> 0;
  const toI32 = (u: number) => (u >= 0x80000000 ? u - 0x100000000 : u);
  const fAbcd = regsToFloat32(r0, r1, false);
  const fCdab = regsToFloat32(r0, r1, true);
  return {
    rawHex: `${hex4(r0)} ${hex4(r1)}`,
    uint16_0: r0,
    int16_0: r0 >= 0x8000 ? r0 - 0x10000 : r0,
    uint32_abcd: abcd,
    uint32_cdab: cdab,
    int32_abcd: toI32(abcd),
    int32_cdab: toI32(cdab),
    float_abcd: Number.isFinite(fAbcd) ? fAbcd.toFixed(4) : 'NaN',
    float_cdab: Number.isFinite(fCdab) ? fCdab.toFixed(4) : 'NaN',
  };
}

export interface VirtualSensorDevice {
  kind: BuiltInSensorPresetId;
  slaveId: number;
  idRegAddr: number;
  funcCode: 3 | 4;
  snapshotName?: string;
  snapshotHolding?: Map<number, number>;
  snapshotInput?: Map<number, number>;
}

export function createInitialVirtualSensors(): VirtualSensorDevice[] {
  return [
    { kind: 'pressure_lft2800', slaveId: 1, idRegAddr: 0x0005, funcCode: 3 },
    { kind: 'coriolis', slaveId: 1, idRegAddr: 0x0001, funcCode: 4 },
    { kind: 'temp_hum_xy', slaveId: 11, idRegAddr: 0x0101, funcCode: 4 },
    { kind: 'oven_mv110', slaveId: 12, idRegAddr: 0x0010, funcCode: 3 },
    { kind: 'sdm_meter', slaveId: 13, idRegAddr: 0x0014, funcCode: 4 },
  ];
}

function buildVirtualSensorRegs(dev: VirtualSensorDevice, tSec: number): Map<number, number> {
  const m = new Map<number, number>();
  if (dev.kind === 'pressure_lft2800') {
    // T2800/T3000/T3100 (LFT2800) Protocol V1.3
    const pressureKpa = 46.5 + Math.sin(tSec * 0.45) * 14.5 + Math.cos(tSec * 1.1) * 1.8;
    const tempC = 23.4 + Math.sin(tSec * 0.2) * 1.3;
    const [pHi, pLo] = float32ToRegs(pressureKpa, false);
    const [tHi, tLo] = float32ToRegs(tempC, false);
    m.set(0x0000, Math.round(pressureKpa * 100) & 0xffff);
    m.set(0x0001, Math.round(tempC * 10) & 0xffff);
    m.set(0x0004, 2); // 9600 bps
    m.set(0x0005, dev.slaveId);
    m.set(0x0007, 2); // 2 decimal places
    m.set(0x0008, 32); // 32 sampling points
    m.set(0x0009, 3); // kPa
    m.set(0x000a, pHi);
    m.set(0x000b, pLo);
    m.set(0x000c, tHi);
    m.set(0x000d, tLo);
    m.set(0x000e, 1); // High word first (ABCD)
    m.set(0x0010, 500);
    m.set(0x0011, 9500);
  } else if (dev.kind === 'coriolis') {
    // Кориолисовый массовый расходомер: живые значения для всех поддерживаемых карт регистров
    const massKgS = Math.max(0, 0.31 + Math.sin(tSec * 0.38) * 0.14 + Math.cos(tSec * 0.9) * 0.015);
    const massKgMin = massKgS * 60;
    const densityGCm3 = 1.0004 + Math.sin(tSec * 0.18) * 0.0025;
    const densityKgM3 = densityGCm3 * 1000;
    const tempC = 21.4 + Math.sin(tSec * 0.22) * 0.8;
    const volM3H = (massKgS * 3600) / densityKgM3;

    // 1. Sure / SMF (FT-01): 0x00A7..0x00AE Float32 ABCD
    const [sm0, sm1] = float32ToRegs(massKgS, false);
    const [sd0, sd1] = float32ToRegs(densityGCm3, false);
    const [st0, st1] = float32ToRegs(tempC, false);
    const [sv0, sv1] = float32ToRegs(volM3H, false);
    m.set(0x00a7, sm0);
    m.set(0x00a8, sm1);
    m.set(0x00a9, sd0);
    m.set(0x00aa, sd1);
    m.set(0x00ab, st0);
    m.set(0x00ac, st1);
    m.set(0x00ad, sv0);
    m.set(0x00ae, sv1);

    // 2. KROHNE OPTIMASS (MFC 300/400): 0x7530..0x7537 Float32 ABCD
    const [kd0, kd1] = float32ToRegs(densityKgM3, false);
    m.set(0x7530, sm0);
    m.set(0x7531, sm1);
    m.set(0x7532, kd0);
    m.set(0x7533, kd1);
    m.set(0x7534, st0);
    m.set(0x7535, st1);
    m.set(0x7536, sv0);
    m.set(0x7537, sv1);

    // 3. Emerson Micro Motion: 0x00F6..0x00FD Float32 ABCD
    const [mm0, mm1] = float32ToRegs(massKgMin, false);
    m.set(0x00f6, mm0);
    m.set(0x00f7, mm1);
    m.set(0x00f8, sd0);
    m.set(0x00f9, sd1);
    m.set(0x00fa, st0);
    m.set(0x00fb, st1);
    m.set(0x00fc, sv0);
    m.set(0x00fd, sv1);

    // 4. Endress+Hauser Promass: 0x07D6..0x07E5 Float32 ABCD
    m.set(0x07d6, mm0);
    m.set(0x07d7, mm1);
    m.set(0x07d8, sv0);
    m.set(0x07d9, sv1);
    m.set(0x07de, kd0);
    m.set(0x07df, kd1);
    m.set(0x07e4, st0);
    m.set(0x07e5, st1);

    // 5. ЭМИС-МАСС 260: 0x0000..0x0007 Float32 CDAB
    const [em0, em1] = float32ToRegs(massKgMin, true);
    const [ev0, ev1] = float32ToRegs(volM3H, true);
    const [ed0, ed1] = float32ToRegs(densityKgM3, true);
    const [et0, et1] = float32ToRegs(tempC, true);
    m.set(0x0000, em0);
    m.set(0x0001, em1);
    m.set(0x0002, ev0);
    m.set(0x0003, ev1);
    m.set(0x0004, ed0);
    m.set(0x0005, ed1);
    m.set(0x0006, et0);
    m.set(0x0007, et1);
  } else if (dev.kind === 'temp_hum_xy') {
    const tempC = 22.8 + Math.sin(tSec * 0.3) * 2.1;
    const humPct = 48.5 + Math.cos(tSec * 0.25) * 4.5;
    m.set(0x0000, 0x0001);
    m.set(0x0001, Math.round(tempC * 10) & 0xffff);
    m.set(0x0002, Math.round(humPct * 10) & 0xffff);
    m.set(dev.idRegAddr, dev.slaveId);
  } else if (dev.kind === 'oven_mv110') {
    const pBar = 6.25 + Math.sin(tSec * 0.4) * 1.8;
    const tC = 38.4 + Math.cos(tSec * 0.25) * 1.5;
    const [p0, p1] = float32ToRegs(pBar, true);
    const [t0, t1] = float32ToRegs(tC, true);
    const [c0, c1] = float32ToRegs(12.5, true);
    m.set(0x0000, 0x0000);
    m.set(0x0004, p0);
    m.set(0x0005, p1);
    m.set(0x000a, t0);
    m.set(0x000b, t1);
    m.set(0x0010, c0);
    m.set(0x0011, c1);
  } else {
    const volt = 229.4 + Math.sin(tSec * 0.5) * 2.6;
    const curr = 4.85 + Math.sin(tSec * 0.7) * 0.9;
    const pwr = volt * curr * 0.96;
    const hz = 50.0 + Math.sin(tSec * 0.9) * 0.04;
    const [v0, v1] = float32ToRegs(volt, false);
    const [i0, i1] = float32ToRegs(curr, false);
    const [w0, w1] = float32ToRegs(pwr, false);
    const [f0, f1] = float32ToRegs(hz, false);
    m.set(0x0000, v0);
    m.set(0x0001, v1);
    m.set(0x0006, i0);
    m.set(0x0007, i1);
    m.set(0x000c, w0);
    m.set(0x000d, w1);
    m.set(0x0046, f0);
    m.set(0x0047, f1);
  }
  return m;
}

export function simulateSensorExchange(params: {
  slaveId: number;
  funcCode: 3 | 4 | 6;
  address: number;
  quantity?: number;
  singleValue?: number;
  faultMode: FaultMode;
  timeoutMs: number;
  sensors: VirtualSensorDevice[];
  preferredKind?: SensorPresetId;
}): SimExchangeResult {
  const { slaveId, funcCode, address, faultMode, timeoutMs, sensors, preferredKind } = params;
  const qty = params.quantity ?? 1;
  const txBody =
    funcCode === 6
      ? [slaveId, 6, ...u16ToBytes(address), ...u16ToBytes(params.singleValue ?? 0)]
      : [slaveId, funcCode, ...u16ToBytes(address), ...u16ToBytes(qty)];
  const txFrame = withCrc(txBody);

  // Широковещательный сброс адреса LFT2800 (00 06 00 05 00 01 59 DA): без ответа от устройства
  if (slaveId === 0 && funcCode === 6 && address === 0x0005) {
    const val = params.singleValue ?? 1;
    const lft = sensors.find((s) => s.kind === 'pressure_lft2800');
    if (lft && val >= 1 && val <= 247) {
      lft.slaveId = val;
    }
    return {
      ok: true,
      txFrame,
      values: [val],
      latencyMs: 18,
    };
  }

  // Подбор виртуального датчика с учётом выбранного типа (если LFT2800 и Кориолис оба на ID=1)
  const matchingById = sensors.filter((s) => s.slaveId === slaveId);
  let dev: VirtualSensorDevice | undefined;
  if (matchingById.length > 0) {
    if (preferredKind && preferredKind !== 'custom') {
      dev = matchingById.find((s) => s.kind === preferredKind);
    }
    if (!dev && (funcCode === 3 || funcCode === 4)) {
      dev = matchingById.find((s) => s.funcCode === funcCode);
    }
    if (!dev) {
      dev = matchingById[0];
    }
  }

  if (faultMode === 'timeout' || !dev) {
    return {
      ok: false,
      txFrame,
      latencyMs: timeoutMs,
      error: `Таймаут ответа (${timeoutMs} мс): датчик Slave ID=${slaveId} не ответил. Попробуйте «Быстрый поиск датчика».`,
    };
  }

  const latencyMs = 11 + Math.floor(Math.random() * 14);
  if (faultMode === 'exception_addr') {
    const rxFrame = withCrc([slaveId, funcCode | 0x80, 0x02]);
    return {
      ok: false,
      txFrame,
      rxFrame,
      exceptionCode: 0x02,
      latencyMs,
      error: `Исключение Modbus (FC 0x${(funcCode | 0x80).toString(16).toUpperCase()}, код 0x02): ${exceptionText(0x02)}`,
    };
  }

  if (funcCode === 6) {
    const val = params.singleValue ?? 0;
    if (dev.snapshotHolding) {
      dev.snapshotHolding.set(address, val & 0xffff);
    }
    if (address === dev.idRegAddr && val >= 1 && val <= 247) {
      dev.slaveId = val;
    }
    const rxFrame = withCrc([slaveId, 6, ...u16ToBytes(address), ...u16ToBytes(val)]);
    if (faultMode === 'crc') {
      const bad = [...rxFrame];
      bad[bad.length - 1] ^= 0xff;
      return { ok: false, txFrame, rxFrame: bad, latencyMs, error: 'Ошибка контрольной суммы CRC на линии RS-485.' };
    }
    return { ok: true, txFrame, rxFrame, values: [val], latencyMs };
  }

  // Если загружен JSON-снимок датчика — отдаём реальные регистры снимка (FC03 / FC04)
  if (dev.snapshotHolding || dev.snapshotInput) {
    const bank = funcCode === 4 ? dev.snapshotInput ?? dev.snapshotHolding : dev.snapshotHolding ?? dev.snapshotInput;
    const values: number[] = [];
    const rxBody: number[] = [slaveId, funcCode, qty * 2];
    for (let i = 0; i < qty; i++) {
      const v = bank?.get(address + i) ?? 0;
      values.push(v);
      rxBody.push(...u16ToBytes(v));
    }
    const rxFrame = withCrc(rxBody);
    return { ok: true, txFrame, rxFrame, values, latencyMs };
  }

  // Кориолис в симуляторе поддерживает и FC 04 (Sure/KROHNE/ЭМИС), и FC 03 (Micro Motion/Promass)
  if (dev.kind !== 'coriolis' && funcCode !== dev.funcCode) {
    const rxFrame = withCrc([slaveId, funcCode | 0x80, 0x01]);
    return {
      ok: false,
      txFrame,
      rxFrame,
      exceptionCode: 0x01,
      latencyMs,
      error: `Исключение Modbus (код 0x01): датчик ID=${slaveId} использует FC 0${dev.funcCode}.`,
    };
  }

  const regs = buildVirtualSensorRegs(dev, Date.now() / 1000);
  const values: number[] = [];
  const rxBody: number[] = [slaveId, funcCode, qty * 2];
  for (let i = 0; i < qty; i++) {
    const v = regs.get(address + i) ?? 0;
    values.push(v);
    rxBody.push(...u16ToBytes(v));
  }
  const rxFrame = withCrc(rxBody);

  if (faultMode === 'crc') {
    const bad = [...rxFrame];
    bad[bad.length - 1] ^= 0xff;
    return { ok: false, txFrame, rxFrame: bad, latencyMs, error: 'Ошибка контрольной суммы CRC на линии RS-485.' };
  }

  return { ok: true, txFrame, rxFrame, values, latencyMs };
}

// --- Симуляция модулей ввода-вывода Modbus (Ebyte M31 / ОВЕН МК110 / МУ110 / МВ110) ---

export interface VirtualIoModuleState {
  slaveId: number;
  doStates: boolean[];
  diStates: boolean[];
  aiBaseRaw: number[];
}

export function createInitialVirtualIoModule(slaveId = 1): VirtualIoModuleState {
  return {
    slaveId,
    doStates: [true, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false],
    diStates: [true, false, true, false, false, false, false, false, false, false, false, false, false, false, false, false],
    aiBaseRaw: [12450, 8320, 16180, 4560, 10200, 14800, 6100, 18400],
  };
}

export interface SimIoPollResult {
  ok: boolean;
  di: boolean[];
  do: boolean[];
  aiRaw: number[];
  aiValues: number[];
  latencyMs: number;
  logs: Array<{ kind: 'TX' | 'RX' | 'INFO' | 'ERR'; text: string }>;
  error?: string;
}

export function simulateIoPoll(params: {
  io: VirtualIoModuleState;
  slaveId: number;
  doStart: number;
  doCount: number;
  diStart: number;
  diCount: number;
  aiStart: number;
  aiCount: number;
  aiFunc: '03' | '04';
  aiFormat: 'UINT16' | 'INT16' | 'FLOAT32_ABCD' | 'FLOAT32_CDAB';
  faultMode: FaultMode;
  timeoutMs: number;
}): SimIoPollResult {
  const { io, slaveId, doStart, doCount, diStart, diCount, aiStart, aiCount, aiFunc, aiFormat, faultMode, timeoutMs } = params;
  const logs: Array<{ kind: 'TX' | 'RX' | 'INFO' | 'ERR'; text: string }> = [];

  if (faultMode === 'timeout') {
    const tx = withCrc([slaveId, 0x01, ...u16ToBytes(doStart), ...u16ToBytes(Math.max(1, doCount))]);
    logs.push({ kind: 'TX', text: bytesToHex(tx) });
    logs.push({ kind: 'ERR', text: `I/O опрос ID=${slaveId}: Таймаут (${timeoutMs} мс)` });
    return { ok: false, di: [], do: [], aiRaw: [], aiValues: [], latencyMs: timeoutMs, logs, error: `Таймаут ответа (${timeoutMs} мс)` };
  }

  const latencyMs = 3 + Math.floor(Math.random() * 6);
  const diOut: boolean[] = [];
  const doOut: boolean[] = [];
  const aiRaw: number[] = [];
  const aiValues: number[] = [];

  if (doCount > 0) {
    const tx = withCrc([slaveId, 0x01, ...u16ToBytes(doStart), ...u16ToBytes(doCount)]);
    const byteCnt = Math.ceil(doCount / 8);
    const packed = new Array<number>(byteCnt).fill(0);
    for (let i = 0; i < doCount; i++) {
      const on = Boolean(io.doStates[i]);
      doOut.push(on);
      if (on) packed[Math.floor(i / 8)] |= 1 << (i % 8);
    }
    const rx = withCrc([slaveId, 0x01, byteCnt, ...packed]);
    logs.push({ kind: 'TX', text: bytesToHex(tx) });
    logs.push({ kind: 'RX', text: bytesToHex(rx) });
  }

  if (diCount > 0) {
    const tx = withCrc([slaveId, 0x02, ...u16ToBytes(diStart), ...u16ToBytes(diCount)]);
    const byteCnt = Math.ceil(diCount / 8);
    const packed = new Array<number>(byteCnt).fill(0);
    for (let i = 0; i < diCount; i++) {
      const on = Boolean(io.diStates[i]);
      diOut.push(on);
      if (on) packed[Math.floor(i / 8)] |= 1 << (i % 8);
    }
    const rx = withCrc([slaveId, 0x02, byteCnt, ...packed]);
    logs.push({ kind: 'TX', text: bytesToHex(tx) });
    logs.push({ kind: 'RX', text: bytesToHex(rx) });
  }

  if (aiCount > 0) {
    const fc = aiFunc === '03' ? 0x03 : 0x04;
    const isFloat = aiFormat === 'FLOAT32_ABCD' || aiFormat === 'FLOAT32_CDAB';
    const qty = isFloat ? aiCount * 2 : aiCount;
    const tx = withCrc([slaveId, fc, ...u16ToBytes(aiStart), ...u16ToBytes(qty)]);
    const rxBody: number[] = [slaveId, fc, qty * 2];
    const tSec = Date.now() / 1000;

    for (let ch = 0; ch < aiCount; ch++) {
      const base = io.aiBaseRaw[ch] ?? 9500;
      const doBoost = io.doStates[ch] ? 1650 : 0;
      const liveRaw = Math.max(0, Math.min(20000, Math.round(base + doBoost + Math.sin(tSec * 0.85 + ch * 1.4) * 520)));
      if (isFloat) {
        const eng = liveRaw / 1000;
        const [r0, r1] = float32ToRegs(eng, aiFormat === 'FLOAT32_CDAB');
        rxBody.push(...u16ToBytes(r0), ...u16ToBytes(r1));
        aiRaw.push(r0);
        aiValues.push(eng);
      } else {
        rxBody.push(...u16ToBytes(liveRaw));
        aiRaw.push(liveRaw);
        aiValues.push(aiFormat === 'INT16' && liveRaw >= 0x8000 ? liveRaw - 0x10000 : liveRaw);
      }
    }
    const rx = withCrc(rxBody);
    logs.push({ kind: 'TX', text: bytesToHex(tx) });
    logs.push({ kind: 'RX', text: bytesToHex(rx) });
  }

  return { ok: true, di: diOut, do: doOut, aiRaw, aiValues, latencyMs, logs };
}

export function simulateIoWriteCoil(params: {
  io: VirtualIoModuleState;
  slaveId: number;
  startAddr: number;
  index: number;
  state: boolean;
  faultMode: FaultMode;
  timeoutMs: number;
}): { ok: boolean; latencyMs: number; logs: Array<{ kind: 'TX' | 'RX' | 'INFO' | 'ERR'; text: string }>; error?: string } {
  const { io, slaveId, startAddr, index, state, faultMode, timeoutMs } = params;
  const addr = (startAddr + index) & 0xffff;
  const val = state ? 0xff00 : 0x0000;
  const tx = withCrc([slaveId, 0x05, ...u16ToBytes(addr), ...u16ToBytes(val)]);
  if (faultMode === 'timeout') {
    return {
      ok: false,
      latencyMs: timeoutMs,
      logs: [
        { kind: 'TX', text: bytesToHex(tx) },
        { kind: 'ERR', text: `I/O DO_${index + 1} (FC05): Таймаут (${timeoutMs} мс)` },
      ],
      error: `Таймаут ответа (${timeoutMs} мс)`,
    };
  }
  io.doStates[index] = state;
  const rx = withCrc([slaveId, 0x05, ...u16ToBytes(addr), ...u16ToBytes(val)]);
  const latencyMs = 2 + Math.floor(Math.random() * 4);
  return {
    ok: true,
    latencyMs,
    logs: [
      { kind: 'TX', text: bytesToHex(tx) },
      { kind: 'RX', text: bytesToHex(rx) },
      {
        kind: 'INFO',
        text: `I/O DO_${index + 1} [ID ${slaveId}, 0x${addr.toString(16).toUpperCase().padStart(4, '0')}] → ${state ? 'ВКЛ (0xFF00)' : 'ВЫКЛ (0x0000)'} (${latencyMs} мс)`,
      },
    ],
  };
}

export function simulateIoWriteAllCoils(params: {
  io: VirtualIoModuleState;
  slaveId: number;
  startAddr: number;
  states: boolean[];
  faultMode: FaultMode;
  timeoutMs: number;
}): { ok: boolean; latencyMs: number; logs: Array<{ kind: 'TX' | 'RX' | 'INFO' | 'ERR'; text: string }>; error?: string } {
  const { io, slaveId, startAddr, states, faultMode, timeoutMs } = params;
  const byteCnt = Math.ceil(states.length / 8);
  const packed = new Array<number>(byteCnt).fill(0);
  states.forEach((on, i) => {
    if (on) packed[Math.floor(i / 8)] |= 1 << (i % 8);
  });
  const tx = withCrc([slaveId, 0x0f, ...u16ToBytes(startAddr), ...u16ToBytes(states.length), byteCnt, ...packed]);
  if (faultMode === 'timeout') {
    return {
      ok: false,
      latencyMs: timeoutMs,
      logs: [
        { kind: 'TX', text: bytesToHex(tx) },
        { kind: 'ERR', text: `I/O FC 15 (Write Multiple Coils): Таймаут (${timeoutMs} мс)` },
      ],
      error: `Таймаут ответа (${timeoutMs} мс)`,
    };
  }
  states.forEach((on, i) => {
    io.doStates[i] = on;
  });
  const rx = withCrc([slaveId, 0x0f, ...u16ToBytes(startAddr), ...u16ToBytes(states.length)]);
  const latencyMs = 3 + Math.floor(Math.random() * 5);
  return {
    ok: true,
    latencyMs,
    logs: [
      { kind: 'TX', text: bytesToHex(tx) },
      { kind: 'RX', text: bytesToHex(rx) },
      { kind: 'INFO', text: `I/O FC 15: записано ${states.length} реле DO [ID ${slaveId}] (${latencyMs} мс)` },
    ],
  };
}

