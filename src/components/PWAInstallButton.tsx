import { useEffect, useState } from 'react';
import { Download, Share, WifiOff, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        title="Установить Modbus VFD & Sensor Lab как приложение (PWA)"
        className={`inline-flex items-center justify-center gap-1.5 rounded-md border border-orange-400/75 bg-orange-600 font-bold text-slate-950 transition-colors hover:bg-orange-500 whitespace-nowrap shrink-0 ${
          compact ? 'min-h-[38px] px-2.5 py-1.5 text-xs' : 'px-3 py-1.5 text-xs'
        }`}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>{compact ? 'PWA' : 'Установить PWA'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="Установить Modbus VFD & Sensor Lab на экран «Домой» (iOS)"
          className={`inline-flex items-center justify-center gap-1.5 rounded-md border border-orange-400/60 bg-orange-950/60 font-semibold text-orange-200 transition-colors hover:bg-orange-950/90 whitespace-nowrap shrink-0 ${
            compact ? 'min-h-[38px] px-2.5 py-1.5 text-xs' : 'px-3 py-1.5 text-xs'
          }`}
        >
          <Share className="h-3.5 w-3.5 shrink-0" />
          <span>{compact ? 'iOS' : 'На экран iOS'}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
            <div className="w-full max-w-sm rounded-xl border border-[#243651] bg-[#0e1624] p-5 text-slate-100 shadow-2xl">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-base font-bold text-slate-50">Установка Modbus VFD & Sensor Lab на iOS</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Закрыть"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#243651] text-slate-300 hover:bg-[#17253b]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-sm leading-relaxed text-slate-300">
                <li>
                  1. Нажмите кнопку <strong className="text-sky-300">«Поделиться»</strong> в нижней панели Safari.
                </li>
                <li>
                  2. Прокрутите список вниз и выберите{' '}
                  <strong className="text-orange-300">«На экран „Домой“»</strong>.
                </li>
                <li>3. Нажмите «Добавить» — приложение будет работать автономно в полноэкранном режиме.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full min-h-[44px] rounded-lg border border-cyan-500/60 bg-cyan-600/20 py-2 text-sm font-semibold text-cyan-200 hover:bg-cyan-600/30"
              >
                Понятно
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-16 left-3 right-3 z-40 flex items-center justify-center gap-2 rounded-lg border border-amber-500/50 bg-[#1c1609]/95 px-3 py-2 text-xs font-semibold text-amber-200 shadow-lg backdrop-blur-sm md:bottom-4 md:left-4 md:right-auto"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
      <span>Автономный режим (офлайн) — приложение работает из кэша PWA</span>
    </div>
  );
}
