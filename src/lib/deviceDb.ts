import {
  RegisterMap,
  SensorChannel,
  VirtualSensorDevice,
  parseUint16,
} from './modbusSim';

export interface FingerprintProbe {
  funcCode: '03' | '04';
  addr: string;
  qty: number;
  matchMode: 'ok' | 'exact' | 'range';
  expectedVal?: number;
  minVal?: number;
  maxVal?: number;
}

export type SensorCategoryId =
  | 'pressure'
  | 'level'
  | 'temp'
  | 'humidity'
  | 'flow'
  | 'power'
  | 'io_module'
  | 'gas_chem'
  | 'weight_vib'
  | 'other';

export const SENSOR_CATEGORY_OPTIONS: Array<{ value: SensorCategoryId; label: string; shortLabel: string }> = [
  { value: 'pressure', label: 'Давление', shortLabel: 'Давление' },
  { value: 'level', label: 'Уровень (уровнемер)', shortLabel: 'Уровень' },
  { value: 'temp', label: 'Температура / PT-100 / Термопара', shortLabel: 'Температура / PT-100' },
  { value: 'humidity', label: 'Влажность / Климат', shortLabel: 'Влажность' },
  { value: 'flow', label: 'Расходомер', shortLabel: 'Расходомер' },
  { value: 'power', label: 'Электросчётчик / Анализ сети', shortLabel: 'Электросчётчик' },
  { value: 'io_module', label: 'Модуль входов / выходов (ОВЕН и др.)', shortLabel: 'Модуль входов' },
  { value: 'gas_chem', label: 'Газ / Качество среды (pH, O₂, CO₂)', shortLabel: 'Газ / Среда' },
  { value: 'weight_vib', label: 'Вес / Тензодатчик / Вибрация', shortLabel: 'Вес / Вибрация' },
  { value: 'other', label: 'Другой датчик (указать вручную...)', shortLabel: 'Другой датчик' },
];

export interface CustomSensorProfile {
  id: string;
  brand: string;
  model: string;
  category: SensorCategoryId;
  customCategory?: string;
  note: string;
  defaultBaud: number;
  defaultParity: 'N' | 'E' | 'O';
  defaultSlaveId: number;
  gaugeMax: number;
  idRegAddr: string;
  channels: SensorChannel[];
  fingerprint?: FingerprintProbe[];
  createdAt: string;
  updatedAt: string;
}

export interface CustomVfdProfile {
  id: string;
  brand: string;
  model: string;
  note: string;
  defaultBaud: number;
  defaultParity: 'N' | 'E' | 'O';
  defaultSlaveId: number;
  maxFreqHz: number;
  registers: RegisterMap;
  fingerprint?: FingerprintProbe[];
  createdAt: string;
  updatedAt: string;
}

export interface DeviceDatabase {
  version: number;
  sensors: CustomSensorProfile[];
  vfds: CustomVfdProfile[];
}

const DB_STORAGE_KEY = 'modbus_lab_devices_db_v1';

export function formatDeviceLabel(item: { brand?: string; model?: string; id?: string } | null | undefined): string {
  if (!item) return '';
  return [item.brand, item.model].filter(Boolean).join(' ').trim() || item.id || '';
}

export function formatSensorCategoryLabel(
  item: { category?: string; customCategory?: string } | null | undefined
): string {
  if (!item) return '';
  if (item.category === 'other') {
    const custom = (item.customCategory || '').trim();
    return custom || 'Другой датчик';
  }
  const found = SENSOR_CATEGORY_OPTIONS.find((opt) => opt.value === item.category);
  return found ? found.shortLabel : (item.customCategory || '').trim() || 'Датчик';
}

export function getSavedCustomCategories(sensors: CustomSensorProfile[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of sensors) {
    const val = (s.customCategory || '').trim();
    if (!val) continue;
    const key = val.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(val);
  }
  return out;
}

export function loadDeviceDb(): DeviceDatabase {
  try {
    const raw = localStorage.getItem(DB_STORAGE_KEY);
    if (!raw) return { version: 1, sensors: [], vfds: [] };
    const parsed = JSON.parse(raw) as Partial<DeviceDatabase>;
    return {
      version: parsed.version || 1,
      sensors: Array.isArray(parsed.sensors) ? parsed.sensors : [],
      vfds: Array.isArray(parsed.vfds) ? parsed.vfds : [],
    };
  } catch {
    return { version: 1, sensors: [], vfds: [] };
  }
}

export function saveDeviceDb(db: DeviceDatabase): void {
  try {
    localStorage.setItem(DB_STORAGE_KEY, JSON.stringify({ ...db, version: 1 }));
  } catch {
    // ignore quota errors
  }
}

export function upsertSensorInDb(db: DeviceDatabase, item: Omit<CustomSensorProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): { db: DeviceDatabase; saved: CustomSensorProfile } {
  const now = new Date().toISOString();
  const existing = item.id ? db.sensors.find((s) => s.id === item.id) : undefined;
  const saved: CustomSensorProfile = {
    ...item,
    id: existing?.id || `usr_s_${Date.now()}`,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  const sensors = existing
    ? db.sensors.map((s) => (s.id === saved.id ? saved : s))
    : [...db.sensors, saved];
  const nextDb: DeviceDatabase = { ...db, version: 1, sensors };
  saveDeviceDb(nextDb);
  return { db: nextDb, saved };
}

export function deleteSensorFromDb(db: DeviceDatabase, id: string): DeviceDatabase {
  const nextDb: DeviceDatabase = {
    ...db,
    sensors: db.sensors.filter((s) => s.id !== id),
  };
  saveDeviceDb(nextDb);
  return nextDb;
}

export function upsertVfdInDb(db: DeviceDatabase, item: Omit<CustomVfdProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): { db: DeviceDatabase; saved: CustomVfdProfile } {
  const now = new Date().toISOString();
  const existing = item.id ? db.vfds.find((v) => v.id === item.id) : undefined;
  const saved: CustomVfdProfile = {
    ...item,
    id: existing?.id || `usr_v_${Date.now()}`,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  const vfds = existing
    ? db.vfds.map((v) => (v.id === saved.id ? saved : v))
    : [...db.vfds, saved];
  const nextDb: DeviceDatabase = { ...db, version: 1, vfds };
  saveDeviceDb(nextDb);
  return { db: nextDb, saved };
}

export function deleteVfdFromDb(db: DeviceDatabase, id: string): DeviceDatabase {
  const nextDb: DeviceDatabase = {
    ...db,
    vfds: db.vfds.filter((v) => v.id !== id),
  };
  saveDeviceDb(nextDb);
  return nextDb;
}

export function mergeImportedDb(
  current: DeviceDatabase,
  incoming: Partial<DeviceDatabase>
): { db: DeviceDatabase; addedSensors: number; addedVfds: number } {
  const sensors = [...current.sensors];
  const vfds = [...current.vfds];
  let addedSensors = 0;
  let addedVfds = 0;

  for (const s of incoming.sensors ?? []) {
    if (!s || (!s.brand && !s.model)) continue;
    const id = s.id || `usr_s_${Date.now()}_${addedSensors}`;
    const idx = sensors.findIndex((x) => x.id === id);
    if (idx >= 0) {
      sensors[idx] = { ...s, id };
    } else {
      sensors.push({ ...s, id });
      addedSensors++;
    }
  }
  for (const v of incoming.vfds ?? []) {
    if (!v || (!v.brand && !v.model)) continue;
    const id = v.id || `usr_v_${Date.now()}_${addedVfds}`;
    const idx = vfds.findIndex((x) => x.id === id);
    if (idx >= 0) {
      vfds[idx] = { ...v, id };
    } else {
      vfds.push({ ...v, id });
      addedVfds++;
    }
  }

  const nextDb: DeviceDatabase = { version: 1, sensors, vfds };
  saveDeviceDb(nextDb);
  return { db: nextDb, addedSensors, addedVfds };
}

export interface RecognitionMatch {
  kind: 'sensor' | 'vfd';
  profileId: string;
  name: string;
  confidence: number;
  idSource: 'FC43' | 'FC17' | 'База';
  deviceVendor?: string;
  deviceProduct?: string;
}

export function recognizeSimulatedSensor(
  slaveId: number,
  fc: '03' | '04',
  sensors: VirtualSensorDevice[],
  customSensors: CustomSensorProfile[]
): RecognitionMatch | null {
  // Проверяем совпадение с пользовательской базой по ID/функциям/каналам
  for (const cs of customSensors) {
    const enabledCh = cs.channels.filter((c) => c.enabled);
    const sameFc = enabledCh.some((c) => c.funcCode === fc);
    if (cs.defaultSlaveId === slaveId && sameFc) {
      const cat = formatSensorCategoryLabel(cs);
      return {
        kind: 'sensor',
        profileId: cs.id,
        name: `★ ${formatDeviceLabel(cs)}${cat ? ` (${cat})` : ''}`,
        confidence: cs.fingerprint && cs.fingerprint.length > 0 ? 96 : 89,
        idSource: 'База',
      };
    }
  }

  const matches = sensors.filter((s) => s.slaveId === slaveId);
  const dev =
    matches.find((m) => (fc === '04' ? m.kind === 'coriolis' || m.kind === 'temp_hum_xy' || m.kind === 'sdm_meter' : m.kind === 'pressure_lft2800' || m.kind === 'oven_mv110')) ||
    matches[0];
  if (!dev) return null;

  switch (dev.kind) {
    case 'pressure_lft2800':
      return {
        kind: 'sensor',
        profileId: 'pressure_lft2800',
        name: 'Датчик давления LFT2800',
        confidence: 95,
        idSource: 'База',
      };
    case 'coriolis':
      return {
        kind: 'sensor',
        profileId: 'coriolis:sure_smf',
        name: 'Кориолис Sure / SMF',
        confidence: 96,
        idSource: 'FC43',
        deviceVendor: 'SURE',
        deviceProduct: 'SMF-FT01',
      };
    case 'temp_hum_xy':
      return {
        kind: 'sensor',
        profileId: 'temp_hum_xy',
        name: 'Датчик темп./влажн. XY-MD02',
        confidence: 88,
        idSource: 'База',
      };
    case 'oven_mv110':
      return {
        kind: 'sensor',
        profileId: 'oven_mv110',
        name: 'ОВЕН МВ110 (Float32 CDAB)',
        confidence: 92,
        idSource: 'FC17',
        deviceVendor: 'ОВЕН',
        deviceProduct: 'МВ110-8А',
      };
    case 'sdm_meter':
      return {
        kind: 'sensor',
        profileId: 'sdm_meter',
        name: 'Счётчик / Анализатор SDM',
        confidence: 95,
        idSource: 'База',
      };
    default:
      return null;
  }
}

export function recognizeSimulatedVfd(
  slaveId: number,
  activeProfile: string,
  customVfds: CustomVfdProfile[]
): RecognitionMatch {
  const custom = customVfds.find((v) => v.id === activeProfile || v.defaultSlaveId === slaveId);
  if (custom) {
    return {
      kind: 'vfd',
      profileId: custom.id,
      name: `★ ${formatDeviceLabel(custom)}`,
      confidence: custom.fingerprint && custom.fingerprint.length > 0 ? 97 : 90,
      idSource: 'База',
    };
  }
  if (activeProfile === 'delta_vfd') {
    return {
      kind: 'vfd',
      profileId: 'delta_vfd',
      name: 'ЧРП Delta VFD-M / E / MS300',
      confidence: 94,
      idSource: 'FC43',
      deviceVendor: 'Delta Electronics',
      deviceProduct: 'VFD-MS300',
    };
  }
  if (activeProfile === 'vesper_e2') {
    return {
      kind: 'vfd',
      profileId: 'vesper_e2',
      name: 'ЧРП Веспер E2-8300 / EI-7011',
      confidence: 90,
      idSource: 'База',
    };
  }
  return {
    kind: 'vfd',
    profileId: 'oni_a650',
    name: 'ЧРП ONI A650 / A400',
    confidence: 96,
    idSource: 'FC43',
    deviceVendor: 'ONI',
    deviceProduct: 'A650',
  };
}

export function buildFingerprintFromChannels(channels: SensorChannel[], sigFc: '03' | '04', sigAddr: string, sigValRaw: string): FingerprintProbe[] {
  const probes: FingerprintProbe[] = channels
    .filter((c) => c.enabled)
    .slice(0, 4)
    .map((c) => ({
      funcCode: c.funcCode,
      addr: c.addr,
      qty: c.dataType.startsWith('FLOAT32') || c.dataType.startsWith('UINT32') || c.dataType.startsWith('INT32') ? 2 : 1,
      matchMode: 'ok' as const,
    }));
  if (sigAddr.trim()) {
    const parsedVal = parseUint16(sigValRaw);
    probes.push({
      funcCode: sigFc,
      addr: sigAddr.trim(),
      qty: 1,
      matchMode: parsedVal.ok ? 'exact' : 'ok',
      expectedVal: parsedVal.ok ? parsedVal.value : undefined,
    });
  }
  return probes;
}
