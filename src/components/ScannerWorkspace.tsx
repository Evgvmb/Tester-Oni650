import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Network, Radar, RefreshCw, Search, Square } from 'lucide-react';
import {
  AppConfig,
  FaultMode,
  SnifferEntry,
  VirtualSensorDevice,
  VirtualVfdState,
  bytesToHex,
  parseUint16,
  simulateModbusExchange,
  simulateSensorExchange,
} from '../lib/modbusSim';
import { BusScanHit } from './ScanSummaryModal';

interface ScanRegItem {
  address: number;
  addrHex: string;
  funcCode: 3 | 4;
  value: number;
  valueHex: string;
  prevValue?: number;
  changed: boolean;
}

interface ScanSlaveItem {
  slaveId: number;
  latencyMs: number;
  status: string;
  sampleValue: string;
}

interface ScanTcpItem {
  ip: string;
  port: number;
  unitId: number;
  latencyMs: number;
  status: string;
  sampleValue: string;
  isGateway: boolean;
  recognizedKind?: 'vfd' | 'sensor' | 'io' | 'unknown';
  recognizedName?: string;
  recognizedSource?: string;
  fc43Vendor?: string;
  fc43Product?: string;
}

interface ScannerWorkspaceProps {
  cfg: AppConfig;
  connected: boolean;
  faultMode: FaultMode;
  vfdRef: React.MutableRefObject<VirtualVfdState>;
  sensorsRef: React.MutableRefObject<VirtualSensorDevice[]>;
  busScanHits: BusScanHit[];
  onPushLogs: (items: Array<Omit<SnifferEntry, 'id' | 'timestamp'>>) => void;
  onApplyFreqRegister: (addrHex: string, fc: '03' | '04') => void;
  onApplySlaveId: (slaveId: number) => void;
  onApplySensorSlaveId: (slaveId: number) => void;
  onApplyIoSlaveId?: (slaveId: number) => void;
  onConnectTcpTarget: (ip: string, port: number, unitId: number, target: 'vfd' | 'sensor' | 'io' | 'gateway') => void;
  onGoToSensorParams: () => void;
  onOpenRs485Modal: () => void;
}

interface ScanPreset {
  label: string;
  start: string;
  end: string;
  fc: 3 | 4;
  target: 'vfd' | 'sensor';
}

const VFD_PRESETS: ScanPreset[] = [
  { label: 'Монитор ONI (0x3000–0x301F)', start: '0x3000', end: '0x301F', fc: 3, target: 'vfd' },
  { label: 'Статус ONI (0x2100–0x210F)', start: '0x2100', end: '0x210F', fc: 3, target: 'vfd' },
  { label: 'Управление (0x2000–0x200F)', start: '0x2000', end: '0x200F', fc: 3, target: 'vfd' },
  { label: 'Базовые P00 (0x0000–0x001F)', start: '0x0000', end: '0x001F', fc: 3, target: 'vfd' },
];

const SENSOR_PRESETS: ScanPreset[] = [
  { label: 'Датчик LFT2800 (0x0000–0x001F)', start: '0x0000', end: '0x001F', fc: 3, target: 'sensor' },
  { label: 'Кориолис FC04 (0x0000–0x001F)', start: '0x0000', end: '0x001F', fc: 4, target: 'sensor' },
];

interface SimNetAdapter {
  id: string;
  label: string;
  startIp: string;
  endIp: string;
}

const SIM_NET_ADAPTERS: SimNetAdapter[] = [
  { id: 'eth0', label: 'Ethernet · 192.168.1.100/24', startIp: '192.168.1.1', endIp: '192.168.1.254' },
  { id: 'wifi0', label: 'Wi-Fi / АСУ ТП · 192.168.0.50/24', startIp: '192.168.0.1', endIp: '192.168.0.254' },
  { id: 'lab0', label: 'Стенд ПЛК · 10.0.0.5/24', startIp: '10.0.0.1', endIp: '10.0.0.254' },
];

function parseIpv4(raw: string): number | null {
  const parts = raw.trim().split('.');
  if (parts.length !== 4) return null;
  let val = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    val = (val * 256) + n;
  }
  return val;
}

function formatIpv4(num: number): string {
  return [
    (num >>> 24) & 255,
    (num >>> 16) & 255,
    (num >>> 8) & 255,
    num & 255,
  ].join('.');
}

export function ScannerWorkspace({
  cfg,
  connected,
  faultMode,
  vfdRef,
  sensorsRef,
  busScanHits,
  onPushLogs,
  onApplyFreqRegister,
  onApplySlaveId,
  onApplySensorSlaveId,
  onApplyIoSlaveId,
  onConnectTcpTarget,
  onGoToSensorParams,
  onOpenRs485Modal,
}: ScannerWorkspaceProps) {
  const [mode, setMode] = useState<'registers' | 'slaves' | 'tcp'>('registers');

  // Параметры сканирования регистров
  const [scanSlaveId, setScanSlaveId] = useState<number>(cfg.slaveId);
  const [scanTarget, setScanTarget] = useState<'vfd' | 'sensor'>('vfd');
  const [scanFunc, setScanFunc] = useState<3 | 4>(3);
  const [startAddr, setStartAddr] = useState('0x3000');
  const [endAddr, setEndAddr] = useState('0x301F');
  const [onlyNonZero, setOnlyNonZero] = useState(false);

  // Параметры поиска Slave ID / Unit ID
  const [slaveStart, setSlaveStart] = useState(1);
  const [slaveEnd, setSlaveEnd] = useState(16);
  const [slaveTestAddr, setSlaveTestAddr] = useState('0x3000');

  // Параметры поиска по IP (Modbus TCP)
  const [selectedAdapter, setSelectedAdapter] = useState<string>(SIM_NET_ADAPTERS[0].id);
  const [tcpStartIp, setTcpStartIp] = useState('192.168.1.1');
  const [tcpEndIp, setTcpEndIp] = useState('192.168.1.254');
  const [tcpScanPort, setTcpScanPort] = useState(502);
  const [tcpScanUnitId, setTcpScanUnitId] = useState(1);
  const [tcpTestAddr, setTcpTestAddr] = useState('0x0000');
  const [tcpTimeoutMs, setTcpTimeoutMs] = useState(220);
  const [tcpRecognize, setTcpRecognize] = useState(true);

  // Состояние процесса сканирования
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [total, setTotal] = useState(0);
  const [statusLine, setStatusLine] = useState<{ text: string; tone: 'idle' | 'run' | 'ok' | 'err' }>({
    text: 'Готов к сканированию. Выберите режим: регистры, Slave/Unit ID или поиск по IP (Modbus TCP).',
    tone: 'idle',
  });

  const [regResults, setRegResults] = useState<ScanRegItem[]>([]);
  const [slaveResults, setSlaveResults] = useState<ScanSlaveItem[]>([]);
  const [tcpResults, setTcpResults] = useState<ScanTcpItem[]>([]);

  const lastSnapRef = useRef<Map<number, number>>(new Map());
  const abortRef = useRef(false);

  useEffect(() => {
    return () => {
      abortRef.current = true;
    };
  }, []);

  const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

  const handleStop = () => {
    abortRef.current = true;
    setRunning(false);
    setStatusLine({ text: 'Сканирование остановлено пользователем.', tone: 'idle' });
    onPushLogs([{ kind: 'INFO', text: 'Сканирование остановлено пользователем.' }]);
  };

  const handleStartRegScan = async () => {
    if (!connected) {
      setStatusLine({ text: 'Соединение отключено. Нажмите «RS-485 / TCP» в верхнем меню.', tone: 'err' });
      return;
    }
    const minId = cfg.connectionMode === 'tcp' ? 0 : 1;
    const maxId = cfg.connectionMode === 'tcp' ? 255 : 247;
    const targetSlaveId = Math.max(minId, Math.min(maxId, Number(scanSlaveId) || 0));
    const sParsed = parseUint16(startAddr);
    if (!sParsed.ok) {
      setStatusLine({ text: `Начальный адрес: ${sParsed.error}`, tone: 'err' });
      return;
    }
    const eParsed = parseUint16(endAddr);
    if (!eParsed.ok) {
      setStatusLine({ text: `Конечный адрес: ${eParsed.error}`, tone: 'err' });
      return;
    }
    if (eParsed.value < sParsed.value) {
      setStatusLine({ text: 'Конечный адрес меньше начального.', tone: 'err' });
      return;
    }
    const count = eParsed.value - sParsed.value + 1;
    if (count > 2048) {
      setStatusLine({ text: 'За один проход рекомендуется сканировать не более 2048 регистров.', tone: 'err' });
      return;
    }

    const useSensorSim =
      scanTarget === 'sensor' ||
      (targetSlaveId !== cfg.slaveId && sensorsRef.current.some((s) => s.slaveId === targetSlaveId));

    const probeRange = (addr: number, qty: number) => {
      if (useSensorSim) {
        return simulateSensorExchange({
          slaveId: targetSlaveId,
          funcCode: scanFunc,
          address: addr,
          quantity: qty,
          faultMode,
          timeoutMs: cfg.timeoutMs,
          sensors: sensorsRef.current,
          preferredKind: scanFunc === 4 ? 'coriolis_flow' : cfg.sensor.preset,
        });
      }
      return simulateModbusExchange({
        slaveId: targetSlaveId,
        expectedSlaveId: cfg.slaveId,
        strictMap: true,
        funcCode: scanFunc,
        address: addr,
        quantity: qty,
        faultMode,
        timeoutMs: cfg.timeoutMs,
        vfd: vfdRef.current,
        regMap: cfg.registers,
      });
    };

    abortRef.current = false;
    setRunning(true);
    setRegResults([]);
    setProgress(0);
    setTotal(count);
    setStatusLine({
      text: `Сканирование ID ${targetSlaveId} · FC 0${scanFunc}: 0x${sParsed.value
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')}..0x${eParsed.value.toString(16).toUpperCase().padStart(4, '0')}...`,
      tone: 'run',
    });

    onPushLogs([
      {
        kind: 'INFO',
        text: `Сканирование регистров ID ${targetSlaveId} · FC 0${scanFunc}: 0x${sParsed.value
          .toString(16)
          .toUpperCase()
          .padStart(4, '0')}..0x${eParsed.value.toString(16).toUpperCase().padStart(4, '0')} (${count} адр.)`,
      },
    ]);

    const batchSize = 8;
    const newSnap = new Map<number, number>();
    const foundList: ScanRegItem[] = [];
    let consecutiveTimeouts = 0;

    const record = (addr: number, val: number) => {
      newSnap.set(addr, val);
      const prev = lastSnapRef.current.get(addr);
      const item: ScanRegItem = {
        address: addr,
        addrHex: `0x${addr.toString(16).toUpperCase().padStart(4, '0')}`,
        funcCode: scanFunc,
        value: val,
        valueHex: `0x${val.toString(16).toUpperCase().padStart(4, '0')}`,
        prevValue: prev,
        changed: prev !== undefined && prev !== val,
      };
      foundList.push(item);
      setRegResults([...foundList]);
    };

    let cur = sParsed.value;
    const end = eParsed.value;
    let stoppedByTimeout = false;

    while (cur <= end) {
      if (abortRef.current) break;
      const qty = Math.min(batchSize, end - cur + 1);
      const blockLabel = `ID ${targetSlaveId} · 0x${cur.toString(16).toUpperCase().padStart(4, '0')}..0x${(
        cur +
        qty -
        1
      )
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')}`;
      setStatusLine({ text: `Опрос блока ${blockLabel}...`, tone: 'run' });

      await sleep(30);
      if (abortRef.current) break;

      const res = probeRange(cur, qty);

      if (res.ok && res.values) {
        consecutiveTimeouts = 0;
        res.values.forEach((v, idx) => record(cur + idx, v));
        cur += qty;
        setProgress(cur - sParsed.value);
        continue;
      }

      // Умный откат: если в блоке из 8 адресов попалась «дырка» (Exception 0x02), проверяем по одному
      if (qty > 1 && res.exceptionCode !== undefined) {
        for (let off = 0; off < qty; off++) {
          if (abortRef.current) break;
          const addr = cur + off;
          setStatusLine({
            text: `Уточнение ID ${targetSlaveId} · 0x${addr.toString(16).toUpperCase().padStart(4, '0')}...`,
            tone: 'run',
          });
          await sleep(18);
          if (abortRef.current) break;

          const sRes = probeRange(addr, 1);
          if (sRes.ok && sRes.values) {
            consecutiveTimeouts = 0;
            record(addr, sRes.values[0]);
          } else if (!sRes.rxFrame) {
            consecutiveTimeouts++;
            if (consecutiveTimeouts >= 3) {
              stoppedByTimeout = true;
              break;
            }
          }
          setProgress(cur + off + 1 - sParsed.value);
        }
        if (stoppedByTimeout) break;
        cur += qty;
        continue;
      }

      if (!res.rxFrame) {
        consecutiveTimeouts++;
        onPushLogs([
          { kind: 'TX', text: bytesToHex(res.txFrame) },
          { kind: 'ERR', text: res.error ?? 'Таймаут ответа' },
        ]);
        if (consecutiveTimeouts >= 3) {
          stoppedByTimeout = true;
          break;
        }
      }
      cur += qty;
      setProgress(cur - sParsed.value);
    }

    for (const [k, v] of newSnap.entries()) {
      lastSnapRef.current.set(k, v);
    }

    setRunning(false);
    if (stoppedByTimeout) {
      setStatusLine({
        text: `Нет ответа от устройства ID ${targetSlaveId} (3 таймаута подряд) — сканирование остановлено. Проверьте Slave ID и линию RS-485.`,
        tone: 'err',
      });
    } else if (!abortRef.current) {
      const changedCount = foundList.filter((r) => r.changed).length;
      setStatusLine({
        text:
          changedCount > 0
            ? `Готово (ID ${targetSlaveId}): найдено ${foundList.length} рег. (изменилось: ${changedCount}).`
            : `Готово (ID ${targetSlaveId}): найдено ${foundList.length} отвечающих регистров из ${count} проверенных.`,
        tone: 'ok',
      });
      onPushLogs([
        { kind: 'INFO', text: `Сканирование ID ${targetSlaveId} завершено: найдено ${foundList.length} регистров.` },
      ]);
    }
  };

  const handleStartSlaveScan = async () => {
    if (!connected) {
      setStatusLine({ text: 'Соединение отключено. Нажмите «RS-485 / TCP» в верхнем меню.', tone: 'err' });
      return;
    }
    const minId = cfg.connectionMode === 'tcp' ? 0 : 1;
    const maxId = cfg.connectionMode === 'tcp' ? 255 : 247;
    const sId = Math.max(minId, Math.min(maxId, slaveStart));
    const eId = Math.max(minId, Math.min(maxId, slaveEnd));
    if (eId < sId) {
      setStatusLine({ text: 'Конечный ID меньше начального.', tone: 'err' });
      return;
    }
    const addrParsed = parseUint16(slaveTestAddr);
    const probeAddr = addrParsed.ok ? addrParsed.value : 0x3000;

    abortRef.current = false;
    setRunning(true);
    setSlaveResults([]);
    setProgress(0);
    setTotal(eId - sId + 1);
    onPushLogs([
      {
        kind: 'INFO',
        text:
          cfg.connectionMode === 'tcp'
            ? `Поиск Unit ID через Modbus TCP (${cfg.tcpHost}:${cfg.tcpPort}): ${sId}..${eId}`
            : `Поиск устройств Modbus RTU: Slave ID ${sId}..${eId}`,
      },
    ]);

    const discovered: ScanSlaveItem[] = [];
    for (let id = sId; id <= eId; id++) {
      if (abortRef.current) break;
      setStatusLine({ text: `Опрос Slave ID ${id}...`, tone: 'run' });
      await sleep(35);
      if (abortRef.current) break;

      let res = simulateModbusExchange({
        slaveId: id,
        expectedSlaveId: cfg.slaveId,
        strictMap: true,
        funcCode: 3,
        address: probeAddr,
        quantity: 1,
        faultMode,
        timeoutMs: Math.min(cfg.timeoutMs, 180),
        vfd: vfdRef.current,
        regMap: cfg.registers,
      });

      if (!res.ok && res.exceptionCode === undefined && sensorsRef.current.some((s) => s.slaveId === id)) {
        res = simulateSensorExchange({
          slaveId: id,
          funcCode: 3,
          address: probeAddr,
          quantity: 1,
          faultMode,
          timeoutMs: Math.min(cfg.timeoutMs, 180),
          sensors: sensorsRef.current,
        });
      }

      if (res.ok && res.values) {
        const val = res.values[0];
        discovered.push({
          slaveId: id,
          latencyMs: res.latencyMs,
          status: 'Ответил (OK)',
          sampleValue: `${val} (0x${val.toString(16).toUpperCase().padStart(4, '0')})`,
        });
        setSlaveResults([...discovered]);
      } else if (res.exceptionCode !== undefined) {
        discovered.push({
          slaveId: id,
          latencyMs: res.latencyMs,
          status: `Устройство отвечает (Exception 0x0${res.exceptionCode})`,
          sampleValue: '—',
        });
        setSlaveResults([...discovered]);
      }

      setProgress(id - sId + 1);
    }

    setRunning(false);
    if (!abortRef.current) {
      setStatusLine({
        text:
          discovered.length > 0
            ? `Поиск завершён: найдено устройств — ${discovered.length}.`
            : `В диапазоне ID ${sId}..${eId} устройства не ответили.`,
        tone: discovered.length > 0 ? 'ok' : 'err',
      });
    }
  };

  const handleStartTcpScan = async () => {
    const startNum = parseIpv4(tcpStartIp);
    const endNum = parseIpv4(tcpEndIp);
    if (startNum === null || endNum === null) {
      setStatusLine({ text: 'Неверный формат IPv4 (пример: 192.168.1.1 .. 192.168.1.254).', tone: 'err' });
      return;
    }
    if (endNum < startNum) {
      setStatusLine({ text: 'Конечный IP-адрес меньше начального.', tone: 'err' });
      return;
    }
    const hostCount = endNum - startNum + 1;
    if (hostCount > 1024) {
      setStatusLine({ text: 'За один проход допускается не более 1024 IP-адресов (до 4 подсетей /24).', tone: 'err' });
      return;
    }
    const port = Math.max(1, Math.min(65535, Number(tcpScanPort) || 502));
    const unitId = Math.max(0, Math.min(255, Number(tcpScanUnitId) || 1));
    const addrParsed = parseUint16(tcpTestAddr);
    const probeHex = `0x${(addrParsed.ok ? addrParsed.value : 0).toString(16).toUpperCase().padStart(4, '0')}`;

    abortRef.current = false;
    setRunning(true);
    setTcpResults([]);
    setProgress(0);
    setTotal(hostCount);
    setStatusLine({
      text: `Параллельный поиск Modbus TCP ${tcpStartIp}..${tcpEndIp}:${port} (Unit ID ${unitId}, рег. ${probeHex})...`,
      tone: 'run',
    });
    onPushLogs([
      {
        kind: 'INFO',
        text: `Поиск Modbus TCP: ${tcpStartIp}..${tcpEndIp}:${port}, Unit ID=${unitId}, таймаут=${tcpTimeoutMs} мс`,
      },
    ]);

    const virtualNodes: Record<string, Omit<ScanTcpItem, 'ip' | 'port'>> = {
      '192.168.1.10': {
        unitId: unitId === 0 ? 1 : unitId,
        latencyMs: 12,
        status: 'Ответил (OK)',
        sampleValue: `${Math.round(vfdRef.current.actualHz * 100)} (0x${Math.round(vfdRef.current.actualHz * 100)
          .toString(16)
          .toUpperCase()
          .padStart(4, '0')})`,
        isGateway: false,
        recognizedKind: tcpRecognize ? 'vfd' : undefined,
        recognizedName: tcpRecognize ? 'ONI A650 (Modbus TCP / Ethernet)' : undefined,
        recognizedSource: tcpRecognize ? 'FC43 + База' : undefined,
        fc43Vendor: tcpRecognize ? 'ONI / IEK' : undefined,
        fc43Product: tcpRecognize ? 'A650-ETH' : undefined,
      },
      '192.168.1.25': {
        unitId: 1,
        latencyMs: 9,
        status: 'Ответил (OK)',
        sampleValue: '1014 (0x03F6)',
        isGateway: false,
        recognizedKind: tcpRecognize ? 'sensor' : undefined,
        recognizedName: tcpRecognize ? 'Датчик давления LFT2800 (Ethernet)' : undefined,
        recognizedSource: tcpRecognize ? 'База ПК' : undefined,
      },
      '192.168.1.50': {
        unitId: 0,
        latencyMs: 7,
        status: `Порт ${port} открыт (шлюз TCP→RS-485 — выполните поиск Unit ID)`,
        sampleValue: '—',
        isGateway: true,
        recognizedKind: 'unknown',
        recognizedName: 'Шлюз Modbus TCP → RS-485',
        recognizedSource: 'TCP:502',
      },
      '192.168.1.102': {
        unitId: 1,
        latencyMs: 3,
        status: 'Modbus TCP OK (ID 1)',
        sampleValue: '0 (0x0000)',
        isGateway: false,
        recognizedKind: tcpRecognize ? 'io' : undefined,
        recognizedName: tcpRecognize ? 'Модуль I/O (Ebyte M31 · DI/DO/AI)' : undefined,
        recognizedSource: tcpRecognize ? 'FC01/02/04' : undefined,
      },
      '192.168.3.102': {
        unitId: 1,
        latencyMs: 2,
        status: 'Modbus TCP OK (ID 1)',
        sampleValue: '0 (0x0000)',
        isGateway: false,
        recognizedKind: tcpRecognize ? 'io' : undefined,
        recognizedName: tcpRecognize ? 'Модуль I/O (Ebyte M31 · DI/DO/AI)' : undefined,
        recognizedSource: tcpRecognize ? 'FC01/02/04' : undefined,
      },
      '192.168.0.10': {
        unitId: 1,
        latencyMs: 15,
        status: 'Ответил (OK)',
        sampleValue: '0 (0x0000)',
        isGateway: false,
        recognizedKind: tcpRecognize ? 'vfd' : undefined,
        recognizedName: tcpRecognize ? 'Delta VFD MS300 / EL (TCP)' : undefined,
        recognizedSource: tcpRecognize ? 'База ПК' : undefined,
      },
      '10.0.0.10': {
        unitId: 255,
        latencyMs: 6,
        status: 'Ответил (Unit ID 255)',
        sampleValue: '2500 (0x09C4)',
        isGateway: false,
        recognizedKind: tcpRecognize ? 'vfd' : undefined,
        recognizedName: tcpRecognize ? 'ОВЕН ПЧВ / Ethernet-модуль' : undefined,
        recognizedSource: tcpRecognize ? 'FC43' : undefined,
      },
    };

    const found: ScanTcpItem[] = [];
    const chunk = 16;
    for (let offset = 0; offset < hostCount; offset += chunk) {
      if (abortRef.current) break;
      const endOffset = Math.min(hostCount, offset + chunk);
      const lastIpInChunk = formatIpv4(startNum + endOffset - 1);
      setStatusLine({
        text: `Проверка подсети: до ${lastIpInChunk}:${port} (${endOffset}/${hostCount})...`,
        tone: 'run',
      });
      await sleep(24);
      if (abortRef.current) break;

      if (port === 502) {
        for (let idx = offset; idx < endOffset; idx++) {
          const ip = formatIpv4(startNum + idx);
          const hit = virtualNodes[ip];
          if (hit) {
            found.push({ ip, port, ...hit });
            setTcpResults([...found]);
          }
        }
      }
      setProgress(endOffset);
    }

    setRunning(false);
    if (!abortRef.current) {
      setStatusLine({
        text:
          found.length > 0
            ? `Поиск Modbus TCP завершён: найдено узлов — ${found.length} (из ${hostCount} IP).`
            : `В диапазоне ${tcpStartIp}..${tcpEndIp} на порту ${port} Modbus TCP-устройства не обнаружены.`,
        tone: found.length > 0 ? 'ok' : 'idle',
      });
      onPushLogs([
        {
          kind: 'INFO',
          text: `Поиск Modbus TCP завершён: найдено ${found.length} узлов в ${tcpStartIp}..${tcpEndIp}:${port}.`,
        },
      ]);
    }
  };

  const visibleRegs = onlyNonZero ? regResults.filter((r) => r.value !== 0) : regResults;
  const pct = total > 0 ? Math.min(100, Math.round((progress / total) * 100)) : 0;
  const isTcpConn = cfg.connectionMode === 'tcp';
  const maxUnitId = isTcpConn ? 255 : 247;
  const minUnitId = isTcpConn ? 0 : 1;

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-4 sm:px-6">
      <div className="flex flex-col gap-4">
        {/* Компактная панель управления сканером */}
        <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-[#1d2a3d] pb-3">
            <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#1e2c40] bg-[#080d15] p-1">
              <button
                type="button"
                onClick={() => !running && setMode('registers')}
                className={`rounded px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'registers'
                    ? 'bg-[#1a2940] text-slate-50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Поиск регистров
              </button>
              <button
                type="button"
                onClick={() => !running && setMode('slaves')}
                className={`rounded px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'slaves'
                    ? 'bg-[#1a2940] text-slate-50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Поиск Slave / Unit ID
              </button>
              <button
                type="button"
                onClick={() => !running && setMode('tcp')}
                className={`inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'tcp'
                    ? 'bg-cyan-950/90 text-cyan-200 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Network className="h-3.5 w-3.5" />
                Поиск по IP (Modbus TCP)
              </button>
            </div>

            <div className="flex items-center gap-3 text-xs font-mono">
              <span className={connected ? 'text-emerald-400' : 'text-red-400'}>
                {connected
                  ? isTcpConn
                    ? `● TCP ${cfg.tcpHost}:${cfg.tcpPort} · ЧРП ID ${cfg.slaveId} · Датчик ID ${cfg.sensor.slaveId}`
                    : `● ${cfg.port} · ${cfg.baudRate} · ЧРП ID ${cfg.slaveId} · Датчик ID ${cfg.sensor.slaveId}`
                  : '○ Соединение не подключено'}
              </span>
              {!connected && (
                <button
                  type="button"
                  onClick={onOpenRs485Modal}
                  className="rounded border border-[#2b3e59] bg-[#162233] px-2.5 py-1 font-sans text-xs text-slate-200 hover:bg-[#1f3047]"
                >
                  Подключить RS-485 / TCP
                </button>
              )}
            </div>
          </div>

          {mode === 'registers' ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[95px_185px_125px_125px_1fr_auto] sm:items-end">
                <div>
                  <label htmlFor="scanSlaveId" className="mb-1 block text-xs text-slate-400">
                    {isTcpConn ? 'Unit ID' : 'Slave ID'}
                  </label>
                  <input
                    id="scanSlaveId"
                    type="number"
                    min={minUnitId}
                    max={maxUnitId}
                    disabled={running}
                    value={scanSlaveId}
                    onChange={(e) =>
                      setScanSlaveId(Math.max(minUnitId, Math.min(maxUnitId, Number(e.target.value) || 0)))
                    }
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                <div>
                  <label htmlFor="scanFunc" className="mb-1 block text-xs text-slate-400">
                    Функция
                  </label>
                  <select
                    id="scanFunc"
                    value={scanFunc}
                    disabled={running}
                    onChange={(e) => setScanFunc(Number(e.target.value) as 3 | 4)}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  >
                    <option value={3}>FC 03 — Holding</option>
                    <option value={4}>FC 04 — Input</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="scanStart" className="mb-1 block text-xs text-slate-400">
                    От адреса
                  </label>
                  <input
                    id="scanStart"
                    type="text"
                    disabled={running}
                    value={startAddr}
                    onChange={(e) => setStartAddr(e.target.value)}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                <div>
                  <label htmlFor="scanEnd" className="mb-1 block text-xs text-slate-400">
                    До адреса
                  </label>
                  <input
                    id="scanEnd"
                    type="text"
                    disabled={running}
                    value={endAddr}
                    onChange={(e) => setEndAddr(e.target.value)}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                <label className="inline-flex h-9 cursor-pointer items-center gap-2 text-xs text-slate-200 select-none">
                  <input
                    type="checkbox"
                    checked={onlyNonZero}
                    onChange={(e) => setOnlyNonZero(e.target.checked)}
                    className="h-4 w-4 rounded accent-cyan-400"
                  />
                  <span>Только ненулевые значения</span>
                </label>

                {running ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-red-800 bg-red-950/70 px-5 py-2 text-xs font-bold text-red-200 transition-colors hover:bg-red-900/70 whitespace-nowrap shrink-0"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Стоп
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartRegScan}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-cyan-500/80 bg-cyan-600 px-5 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-500 whitespace-nowrap shrink-0"
                  >
                    <Radar className="h-4 w-4" />
                    Сканировать
                  </button>
                )}
              </div>

              {/* Пресеты ЧРП и датчиков — 1 клик без перегрузки экрана */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-500">ЧРП:</span>
                  {VFD_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      disabled={running}
                      onClick={() => {
                        setScanTarget('vfd');
                        setScanSlaveId(cfg.slaveId);
                        setScanFunc(p.fc);
                        setStartAddr(p.start);
                        setEndAddr(p.end);
                      }}
                      className="rounded border border-[#22324a] bg-[#0e1624] px-2.5 py-1 font-mono text-[11px] text-sky-300 transition-colors hover:border-[#354f73] hover:bg-[#152236] disabled:opacity-50"
                    >
                      {p.label}
                    </button>
                  ))}
                  <span className="ml-1 text-xs text-slate-500">Датчики:</span>
                  {SENSOR_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      disabled={running}
                      onClick={() => {
                        setScanTarget('sensor');
                        setScanSlaveId(cfg.sensor.slaveId);
                        setScanFunc(p.fc);
                        setStartAddr(p.start);
                        setEndAddr(p.end);
                      }}
                      className="rounded border border-emerald-800/70 bg-[#0b1f1b] px-2.5 py-1 font-mono text-[11px] text-emerald-300 transition-colors hover:border-emerald-500/70 hover:bg-[#102d27] disabled:opacity-50"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <span className="text-xs text-slate-500">
                  Повторный скан подсветит изменившиеся регистры (было → стало)
                </span>
              </div>
            </>
          ) : mode === 'slaves' ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[120px_120px_150px_1fr_auto] sm:items-end">
              <div>
                <label htmlFor="slaveStart" className="mb-1 block text-xs text-slate-400">
                  {isTcpConn ? 'Unit ID от' : 'Slave ID от'}
                </label>
                <input
                  id="slaveStart"
                  type="number"
                  min={minUnitId}
                  max={maxUnitId}
                  disabled={running}
                  value={slaveStart}
                  onChange={(e) => setSlaveStart(Number(e.target.value) || 0)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                />
              </div>

              <div>
                <label htmlFor="slaveEnd" className="mb-1 block text-xs text-slate-400">
                  {isTcpConn ? 'Unit ID до' : 'Slave ID до'}
                </label>
                <input
                  id="slaveEnd"
                  type="number"
                  min={minUnitId}
                  max={maxUnitId}
                  disabled={running}
                  value={slaveEnd}
                  onChange={(e) => setSlaveEnd(Number(e.target.value) || 16)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                />
              </div>

              <div>
                <label htmlFor="slaveTestAddr" className="mb-1 block text-xs text-slate-400">
                  Пробный регистр
                </label>
                <input
                  id="slaveTestAddr"
                  type="text"
                  disabled={running}
                  value={slaveTestAddr}
                  onChange={(e) => setSlaveTestAddr(e.target.value)}
                  className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                />
              </div>

              <p className="pb-2 text-xs text-slate-400">
                {isTcpConn
                  ? `Последовательный опрос Unit ID через ${cfg.tcpHost}:${cfg.tcpPort} (безопасно для шлюзов TCP→RS-485). Живое устройство определяется даже при Exception.`
                  : 'Живое устройство (ЧРП или датчик) определяется даже при ответе с Exception. После поиска выберите, куда отправить ID — в ЧРП или в датчик.'}
              </p>

              {running ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center justify-center gap-2 rounded-md border border-red-800 bg-red-950/70 px-5 py-2 text-xs font-bold text-red-200 transition-colors hover:bg-red-900/70 whitespace-nowrap shrink-0"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Стоп
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStartSlaveScan}
                  className="inline-flex items-center justify-center gap-2 rounded-md border border-cyan-500/80 bg-cyan-600 px-5 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-500 whitespace-nowrap shrink-0"
                >
                  <Search className="h-4 w-4" />
                  Найти устройства
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[240px_145px_145px_85px_85px_100px_95px_auto] sm:items-end">
                <div>
                  <label htmlFor="tcpNetAdapter" className="mb-1 flex items-center justify-between text-xs text-slate-400">
                    <span>Сетевая карта ПК</span>
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => {
                        const cur = SIM_NET_ADAPTERS.find((a) => a.id === selectedAdapter) ?? SIM_NET_ADAPTERS[0];
                        setTcpStartIp(cur.startIp);
                        setTcpEndIp(cur.endIp);
                      }}
                      title="Подставить подсеть выбранного адаптера"
                      className="inline-flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-300 disabled:opacity-50"
                    >
                      <RefreshCw className="h-2.5 w-2.5" />
                      Подсеть
                    </button>
                  </label>
                  <select
                    id="tcpNetAdapter"
                    disabled={running}
                    value={selectedAdapter}
                    onChange={(e) => {
                      setSelectedAdapter(e.target.value);
                      const found = SIM_NET_ADAPTERS.find((a) => a.id === e.target.value);
                      if (found) {
                        setTcpStartIp(found.startIp);
                        setTcpEndIp(found.endIp);
                      }
                    }}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  >
                    {SIM_NET_ADAPTERS.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="tcpStartIp" className="mb-1 block text-xs text-slate-400">
                    IP от
                  </label>
                  <input
                    id="tcpStartIp"
                    type="text"
                    disabled={running}
                    value={tcpStartIp}
                    onChange={(e) => setTcpStartIp(e.target.value)}
                    placeholder="192.168.1.1"
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                <div>
                  <label htmlFor="tcpEndIp" className="mb-1 block text-xs text-slate-400">
                    IP до
                  </label>
                  <input
                    id="tcpEndIp"
                    type="text"
                    disabled={running}
                    value={tcpEndIp}
                    onChange={(e) => setTcpEndIp(e.target.value)}
                    placeholder="192.168.1.254"
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                <div>
                  <label htmlFor="tcpScanPort" className="mb-1 block text-xs text-slate-400">
                    Порт
                  </label>
                  <input
                    id="tcpScanPort"
                    type="number"
                    min={1}
                    max={65535}
                    disabled={running}
                    value={tcpScanPort}
                    onChange={(e) => setTcpScanPort(Math.max(1, Math.min(65535, Number(e.target.value) || 502)))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-2 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                <div>
                  <label htmlFor="tcpScanUnitId" className="mb-1 block text-xs text-slate-400">
                    Unit ID
                  </label>
                  <input
                    id="tcpScanUnitId"
                    type="number"
                    min={0}
                    max={255}
                    disabled={running}
                    value={tcpScanUnitId}
                    onChange={(e) => setTcpScanUnitId(Math.max(0, Math.min(255, Number(e.target.value) || 0)))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-2 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                <div>
                  <label htmlFor="tcpTestAddr" className="mb-1 block text-xs text-slate-400">
                    Регистр
                  </label>
                  <input
                    id="tcpTestAddr"
                    type="text"
                    disabled={running}
                    value={tcpTestAddr}
                    onChange={(e) => setTcpTestAddr(e.target.value)}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                <div>
                  <label htmlFor="tcpTimeoutMs" className="mb-1 block text-xs text-slate-400">
                    Таймаут (мс)
                  </label>
                  <input
                    id="tcpTimeoutMs"
                    type="number"
                    min={80}
                    max={2000}
                    step={20}
                    disabled={running}
                    value={tcpTimeoutMs}
                    onChange={(e) => setTcpTimeoutMs(Math.max(80, Math.min(2000, Number(e.target.value) || 220)))}
                    className="w-full rounded border border-[#2b3d58] bg-[#090e17] px-2 py-2 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                {running ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-red-800 bg-red-950/70 px-4 py-2 text-xs font-bold text-red-200 transition-colors hover:bg-red-900/70 whitespace-nowrap shrink-0"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Стоп
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartTcpScan}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-cyan-500/80 bg-cyan-600 px-4 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-500 whitespace-nowrap shrink-0"
                  >
                    <Network className="h-4 w-4" />
                    Искать по IP
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                <label className="inline-flex cursor-pointer items-center gap-2 text-slate-200 select-none">
                  <input
                    type="checkbox"
                    checked={tcpRecognize}
                    disabled={running}
                    onChange={(e) => setTcpRecognize(e.target.checked)}
                    className="h-4 w-4 rounded accent-cyan-400"
                  />
                  <span>Распознавать модель (FC43 + база ПК)</span>
                </label>
                <span>
                  1 TCP-сокет на IP (без перегрузки ПЛК) · авто-резерв Unit ID 255 / 0 · определение шлюзов TCP→RS-485
                </span>
              </div>
            </div>
          )}

          {/* Прогресс и статус */}
          <div className="mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-[#070b12] border border-[#1d2a3d]">
            <div
              className="h-full bg-cyan-400 transition-[width] duration-150"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
            <span
              className={
                statusLine.tone === 'ok'
                  ? 'text-emerald-400'
                  : statusLine.tone === 'err'
                  ? 'text-red-400'
                  : statusLine.tone === 'run'
                  ? 'text-sky-400'
                  : 'text-slate-400'
              }
            >
              {statusLine.text}
            </span>
            {total > 0 && (
              <span className="tabular-nums text-slate-500">
                {progress} / {total} ({pct}%)
              </span>
            )}
          </div>
        </section>

        {/* Таблица найденных регистров или устройств */}
        <section className="overflow-hidden rounded-lg border border-[#1e2c40] bg-[#101722]">
          <div className="flex items-center justify-between border-b border-[#1d2a3d] px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-100">
              {mode === 'registers'
                ? `Найденные регистры (${isTcpConn ? 'Unit ID' : 'Slave ID'} ${scanSlaveId})`
                : mode === 'slaves'
                ? isTcpConn
                  ? `Найденные Unit ID на шлюзе ${cfg.tcpHost}:${cfg.tcpPort}`
                  : 'Найденные устройства на шине RS-485'
                : 'Найденные устройства Modbus TCP в локальной сети'}
            </h2>
            <span className="font-mono text-xs tabular-nums text-slate-400">
              {mode === 'registers'
                ? `Показано ${visibleRegs.length} из ${regResults.length}`
                : mode === 'slaves'
                ? `Найдено: ${slaveResults.length}`
                : `Найдено узлов: ${tcpResults.length}`}
            </span>
          </div>

          <div className="max-h-[480px] overflow-auto bg-[#070b12]">
            {mode === 'registers' ? (
              visibleRegs.length === 0 ? (
                <div className="px-6 py-12 text-center text-sm text-slate-400">
                  {regResults.length > 0
                    ? 'Все найденные регистры равны 0. Снимите галочку «Только ненулевые значения», чтобы увидеть их.'
                    : 'Укажите Slave/Unit ID, выберите пресет (ЧРП или датчик) и нажмите «Сканировать». Сканер читает блоками по 8 адресов и сам обходит пустые пропуски.'}
                </div>
              ) : (
                <table className="w-full border-collapse font-mono text-xs">
                  <thead>
                    <tr className="sticky top-0 border-b border-[#1e2c40] bg-[#0e1623] text-left font-sans text-[11px] font-semibold text-slate-400">
                      <th className="px-4 py-2.5">Адрес (HEX / DEC)</th>
                      <th className="px-4 py-2.5">Значение (DEC)</th>
                      <th className="px-4 py-2.5">HEX</th>
                      <th className="px-4 py-2.5">÷100 (Гц / В / А)</th>
                      <th className="px-4 py-2.5">Изменение</th>
                      <th className="px-4 py-2.5 text-right">Подставить в HMI</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRegs.map((row) => (
                      <tr
                        key={row.address}
                        className={`border-b border-[#131d2d] transition-colors hover:bg-[#0f1827] ${
                          row.changed ? 'bg-amber-500/10' : ''
                        }`}
                      >
                        <td className="px-4 py-2 tabular-nums">
                          <span className="font-semibold text-slate-100">{row.addrHex}</span>{' '}
                          <span className="text-slate-500">({row.address})</span>
                        </td>
                        <td className="px-4 py-2 tabular-nums text-slate-100">{row.value}</td>
                        <td className="px-4 py-2 tabular-nums text-slate-400">{row.valueHex}</td>
                        <td className="px-4 py-2 tabular-nums text-cyan-400">{(row.value / 100).toFixed(2)}</td>
                        <td className="px-4 py-2 tabular-nums">
                          {row.changed && row.prevValue !== undefined ? (
                            <span className="font-semibold text-amber-400">
                              {row.prevValue} → {row.value}
                            </span>
                          ) : row.prevValue !== undefined ? (
                            <span className="text-slate-500">без изм.</span>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onApplyFreqRegister(row.addrHex, row.funcCode === 4 ? '04' : '03')}
                              className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-[#132234] px-2.5 py-1 font-sans text-[11px] font-medium text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-[#19304a] whitespace-nowrap"
                            >
                              В ЧРП (частота)
                              <ArrowRight className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={onGoToSensorParams}
                              className="inline-flex items-center gap-1 rounded border border-emerald-500/50 bg-[#0e2620] px-2.5 py-1 font-sans text-[11px] font-medium text-emerald-200 transition-colors hover:border-emerald-400 hover:bg-[#13352c] whitespace-nowrap"
                            >
                              В регистры датчика
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : mode === 'slaves' ? (
              slaveResults.length === 0 ? (
                <div className="px-6 py-12 text-center text-sm text-slate-400">
                  Нажмите «Найти устройства», чтобы просканировать диапазон {isTcpConn ? 'Unit ID за TCP-шлюзом' : 'Slave ID на шине RS-485'}.
                </div>
              ) : (
                <table className="w-full border-collapse font-mono text-xs">
                  <thead>
                    <tr className="sticky top-0 border-b border-[#1e2c40] bg-[#0e1623] text-left font-sans text-[11px] font-semibold text-slate-400">
                      <th className="px-4 py-2.5">{isTcpConn ? 'Unit ID' : 'Slave ID'}</th>
                      <th className="px-4 py-2.5">Статус ответа / Подсказка</th>
                      <th className="px-4 py-2.5">Задержка</th>
                      <th className="px-4 py-2.5">Пробный регистр</th>
                      <th className="px-4 py-2.5 text-right">Назначить устройство</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slaveResults.map((s) => {
                      const knownHit = busScanHits.find((h) => h.slaveId === s.slaveId);
                      const isKnownSensor = knownHit?.recognizedKind === 'sensor';
                      const isKnownVfd = knownHit?.recognizedKind === 'vfd';
                      return (
                        <tr key={s.slaveId} className="border-b border-[#131d2d] hover:bg-[#0f1827]">
                          <td className="px-4 py-2.5 font-semibold text-cyan-400 tabular-nums">ID {s.slaveId}</td>
                          <td className="px-4 py-2.5 font-sans">
                            <span className="text-emerald-300">{s.status}</span>
                            {knownHit && (
                              <span
                                className={`ml-2 text-[11px] font-semibold ${
                                  isKnownSensor
                                    ? 'text-emerald-400'
                                    : isKnownVfd
                                    ? 'text-sky-400'
                                    : 'text-slate-400'
                                }`}
                              >
                                · {isKnownSensor ? 'Датчик' : isKnownVfd ? 'ЧРП' : 'Устройство'}
                                {knownHit.recognizedName ? `: ${knownHit.recognizedName}` : ''}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 tabular-nums text-slate-300">{s.latencyMs} мс</td>
                          <td className="px-4 py-2.5 tabular-nums text-slate-300">{s.sampleValue}</td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => onApplySlaveId(s.slaveId)}
                                title="Назначить как ID частотного преобразователя (ЧРП)"
                                className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-[#132234] px-2.5 py-1 font-sans text-[11px] font-semibold text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-[#19304a] whitespace-nowrap"
                              >
                                В ЧРП
                                <ArrowRight className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onApplySensorSlaveId(s.slaveId)}
                                title="Назначить как независимый ID датчика"
                                className="inline-flex items-center gap-1 rounded border border-emerald-500/60 bg-[#0e2620] px-2.5 py-1 font-sans text-[11px] font-semibold text-emerald-200 transition-colors hover:border-emerald-400 hover:bg-[#13352c] whitespace-nowrap"
                              >
                                В датчик
                                <ArrowRight className="h-3 w-3" />
                              </button>
                              {onApplyIoSlaveId && (
                                <button
                                  type="button"
                                  onClick={() => onApplyIoSlaveId(s.slaveId)}
                                  title="Открыть в панели модулей ввода-вывода (DO/DI/AI)"
                                  className="inline-flex items-center gap-1 rounded border border-violet-500/60 bg-[#1e1538] px-2.5 py-1 font-sans text-[11px] font-semibold text-violet-200 transition-colors hover:border-violet-400 hover:bg-[#2c1d52] whitespace-nowrap"
                                >
                                  В модули I/O
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )
            ) : tcpResults.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-400">
                Выберите сетевую карту ПК (подсеть подставится автоматически) и нажмите «Искать по IP», чтобы найти ЧРП, модули I/O, датчики и шлюзы Modbus TCP без предварительного подключения.
              </div>
            ) : (
              <table className="w-full border-collapse font-mono text-xs">
                <thead>
                  <tr className="sticky top-0 border-b border-[#1e2c40] bg-[#0e1623] text-left font-sans text-[11px] font-semibold text-slate-400">
                    <th className="px-4 py-2.5">IP : Порт</th>
                    <th className="px-4 py-2.5">Unit ID</th>
                    <th className="px-4 py-2.5">Статус / Распознанная модель</th>
                    <th className="px-4 py-2.5">Отклик</th>
                    <th className="px-4 py-2.5">Регистр</th>
                    <th className="px-4 py-2.5 text-right">Подключиться и назначить</th>
                  </tr>
                </thead>
                <tbody>
                  {tcpResults.map((item) => {
                    const isIo = item.recognizedKind === 'io';
                    const isSensor = item.recognizedKind === 'sensor';
                    const isVfd = item.recognizedKind === 'vfd';
                    return (
                      <tr key={`${item.ip}:${item.port}`} className="border-b border-[#131d2d] hover:bg-[#0f1827]">
                        <td className="px-4 py-2.5 font-semibold text-cyan-300 tabular-nums">
                          {item.ip}:{item.port}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-slate-200">
                          {item.isGateway ? '— (шлюз)' : `ID ${item.unitId}`}
                        </td>
                        <td className="px-4 py-2.5 font-sans">
                          <span className={item.isGateway ? 'text-amber-300' : 'text-emerald-300'}>{item.status}</span>
                          {item.recognizedName && (
                            <span
                              className={`ml-2 text-[11px] font-semibold ${
                                isIo
                                  ? 'text-violet-300'
                                  : isSensor
                                  ? 'text-emerald-400'
                                  : isVfd
                                  ? 'text-sky-400'
                                  : 'text-amber-300'
                              }`}
                            >
                              · {item.recognizedName}
                              {item.recognizedSource ? ` [${item.recognizedSource}]` : ''}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-slate-300">{item.latencyMs} мс</td>
                        <td className="px-4 py-2.5 tabular-nums text-slate-300">{item.sampleValue}</td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onConnectTcpTarget(item.ip, item.port, item.isGateway ? 1 : item.unitId, 'io')}
                              title="Подключиться по TCP и открыть панель модулей ввода-вывода (DO/DI/AI)"
                              className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 font-sans text-[11px] font-semibold transition-colors whitespace-nowrap ${
                                isIo
                                  ? 'border-violet-400 bg-violet-700/80 text-violet-50 shadow-[0_0_10px_rgba(139,92,246,0.35)] hover:bg-violet-600'
                                  : 'border-violet-500/60 bg-[#1e1538] text-violet-200 hover:border-violet-400 hover:bg-[#2c1d52]'
                              }`}
                            >
                              В модули I/O
                              <ArrowRight className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onConnectTcpTarget(item.ip, item.port, item.isGateway ? 1 : item.unitId, 'vfd')}
                              title="Подключиться по TCP и открыть управление ЧРП"
                              className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-[#132234] px-2.5 py-1 font-sans text-[11px] font-semibold text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-[#19304a] whitespace-nowrap"
                            >
                              В ЧРП
                              <ArrowRight className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onConnectTcpTarget(item.ip, item.port, item.isGateway ? 1 : item.unitId, 'sensor')
                              }
                              title="Подключиться по TCP и открыть датчики Modbus"
                              className="inline-flex items-center gap-1 rounded border border-emerald-500/60 bg-[#0e2620] px-2.5 py-1 font-sans text-[11px] font-semibold text-emerald-200 transition-colors hover:border-emerald-400 hover:bg-[#13352c] whitespace-nowrap"
                            >
                              В датчик
                              <ArrowRight className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onConnectTcpTarget(item.ip, item.port, item.isGateway ? 1 : item.unitId, 'gateway');
                                setMode('slaves');
                                setSlaveStart(1);
                                setSlaveEnd(16);
                                setStatusLine({
                                  text: `Подключено к ${item.ip}:${item.port}. Нажмите «Найти устройства» для поиска Unit ID за шлюзом.`,
                                  tone: 'ok',
                                });
                              }}
                              title="Подключиться к этому IP и переключиться на поиск Unit ID за шлюзом"
                              className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 font-sans text-[11px] font-semibold transition-colors whitespace-nowrap ${
                                item.isGateway
                                  ? 'border-amber-500/70 bg-amber-950/60 text-amber-200 hover:border-amber-400 hover:bg-amber-900/60'
                                  : 'border-[#2c405c] bg-[#142033] text-slate-200 hover:border-cyan-400/70 hover:bg-[#1c2e48]'
                              }`}
                            >
                              Искать Unit ID
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
