import goModContent from '../../oni-a650-tester/go.mod?raw';
import buildBatContent from '../../oni-a650-tester/build.bat?raw';
import installerIssContent from '../../oni-a650-tester/installer.iss?raw';
import genIconGoContent from '../../oni-a650-tester/gen_icon.go?raw';
import mainGoContent from '../../oni-a650-tester/main.go?raw';
import simulatorGoContent from '../../oni-a650-tester/simulator.go?raw';
import embeddedIndexHtmlContent from '../../oni-a650-tester/index.html?raw';

export interface ProjectFile {
  path: string;
  language: 'go' | 'batch' | 'html' | 'gomod' | 'iss';
  summary: string;
  content: string;
  crlf?: boolean;
  bom?: boolean;
}

const normalizeDisplay = (raw: string) => raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

export const GO_PROJECT_FILES: ProjectFile[] = [
  {
    path: 'go.mod',
    language: 'gomod',
    summary: 'Зависимости Go (go-webview2, goburrow/modbus, go.bug.st/serial)',
    content: normalizeDisplay(goModContent),
  },
  {
    path: 'build.bat',
    language: 'batch',
    summary: 'Скрипт сборки modbus-vfd-sensor-lab.exe и установщика через Inno Setup',
    content: normalizeDisplay(buildBatContent),
    crlf: true,
  },
  {
    path: 'installer.iss',
    language: 'iss',
    summary: 'Сценарий Inno Setup 6 для сборки установщика Modbus-VFD-Sensor-Lab-Setup.exe',
    content: normalizeDisplay(installerIssContent),
    crlf: true,
    bom: true,
  },
  {
    path: 'gen_icon.go',
    language: 'go',
    summary: 'Генератор индустриальной иконки app.ico (64×64, 32-bit BGRA)',
    content: normalizeDisplay(genIconGoContent),
  },
  {
    path: 'main.go',
    language: 'go',
    summary: 'WebView2 окно, HTTP/SSE сервер, sync.Mutex Modbus RTU/TCP, ЧРП, датчики и сканер',
    content: normalizeDisplay(mainGoContent),
  },
  {
    path: 'simulator.go',
    language: 'go',
    summary: 'Цифровой двойник из снимков регистров (статика + живая физика), захват снимков и локальный Modbus TCP-сервер',
    content: normalizeDisplay(simulatorGoContent),
  },
  {
    path: 'index.html',
    language: 'html',
    summary: 'Встраиваемый через go:embed офлайн HMI для ЧРП, датчиков LFT2800 / Кориолис, сканера и симулятора',
    content: normalizeDisplay(embeddedIndexHtmlContent),
  },
];
