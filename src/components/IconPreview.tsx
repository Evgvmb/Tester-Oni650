import { useEffect, useRef } from 'react';

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function clampU8(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function blend(dst: Rgba, src: Rgba): Rgba {
  const sa = src.a / 255;
  const da = dst.a / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: clampU8((src.r * sa + dst.r * da * (1 - sa)) / outA),
    g: clampU8((src.g * sa + dst.g * da * (1 - sa)) / outA),
    b: clampU8((src.b * sa + dst.b * da * (1 - sa)) / outA),
    a: clampU8(outA * 255),
  };
}

function roundedRectSDF(px: number, py: number, cx: number, cy: number, hw: number, hh: number, r: number): number {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function IconPreview({ displaySize = 64 }: { displaySize?: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 64;
    const img = ctx.createImageData(size, size);
    const c = size / 2;

    const chassisOuter: Rgba = { r: 20, g: 30, b: 46, a: 255 };
    const chassisBevel: Rgba = { r: 56, g: 75, b: 102, a: 255 };
    const screenBg: Rgba = { r: 8, g: 13, b: 22, a: 255 };
    const gridCol: Rgba = { r: 24, g: 40, b: 62, a: 255 };
    const ledGreen: Rgba = { r: 16, g: 185, b: 129, a: 255 };
    const accentBar: Rgba = { r: 14, g: 165, b: 233, a: 255 };

    const waveSamples = 180;
    const waveX: number[] = [];
    const waveY: number[] = [];
    for (let i = 0; i < waveSamples; i++) {
      const t = i / (waveSamples - 1);
      waveX.push(13.0 + t * 38.0);
      waveY.push(35.5 - Math.sin(t * 2 * Math.PI) * 11.5);
    }

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const dOuter = roundedRectSDF(px, py, c, c, 29, 29, 9);
        if (dOuter > 1.0) continue;

        let col: Rgba = {
          r: chassisOuter.r,
          g: chassisOuter.g,
          b: chassisOuter.b,
          a: clampU8((1 - Math.max(0, dOuter)) * 255),
        };

        if (dOuter <= 0 && dOuter >= -2.4) {
          col = blend(col, { ...chassisBevel, a: 215 });
        }

        if (py >= 9 && py <= 13 && px >= 12 && px <= 34) {
          col = blend(col, { ...accentBar, a: 220 });
        }

        const dLed = Math.hypot(px - 49, py - 11);
        if (dLed <= 3) {
          col = blend(col, { ...ledGreen, a: clampU8((3 - dLed) * 255) });
        }

        const dScreen = roundedRectSDF(px, py, 32, 35.5, 22, 17.5, 4);
        if (dScreen <= 0.5) {
          col = blend(col, { ...screenBg, a: clampU8((0.5 - Math.max(-0.5, dScreen)) * 255) });
          if (dScreen < -1) {
            if (
              Math.abs(py - 35.5) < 0.55 ||
              Math.abs(px - 32) < 0.55 ||
              Math.abs(px - 21) < 0.45 ||
              Math.abs(px - 43) < 0.45
            ) {
              col = blend(col, gridCol);
            }
          }

          let minDist = 1e9;
          for (let i = 0; i < waveSamples - 1; i++) {
            const d = distToSegment(px, py, waveX[i], waveY[i], waveX[i + 1], waveY[i + 1]);
            if (d < minDist) minDist = d;
          }
          if (minDist < 5.5) {
            const glow = Math.exp(-(minDist * minDist) / 7.5);
            col = blend(col, { r: 6, g: 182, b: 212, a: clampU8(glow * 140) });
          }
          if (minDist < 2.2) {
            const core = Math.max(0, Math.min(1, (2.2 - minDist) / 1.1));
            col = blend(col, { r: 56, g: 232, b: 248, a: clampU8(core * 255) });
          }
        } else if (dScreen <= 1.6) {
          col = blend(col, { r: 45, g: 66, b: 94, a: 200 });
        }

        if (py >= 55.5 && py <= 57.5) {
          if ((px >= 16 && px <= 22) || (px >= 29 && px <= 35) || (px >= 42 && px <= 48)) {
            col = blend(col, { r: 71, g: 85, b: 105, a: 220 });
          }
        }

        const idx = (y * size + x) * 4;
        img.data[idx] = col.r;
        img.data[idx + 1] = col.g;
        img.data[idx + 2] = col.b;
        img.data[idx + 3] = col.a;
      }
    }

    ctx.putImageData(img, 0, 0);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={64}
      height={64}
      style={{ width: displaySize, height: displaySize }}
      className="block shrink-0"
      aria-label="Предпросмотр иконки app.ico"
    />
  );
}
