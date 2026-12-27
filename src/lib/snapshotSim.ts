import {
  AppConfig,
  RegisterMap,
  VFD_PROFILES,
  VirtualSensorDevice,
  VirtualVfdState,
  parseUint16,
} from './modbusSim';

export interface DeviceSnapshot {
  format: 'modbus-vfd-lab-snapshot';
  version: 1;
  id: string;
  name: string;
  note?: string;
  capturedAt: string;
  slaveId: number;
  baudRate: number;
  parity: 'N' | 'E' | 'O';
  kind: 'vfd' | 'sensor' | 'io';
  profile: string;
  livePhysics: boolean;
  singleWordOnly: boolean;
  maxFreqHz: number;
  deviceVendor?: string;
  deviceProduct?: string;
  deviceRevision?: string;
  registers: RegisterMap;
  holding: Record<string, number>;
  input?: Record<string, number>;
  coils?: Record<string, boolean>;
  discrete?: Record<string, boolean>;
  exceptions?: Record<string, number>;
}

const SNAPSHOTS_STORAGE_KEY = 'modbus_vfd_lab_snapshots_v1';

export function hexAddr4(addr: number): string {
  return '0x' + (addr & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}

export function buildOniA650Snapshot(slaveId = 5): DeviceSnapshot {
  const sid = Math.max(1, Math.min(247, Math.round(slaveId) || 5));
  const regs = { ...VFD_PROFILES.oni_a650.registers };
  return {
    format: 'modbus-vfd-lab-snapshot',
    version: 1,
    id: `oni_a650_id${sid}`,
    name: `ONI A650 (Снимок ID ${sid})`,
    note: 'Реальные регистры ONI A650: 0x2000/0x2001/0x2100/0x3000, Single WORD (qty=1)',
    capturedAt: new Date().toISOString(),
    slaveId: sid,
    baudRate: 9600,
    parity: 'N',
    kind: 'vfd',
    profile: 'oni_a650',
    livePhysics: true,
    singleWordOnly: true,
    maxFreqHz: 50,
    deviceVendor: 'ONI',
    deviceProduct: 'A650',
    deviceRevision: '1.0',
    registers: regs,
    holding: {
      '0x0000': 1,
      '0x0001': 2,
      '0x0002': 9,
      '0x0003': 5000,
      '0x0004': 5000,
      '0x0007': 1,
      '0x0008': 100,
      '0x0009': 100,
      '0x000B': 80,
      '0x0010': 5000,
      '0x0100': 0,
      '0x0101': 50,
      '0x0201': 40,
      '0x0202': 5000,
      '0x0203': 1450,
      '0x0204': 380,
      '0x0205': 88,
      '0x0E00': sid,
      '0x0E01': 3,
      '0x2000': 0x0005,
      '0x2001': 2500,
      '0x2100': 0x0003,
      '0x2101': 0x0000,
      '0x3000': 0,
      '0x3001': 2500,
      '0x3002': 5380,
      '0x3003': 0,
      '0x3004': 0,
      '0x3005': 0,
      '0x3006': 0,
      '0x3007': 385,
      '0x3008': 0x0003,
    },
  };
}

export function buildLft2800Snapshot(slaveId = 10): DeviceSnapshot {
  const sid = Math.max(1, Math.min(247, Math.round(slaveId) || 10));
  return {
    format: 'modbus-vfd-lab-snapshot',
    version: 1,
    id: `lft2800_id${sid}`,
    name: `Датчик Lefoo LFT2800 (Снимок ID ${sid})`,
    note: 'Давление + Температура (FC03)',
    capturedAt: new Date().toISOString(),
    slaveId: sid,
    baudRate: 9600,
    parity: 'N',
    kind: 'sensor',
    profile: 'pressure_lft2800',
    livePhysics: false,
    singleWordOnly: false,
    maxFreqHz: 50,
    deviceVendor: 'Lefoo',
    deviceProduct: 'LFT2800',
    deviceRevision: '2.1',
    registers: { ...VFD_PROFILES.oni_a650.registers },
    holding: {
      '0x0000': 251,
      '0x0001': 1,
      '0x0002': 642,
      '0x0003': 2,
      '0x0004': 1000,
      '0x0005': sid,
      '0x0006': 96,
      '0x000A': 242,
      '0x0010': 2026,
      '0x0011': 1042,
    },
    input: {
      '0x0000': 642,
      '0x0001': 242,
    },
  };
}

export function buildEbyteM31Snapshot(slaveId = 1): DeviceSnapshot {
  const sid = Math.max(1, Math.min(247, Math.round(slaveId) || 1));
  return {
    format: 'modbus-vfd-lab-snapshot',
    version: 1,
    id: `ebyte_m31_id${sid}`,
    name: `Ebyte M31-AAAX4440G (4DI/4DO/4AI, ID ${sid})`,
    note: 'DO=FC01/05/15 (0x0000..0x0003), DI=FC02 (0x0000..0x0003), AI=FC04 (0x0000..0x0003)',
    capturedAt: new Date().toISOString(),
    slaveId: sid,
    baudRate: 9600,
    parity: 'N',
    kind: 'io',
    profile: 'ebyte_m31',
    livePhysics: true,
    singleWordOnly: false,
    maxFreqHz: 50,
    deviceVendor: 'Ebyte',
    deviceProduct: 'M31-AAAX4440G-L',
    deviceRevision: '1.4',
    registers: { ...VFD_PROFILES.oni_a650.registers },
    holding: { '0x0000': 0, '0x0001': 0, '0x0002': 0, '0x0003': 0 },
    input: { '0x0000': 12450, '0x0001': 8320, '0x0002': 16180, '0x0003': 4560 },
    coils: { '0x0000': true, '0x0001': false, '0x0002': false, '0x0003': false },
    discrete: { '0x0000': true, '0x0001': false, '0x0002': true, '0x0003': false },
  };
}

export function buildWarehouseDemoSnapshots(): DeviceSnapshot[] {
  const s1 = buildEbyteM31Snapshot(1);
  const s2 = buildOniA650Snapshot(2);
  s2.name = 'ONI A650 — Склад №2 (LS Electric)';
  const s3 = buildOniA650Snapshot(3);
  s3.name = 'ONI A650 — Склад №3 (LS Electric)';
  const s4 = buildOniA650Snapshot(4);
  s4.name = 'ONI A650 — Склад №4 (LS Electric)';
  const s10 = buildLft2800Snapshot(10);
  s10.name = 'Датчик давления LFT2800 (Склад)';
  return [s1, s2, s3, s4, s10];
}

export function loadSavedSnapshots(): DeviceSnapshot[] {
  try {
    const raw = localStorage.getItem(SNAPSHOTS_STORAGE_KEY);
    if (!raw) return [buildOniA650Snapshot(5), buildLft2800Snapshot(10)];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter(
        (s): s is DeviceSnapshot =>
          s && typeof s === 'object' && typeof s.slaveId === 'number' && typeof s.holding === 'object'
      );
    }
    return [buildOniA650Snapshot(5), buildLft2800Snapshot(10)];
  } catch {
    return [buildOniA650Snapshot(5), buildLft2800Snapshot(10)];
  }
}

export function saveSnapshotsToStorage(list: DeviceSnapshot[]): void {
  try {
    localStorage.setItem(SNAPSHOTS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

export function normalizeImportedSnapshot(raw: Partial<DeviceSnapshot>): DeviceSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const sid = Math.max(1, Math.min(247, Number(raw.slaveId) || 1));
  const kind: 'vfd' | 'sensor' | 'io' = raw.kind === 'sensor' ? 'sensor' : raw.kind === 'io' ? 'io' : 'vfd';
  const holding: Record<string, number> = {};
  if (raw.holding && typeof raw.holding === 'object') {
    for (const [k, v] of Object.entries(raw.holding)) {
      const p = parseUint16(k);
      if (p.ok) holding[hexAddr4(p.value)] = Math.max(0, Math.min(65535, Number(v) || 0));
    }
  }
  const input: Record<string, number> = {};
  if (raw.input && typeof raw.input === 'object') {
    for (const [k, v] of Object.entries(raw.input)) {
      const p = parseUint16(k);
      if (p.ok) input[hexAddr4(p.value)] = Math.max(0, Math.min(65535, Number(v) || 0));
    }
  }
  if (Object.keys(holding).length === 0 && Object.keys(input).length === 0 && !raw.coils && !raw.discrete) return null;
  const parity = raw.parity === 'E' || raw.parity === 'O' ? raw.parity : 'N';
  return {
    format: 'modbus-vfd-lab-snapshot',
    version: 1,
    id: raw.id || `snap_${sid}_${Date.now()}`,
    name: raw.name?.trim() || `${raw.profile || kind.toUpperCase()} (ID ${sid})`,
    note: raw.note,
    capturedAt: raw.capturedAt || new Date().toISOString(),
    slaveId: sid,
    baudRate: Number(raw.baudRate) || 9600,
    parity,
    kind,
    profile: raw.profile || (kind === 'sensor' ? 'pressure_lft2800' : kind === 'io' ? 'ebyte_m31' : 'oni_a650'),
    livePhysics: raw.livePhysics !== undefined ? Boolean(raw.livePhysics) : kind !== 'sensor',
    singleWordOnly: Boolean(raw.singleWordOnly),
    maxFreqHz: raw.maxFreqHz && raw.maxFreqHz >= 5 && raw.maxFreqHz <= 400 ? raw.maxFreqHz : 50,
    deviceVendor: raw.deviceVendor,
    deviceProduct: raw.deviceProduct,
    deviceRevision: raw.deviceRevision,
    registers: raw.registers ? { ...VFD_PROFILES.oni_a650.registers, ...raw.registers } : { ...VFD_PROFILES.oni_a650.registers },
    holding,
    input: Object.keys(input).length > 0 ? input : undefined,
    coils: raw.coils,
    discrete: raw.discrete,
    exceptions: raw.exceptions,
  };
}

export function applyVfdSnapshotToState(snap: DeviceSnapshot, vfd: VirtualVfdState): void {
  vfd.registers.clear();
  for (const [k, v] of Object.entries(snap.holding || {})) {
    const p = parseUint16(k);
    if (p.ok) vfd.registers.set(p.value, v & 0xffff);
  }
  vfd.livePhysics = snap.livePhysics;
  vfd.singleWordOnly = snap.singleWordOnly;
  vfd.exceptions = snap.exceptions ? { ...snap.exceptions } : undefined;
  vfd.running = false;
  vfd.faultCode = 0;

  const fSetP = parseUint16(snap.registers.freqSetAddr || '0x2001');
  if (fSetP.ok && vfd.registers.has(fSetP.value)) {
    const scale = snap.registers.freqSetScale || 100;
    vfd.setpointHz = (vfd.registers.get(fSetP.value) || 0) / scale;
  }
  const fReadP = parseUint16(snap.registers.freqReadAddr || '0x3000');
  if (fReadP.ok && vfd.registers.has(fReadP.value)) {
    const scale = snap.registers.freqReadScale || 100;
    vfd.actualHz = (vfd.registers.get(fReadP.value) || 0) / scale;
  } else {
    vfd.actualHz = 0;
  }
}

export function applySensorSnapshotsToRuntime(
  snaps: DeviceSnapshot[],
  sensors: VirtualSensorDevice[]
): void {
  const sensorSnaps = snaps.filter((s) => s.kind === 'sensor');
  for (const snap of sensorSnaps) {
    const holding = new Map<number, number>();
    const input = new Map<number, number>();
    for (const [k, v] of Object.entries(snap.holding || {})) {
      const p = parseUint16(k);
      if (p.ok) holding.set(p.value, v & 0xffff);
    }
    for (const [k, v] of Object.entries(snap.input || {})) {
      const p = parseUint16(k);
      if (p.ok) input.set(p.value, v & 0xffff);
    }
    const existing = sensors.find((s) => s.slaveId === snap.slaveId);
    if (existing) {
      existing.snapshotName = snap.name;
      existing.snapshotHolding = holding;
      existing.snapshotInput = input.size > 0 ? input : undefined;
    } else {
      sensors.push({
        kind: 'pressure_lft2800',
        slaveId: snap.slaveId,
        idRegAddr: 0x0005,
        funcCode: holding.size > 0 ? 3 : 4,
        snapshotName: snap.name,
        snapshotHolding: holding,
        snapshotInput: input.size > 0 ? input : undefined,
      });
    }
  }
}

export function captureSnapshotFromSession(
  cfg: AppConfig,
  vfd: VirtualVfdState,
  sensors: VirtualSensorDevice[],
  opts: { kind: 'vfd' | 'sensor'; slaveId: number; name: string; livePhysics: boolean }
): DeviceSnapshot {
  const sid = Math.max(1, Math.min(247, Math.round(opts.slaveId) || 1));
  if (opts.kind === 'sensor') {
    const dev = sensors.find((s) => s.slaveId === sid) || sensors[0];
    const holding: Record<string, number> = {};
    const input: Record<string, number> = {};
    if (dev?.snapshotHolding) {
      dev.snapshotHolding.forEach((v, k) => {
        holding[hexAddr4(k)] = v & 0xffff;
      });
    } else {
      holding['0x0000'] = 251;
      holding['0x0002'] = 642;
      holding['0x0005'] = sid;
      holding['0x000A'] = 242;
    }
    if (dev?.snapshotInput) {
      dev.snapshotInput.forEach((v, k) => {
        input[hexAddr4(k)] = v & 0xffff;
      });
    }
    return {
      format: 'modbus-vfd-lab-snapshot',
      version: 1,
      id: `snap_sensor_${sid}_${Date.now()}`,
      name:
        opts.name.trim() ||
        (dev?.snapshotName ? `${dev.snapshotName} (ID ${sid})` : `Датчик (Снимок ID ${sid})`),
      capturedAt: new Date().toISOString(),
      slaveId: sid,
      baudRate: cfg.baudRate,
      parity: cfg.parity,
      kind: 'sensor',
      profile: cfg.sensor.preset,
      livePhysics: false,
      singleWordOnly: false,
      maxFreqHz: cfg.maxFreqHz,
      registers: { ...cfg.registers },
      holding,
      input: Object.keys(input).length > 0 ? input : undefined,
    };
  }

  const holding: Record<string, number> = {};
  const sortedKeys = Array.from(vfd.registers.keys()).sort((a, b) => a - b);
  for (const k of sortedKeys) {
    holding[hexAddr4(k)] = (vfd.registers.get(k) ?? 0) & 0xffff;
  }
  return {
    format: 'modbus-vfd-lab-snapshot',
    version: 1,
    id: `snap_vfd_${sid}_${Date.now()}`,
    name: opts.name.trim() || `${cfg.profile} (Снимок ID ${sid})`,
    capturedAt: new Date().toISOString(),
    slaveId: sid,
    baudRate: cfg.baudRate,
    parity: cfg.parity,
    kind: 'vfd',
    profile: cfg.profile,
    livePhysics: opts.livePhysics,
    singleWordOnly: cfg.profile === 'oni_a650' || Boolean(vfd.singleWordOnly),
    maxFreqHz: cfg.maxFreqHz,
    registers: { ...cfg.registers },
    holding,
  };
}

export function triggerJsonDownload(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
