import { useEffect, useRef } from 'react';

export interface TrendSample {
  freq: number;
  curr: number | null;
}

interface TrendChartProps {
  points: TrendSample[];
  maxFreqHz: number;
  onClear: () => void;
}

export function TrendChart({ points, maxFreqHz, onClear }: TrendChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const padL = 38;
    const padR = 38;
    const padT = 10;
    const padB = 16;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    ctx.fillStyle = '#060a10';
    ctx.fillRect(padL, padT, plotW, plotH);

    ctx.strokeStyle = '#152236';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
    }
    for (let i = 0; i <= 6; i++) {
      const x = padL + (plotW * i) / 6;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
    }

    const maxF = Math.max(maxFreqHz || 50, ...points.map((p) => p.freq || 0));
    const maxC = Math.max(5, ...points.map((p) => (p.curr ?? 0) * 1.2));

    ctx.font = '10px Consolas, monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.textAlign = 'right';
    ctx.fillText(maxF.toFixed(0), padL - 4, padT + 8);
    ctx.fillText((maxF / 2).toFixed(0), padL - 4, padT + plotH / 2 + 3);
    ctx.fillText('0', padL - 4, padT + plotH);

    ctx.fillStyle = '#fbbf24';
    ctx.textAlign = 'left';
    ctx.fillText(maxC.toFixed(1), padL + plotW + 4, padT + 8);
    ctx.fillText((maxC / 2).toFixed(1), padL + plotW + 4, padT + plotH / 2 + 3);
    ctx.fillText('0.0', padL + plotW + 4, padT + plotH);

    if (points.length < 2) {
      ctx.fillStyle = '#475569';
      ctx.textAlign = 'center';
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillText(
        'Включите автоопрос или нажмите «СЧИТАТЬ ВСЁ» для построения графика частоты и тока',
        padL + plotW / 2,
        padT + plotH / 2 + 4
      );
      return;
    }

    const stepX = plotW / Math.max(1, points.length - 1);

    ctx.beginPath();
    points.forEach((pt, idx) => {
      const x = padL + idx * stepX;
      const y = padT + plotH - (Math.max(0, pt.freq) / maxF) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.lineTo(padL + (points.length - 1) * stepX, padT + plotH);
    ctx.lineTo(padL, padT + plotH);
    ctx.closePath();
    ctx.fillStyle = 'rgba(34, 211, 238, 0.10)';
    ctx.fill();

    const hasCurr = points.some((p) => p.curr !== null);
    if (hasCurr) {
      ctx.beginPath();
      let started = false;
      points.forEach((pt, idx) => {
        if (pt.curr === null) return;
        const x = padL + idx * stepX;
        const y = padT + plotH - (Math.max(0, pt.curr) / maxC) * plotH;
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      });
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
  }, [points, maxFreqHz]);

  const last = points[points.length - 1];

  return (
    <div className="mt-3 rounded-md border border-[#1f2f45] bg-[#070b12] p-2.5">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-4 font-mono text-[11px]">
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <span className="inline-block h-2 w-2 rounded-xs bg-cyan-400" />
            Частота (Гц):{' '}
            <strong className="text-cyan-400">{last ? `${last.freq.toFixed(2)} Гц` : '—'}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <span className="inline-block h-2 w-2 rounded-xs bg-amber-400" />
            Ток (А):{' '}
            <strong className="text-amber-400">
              {last && last.curr !== null ? `${last.curr.toFixed(1)} А` : '—'}
            </strong>
          </span>
          <span className="text-slate-500">Точек: {points.length}</span>
        </div>
        <button
          type="button"
          onClick={onClear}
          className="rounded border border-[#2a3c57] bg-[#141f30] px-2 py-0.5 text-[11px] font-medium text-slate-300 transition-colors hover:bg-[#1e2f47]"
        >
          Очистить график
        </button>
      </div>
      <canvas ref={canvasRef} width={920} height={120} className="block h-[120px] w-full" />
    </div>
  );
}
