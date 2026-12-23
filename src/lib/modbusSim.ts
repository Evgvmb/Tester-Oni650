export interface RegisterMap {
  cmdFunc: '06' | '05';
  cmdAddr: string;
  cmdStartVal: string;
  cmdStopVal: string;
  freqSetAddr: string;
  freqSetScale: number;
  freqReadFunc: '03' | '04';
  freqReadAddr: string;
  freqReadScale: number;
  statusReadFunc: '03' | '04';
  statusReadAddr: string;
}

export interface AppConfig {
  port: string;
  baudRate: number;
  dataBits: number;
  parity: 'N' | 'E' | 'O';
  stopBits: 1 | 2;
  slaveId: number;
  timeoutMs: number;
  registers: RegisterMap;
}

export type FaultMode = 'normal' | 'timeout' | 'crc' | 'exception_addr';

export interface SnifferEntry {
  id: number;
  timestamp: string;
  kind: 'TX' | 'RX' | 'ERR' | 'INFO';
  text: string;
}

export const DEFAULT_CONFIG: AppConfig = {
  port: 'COM3',
  baudRate: 9600,
  dataBits: 8,
  parity: 'N',
  stopBits: 1,
  slaveId: 1,
  timeoutMs: 500,
  registers: {
    cmdFunc: '06',
    cmdAddr: '0x2000',
    cmdStartVal: '0x0001',
    cmdStopVal: '0x0005',
    freqSetAddr: '0x2001',
    freqSetScale: 100,
    freqReadFunc: '03',
    freqReadAddr: '0x3000',
    freqReadScale: 100,
    statusReadFunc: '03',
    statusReadAddr: '0x2100',
  },
};

export function decodeVfdStatus(code: number): {
  label: string;
  tone: 'run' | 'stop' | 'fault' | 'neutral';
} {
  switch (code) {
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

export function formatTimestamp(d = new Date()): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/**
 * Парсит 16-битное число в HEX ("0x2000", "2000h") или DEC ("8192").
 */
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

/**
 * Вычисляет контрольную сумму CRC-16/Modbus (полином 0xA001, little-endian в кадре RTU).
 */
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
  setpointHz: number;
  actualHz: number;
  registers: Map<number, number>;
}

export function createInitialVfdState(): VirtualVfdState {
  const regs = new Map<number, number>();
  // Группа P0 — базовые параметры ONI A650
  regs.set(0x0000, 1);      // Режим управления (V/f)
  regs.set(0x0001, 2);      // Источник команд: 2 = RS-485 / Modbus
  regs.set(0x0002, 9);      // Источник задания частоты: 9 = Modbus
  regs.set(0x0003, 5000);   // Максимальная частота (50.00 Гц)
  regs.set(0x0004, 5000);   // Верхний предел частоты (50.00 Гц)
  regs.set(0x0005, 0);      // Нижний предел частоты (0.00 Гц)
  regs.set(0x0008, 100);    // Время разгона (10.0 с)
  regs.set(0x0009, 100);    // Время торможения (10.0 с)
  regs.set(0x000b, 80);     // Несущая частота ШИМ (8.0 кГц)

  // Регистры управления
  regs.set(0x2000, 0x0005); // Команда (СТОП)
  regs.set(0x2001, 2500);   // Задание частоты 25.00 Гц

  // Регистр состояния ЧРП (ONI A650: 0x2100 / в ПЛК 0x42100)
  regs.set(0x2100, 0x0003); // Статус ЧРП (0x0003 = Останов, 0x0001 = Вперед)

  // Регистры мониторинга состояния ЧРП
  regs.set(0x3000, 0);      // Текущая выходная частота (0.00 Гц)
  regs.set(0x3001, 2500);   // Заданная частота (25.00 Гц)
  regs.set(0x3002, 5380);   // Напряжение шины DC (538.0 В)
  regs.set(0x3003, 0);      // Выходное напряжение (0.0 В)
  regs.set(0x3004, 0);      // Выходной ток (0.00 А)
  regs.set(0x3005, 0);      // Скорость вращения (об/мин)
  regs.set(0x3006, 0);      // Выходная мощность (0.0 %)
  regs.set(0x3007, 385);    // Температура IGBT (38.5 °C)
  regs.set(0x3008, 0x0003); // Дублирующий статус ЧРП
  return {
    running: false,
    setpointHz: 25.0,
    actualHz: 0.0,
    registers: regs,
  };
}

export function syncDynamicVfdRegisters(vfd: VirtualVfdState, regMap: RegisterMap): void {
  const freqReadAddrParsed = parseUint16(regMap.freqReadAddr);
  const statusReadAddrParsed = parseUint16(regMap.statusReadAddr);
  const scaledActual = Math.max(0, Math.min(65535, Math.round(vfd.actualHz * (regMap.freqReadScale || 100))));
  const scaledSet = Math.max(0, Math.min(65535, Math.round(vfd.setpointHz * (regMap.freqSetScale || 100))));
  const statusVal = vfd.running ? 0x0001 : 0x0003;

  vfd.registers.set(0x2100, statusVal);
  if (statusReadAddrParsed.ok) {
    vfd.registers.set(statusReadAddrParsed.value, statusVal);
  }
  vfd.registers.set(0x3000, scaledActual);
  if (freqReadAddrParsed.ok) {
    vfd.registers.set(freqReadAddrParsed.value, scaledActual);
  }
  vfd.registers.set(0x3001, scaledSet);
  vfd.registers.set(0x3002, vfd.running ? 5365 : 5380);
  vfd.registers.set(0x3003, Math.round(Math.min(380, vfd.actualHz * 7.6) * 10));
  vfd.registers.set(0x3004, vfd.running ? Math.round((1.4 + vfd.actualHz * 0.08) * 100) : 0);
  vfd.registers.set(0x3005, Math.round(vfd.actualHz * 29.4));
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

/**
 * Симулирует один обмен Modbus RTU с виртуальным ЧРП ONI A650.
 * Формирует реальные кадры RTU с честным CRC-16/Modbus.
 */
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

  // Формирование TX-кадра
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

  // Режим инжекции ошибок или обращение к несуществующему Slave ID
  if (faultMode === 'timeout' || (expectedSlaveId !== undefined && slaveId !== expectedSlaveId)) {
    return {
      ok: false,
      txFrame,
      latencyMs: timeoutMs,
      error: `Таймаут ответа (Timeout, ${timeoutMs} мс): ЧРП не ответил за отведенное время. Проверьте линии A/B RS-485, Slave ID, скорость и четность.`,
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
      vfd.running = coilOn;
    }
    rxBody = [slaveId, 5, ...u16ToBytes(address), ...u16ToBytes(coilOn ? 0xff00 : 0x0000)];
    values = [coilOn ? 0xff00 : 0x0000];
  } else if (funcCode === 6) {
    const val = params.singleValue ?? 0;
    vfd.registers.set(address, val);

    const cmdAddrParsed = parseUint16(regMap.cmdAddr);
    const startParsed = parseUint16(regMap.cmdStartVal);
    const stopParsed = parseUint16(regMap.cmdStopVal);
    const freqSetParsed = parseUint16(regMap.freqSetAddr);

    if (cmdAddrParsed.ok && address === cmdAddrParsed.value) {
      if (startParsed.ok && val === startParsed.value) {
        vfd.running = true;
      } else if (stopParsed.ok && val === stopParsed.value) {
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
