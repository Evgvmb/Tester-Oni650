import { BUILD_BAT_CONTENT, GEN_ICON_GO_CONTENT, GO_MOD_CONTENT } from './otherFiles';
import { MAIN_GO_CONTENT } from './mainGo';
import { EMBEDDED_INDEX_HTML_CONTENT } from './embeddedHtml';

export interface ProjectFile {
  path: string;
  language: 'go' | 'batch' | 'html' | 'gomod';
  summary: string;
  content: string;
  crlf?: boolean;
}

export const GO_PROJECT_FILES: ProjectFile[] = [
  {
    path: 'go.mod',
    language: 'gomod',
    summary: 'Зависимости Go (go-webview2, goburrow/modbus, go.bug.st/serial)',
    content: GO_MOD_CONTENT,
  },
  {
    path: 'build.bat',
    language: 'batch',
    summary: 'Скрипт сборки .exe для Windows с иконкой и обязательной паузой',
    content: BUILD_BAT_CONTENT,
    crlf: true,
  },
  {
    path: 'gen_icon.go',
    language: 'go',
    summary: 'Генератор индустриальной иконки ЧРП app.ico (64×64, 32-bit BGRA)',
    content: GEN_ICON_GO_CONTENT,
  },
  {
    path: 'main.go',
    language: 'go',
    summary: 'WebView2 окно, HTTP/SSE сервер, sync.Mutex Modbus RTU, сниффер и сканер',
    content: MAIN_GO_CONTENT,
  },
  {
    path: 'index.html',
    language: 'html',
    summary: 'Встраиваемый через go:embed офлайн HMI + экран сканера Modbus',
    content: EMBEDDED_INDEX_HTML_CONTENT,
  },
];
