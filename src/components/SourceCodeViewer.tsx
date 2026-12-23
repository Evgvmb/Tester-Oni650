import { useState } from 'react';
import { Check, Copy, Download, FileCode2, FolderTree, Terminal } from 'lucide-react';
import { GO_PROJECT_FILES } from '../go-project/files';
import { IconPreview } from './IconPreview';

interface SourceCodeViewerProps {
  onDownloadZip: () => void;
}

export function SourceCodeViewer({ onDownloadZip }: SourceCodeViewerProps) {
  const [activePath, setActivePath] = useState<string>(GO_PROJECT_FILES[0].path);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const activeFile = GO_PROJECT_FILES.find((f) => f.path === activePath) ?? GO_PROJECT_FILES[0];
  const lines = activeFile.content.split('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = activeFile.content;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedPath(activeFile.path);
    window.setTimeout(() => setCopiedPath(null), 1400);
  };

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-4 sm:px-6">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[310px_1fr]">
        {/* Левая колонка: Дерево файлов, превью иконки и инструкция сборки */}
        <aside className="flex flex-col gap-4">
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-3 flex items-center gap-2 border-b border-[#1d2a3d] pb-2">
              <FolderTree className="h-4 w-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-slate-100">Структура проекта (modbus-vfd-sensor-lab/)</h2>
            </div>

            <div className="space-y-1">
              {GO_PROJECT_FILES.map((file) => {
                const selected = file.path === activeFile.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setActivePath(file.path)}
                    className={`flex w-full items-start gap-2.5 rounded-md border px-3 py-2 text-left transition-colors ${
                      selected
                        ? 'border-cyan-500/60 bg-cyan-950/40 text-cyan-100'
                        : 'border-transparent bg-transparent text-slate-300 hover:bg-[#162030]'
                    }`}
                  >
                    <FileCode2 className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? 'text-cyan-400' : 'text-slate-500'}`} />
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-semibold truncate">{file.path}</div>
                      <div className="mt-0.5 text-[11px] text-slate-400 line-clamp-2">{file.summary}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={onDownloadZip}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-md border border-cyan-500/80 bg-cyan-600 px-3 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-500"
            >
              <Download className="h-4 w-4" />
              Скачать весь проект (.zip)
            </button>
          </section>

          {/* Превью процедурной иконки app.ico */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <h3 className="mb-3 border-b border-[#1d2a3d] pb-2 text-sm font-semibold text-slate-100">
              Иконка app.ico (gen_icon.go)
            </h3>
            <div className="flex items-center gap-4">
              <div className="flex items-center justify-center rounded-md border border-[#24364f] bg-[#070b12] p-2.5">
                <IconPreview displaySize={64} />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <div className="rounded border border-[#24364f] bg-[#070b12] p-1">
                    <IconPreview displaySize={24} />
                  </div>
                  <span className="font-mono text-xs text-slate-300">24×24 · Панель задач</span>
                </div>
                <p className="text-xs text-slate-400">
                  Генерируется автоматически при запуске <span className="font-mono text-slate-200">build.bat</span> и
                  вшивается в .exe через <span className="font-mono text-slate-200">rsrc</span>.
                </p>
              </div>
            </div>
          </section>

          {/* Инструкция сборки */}
          <section className="rounded-lg border border-[#1e2c40] bg-[#101722] p-4">
            <div className="mb-2.5 flex items-center gap-2 border-b border-[#1d2a3d] pb-2">
              <Terminal className="h-4 w-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-slate-100">Сборка на Windows 10/11</h3>
            </div>
            <ol className="space-y-2 text-xs text-slate-300 list-decimal pl-4">
              <li>Установите Go 1.22+ (GCC/MinGW не требуется — сборка без CGO).</li>
              <li>
                Для встраивания иконки выполните один раз:
                <div className="mt-1 rounded border border-[#1f2f45] bg-[#070b12] px-2 py-1.5 font-mono text-[11px] text-cyan-300 select-all">
                  go install github.com/akavel/rsrc@latest
                </div>
              </li>
              <li>
                Распакуйте архив (или склонируйте репозиторий) и запустите{' '}
                <span className="font-mono text-slate-100">build.bat</span> двойным кликом — соберётся портативный{' '}
                <span className="font-mono text-slate-100">modbus-vfd-sensor-lab.exe</span>.
              </li>
              <li>
                Для сборки установщика <span className="font-mono text-slate-100">Setup.exe</span> установите Inno Setup
                6: <span className="font-mono text-slate-100">build.bat</span> автоматически скомпилирует{' '}
                <span className="font-mono text-slate-100">installer.iss</span> в{' '}
                <span className="font-mono text-slate-100">Output\Modbus-VFD-Sensor-Lab-Setup.exe</span>.
              </li>
            </ol>
          </section>
        </aside>

        {/* Правая колонка: Просмотрщик исходного кода */}
        <section className="flex flex-col overflow-hidden rounded-lg border border-[#1e2c40] bg-[#101722] min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a3d] px-4 py-3">
            <div className="min-w-0">
              <div className="font-mono text-sm font-semibold text-slate-100">{activeFile.path}</div>
              <div className="text-xs text-slate-400">
                {activeFile.summary} · {lines.length} строк
              </div>
            </div>

            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3c57] bg-[#172233] px-3 py-1.5 text-xs font-semibold text-slate-100 transition-colors hover:bg-[#1f2e45] whitespace-nowrap shrink-0"
            >
              {copiedPath === activeFile.path ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedPath === activeFile.path ? 'Скопировано' : 'Копировать файл'}
            </button>
          </div>

          <div className="max-h-[680px] overflow-auto bg-[#070b12] p-4 font-mono text-xs leading-relaxed">
            <table className="w-full border-collapse">
              <tbody>
                {lines.map((line, idx) => (
                  <tr key={idx} className="hover:bg-[#0f1726]">
                    <td className="w-10 select-none pr-4 text-right align-top tabular-nums text-slate-600">
                      {idx + 1}
                    </td>
                    <td className="whitespace-pre text-slate-200">{line || ' '}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
