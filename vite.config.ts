import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { build as esbuildBuild } from 'esbuild';
import { resolve } from 'node:path';

function serviceWorkerPlugin(): Plugin {
  return {
    name: 'family-app-sw',
    configureServer(server) {
      server.middlewares.use('/sw.js', async (_req, res) => {
        const result = await esbuildBuild({
          entryPoints: [resolve(__dirname, 'src/web/pwa/sw.ts')],
          bundle: true,
          write: false,
          format: 'iife',
          target: 'es2022',
        });
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Service-Worker-Allowed', '/');
        res.end(result.outputFiles[0].text);
      });
    },
    async closeBundle() {
      await esbuildBuild({
        entryPoints: [resolve(__dirname, 'src/web/pwa/sw.ts')],
        bundle: true,
        minify: true,
        format: 'iife',
        target: 'es2022',
        outfile: resolve(__dirname, 'dist/sw.js'),
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const includeSokcho = mode !== 'prd' && mode !== 'preview';

  return {
    define: {
      __INCLUDE_SOKCHO__: JSON.stringify(includeSokcho),
    },
    plugins: [react(), tailwindcss(), serviceWorkerPlugin()],
    test: {
      include: ['**/*.test.ts'],
    },
    server: {
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:8787',
          changeOrigin: true,
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              if (proxyReq.getHeader('origin')) {
                proxyReq.setHeader('origin', 'http://127.0.0.1:8787');
              }
            });
          },
        },
      },
    },
  };
});
