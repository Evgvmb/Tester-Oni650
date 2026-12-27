import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

const PWA_ROOT_FILES = [
  'app.js',
  'app.css',
  'manifest.json',
  'sw.js',
  'icon-192.png',
  'icon-512.png',
  'apple-touch-icon.png',
  'icon.svg',
  'gen_icons.html',
];

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'serve-standalone-pwa-dev',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const pathname = (req.url || '').split('?')[0];
            if (pathname === '/app.css' || pathname === '/app.js' || pathname === '/sw.js' || pathname === '/manifest.json') {
              const filePath = path.resolve(import.meta.dirname, pathname.slice(1));
              if (fs.existsSync(filePath)) {
                const mime = pathname.endsWith('.css')
                  ? 'text/css; charset=utf-8'
                  : pathname.endsWith('.json')
                  ? 'application/manifest+json; charset=utf-8'
                  : 'application/javascript; charset=utf-8';
                res.setHeader('Content-Type', mime);
                res.setHeader('Cache-Control', 'no-cache');
                res.end(fs.readFileSync(filePath));
                return;
              }
            }
            next();
          });
        },
      },
      {
        name: 'copy-standalone-pwa-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          if (!fs.existsSync(distDir)) return;

          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }

          for (const file of PWA_ROOT_FILES) {
            const from = path.resolve(import.meta.dirname, file);
            const to = path.resolve(distDir, file);
            if (fs.existsSync(from)) {
              fs.copyFileSync(from, to);
            }
          }
        },
      },
    ],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
