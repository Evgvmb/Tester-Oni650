export type VfdProfileId = 'oni_a650' | 'oni_a400' | 'delta_vfd' | 'vesper_e2' | 'custom';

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

export interface AppConfig {
  profile: VfdProfileId;
  port: string;
  baudRate: number;
  dataBits: number;
  parity: 'N' | 'E' | 'O';
  stopBits: 1 | 2;
  slaveId: number;
  timeoutMs: number;
  stopOnClose: boolean;
  maxFreqHz: number;
  registers: RegisterMap;
}

export type FaultMode = 'normal' | 'timeout' | 'crc' | 'exception_addr' | 'vfd_fault';

export interface SnifferEntry {
  id: number;
  timestamp: string;
  kind: 'TX' | 'RX' | 'ERR' | 'INFO';
  text: string;
}

export interface VfdProfilePreset {
  id: Exclude<VfdProfileId, 'custom'>;
  name: string;
  maxFreqHz: number;
  registers: RegisterMap;
}

export const VFD_PROFILES: Record<Exclude<VfdProfileId, 'custom'>, VfdProfilePreset> = {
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

export const DEFAULT_CONFIG: AppConfig = {
  profile: 'oni_a650',
  port: 'COM3',
  baudRate: 9600,
  dataBits: 8,
  parity: 'N',
  stopBits: 1,
  slaveId: 1,
  timeoutMs: 500,
  stopOnClose: true,
  maxFreqHz: 50,
  registers: { ...VFD_PROFILES.oni_a650.registers },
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
  funcCode: 3 | 4 | 5 | 6 | 16;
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
  if (funcCode === 3 || funcCode === 4) {
    const qty = params.quantity ?? 1;
    txBody = [slaveId, funcCode, ...u16ToBytes(address), ...u16ToBytes(qty)];
  } else if (funcCode === 5 || funcCode === 6) {
    const val = params.singleValue ?? 0;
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

  if (funcCode === 3 || funcCode === 4) {
    const qty = params.quantity ?? 1;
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
    const cmdAddrParsed = parseUint16(regMap.cmdAddr);
    if (cmdAddrParsed.ok && address === cmdAddrParsed.value) {
      vfd.running = coilOn && vfd.faultCode === 0;
    }
    rxBody = [slaveId, 5, ...u16ToBytes(address), ...u16ToBytes(coilOn ? 0xff00 : 0x0000)];
    values = [coilOn ? 0xff00 : 0x0000];
  } else if (funcCode === 6) {
    const val = params.singleValue ?? 0;
    vfd.registers.set(address, val);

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
