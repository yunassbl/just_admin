import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const { VITE_APP_MODE } = loadEnv(mode, process.cwd());

  return {
    plugins: [
      react(),
      {
        name: 'asset-license-notices',
        apply: 'build',
        generateBundle() {
          const notices = [
            ['assets/NotoSans-OFL.txt', './src/assets/fonts/NotoSans/OFL.txt'],
          ];
          if (VITE_APP_MODE !== 'api')
            notices.push(['licenses/demo.txt', './docs/licenses/demo.txt']);

          for (const [fileName, path] of notices) {
            this.emitFile({
              type: 'asset',
              fileName,
              source: readFileSync(new URL(path, import.meta.url)),
            });
          }
        },
      },
      VITE_APP_MODE === 'api' && {
        name: 'exclude-demo-worker',
        apply: 'build',
        writeBundle({ dir }) {
          if (dir)
            rmSync(resolve(dir, 'mockServiceWorker.js'), { force: true });
        },
      },
    ],
    server: { port: 3000, open: true },
    build: {
      sourcemap: false,
      license: { fileName: 'licenses/dependencies.md' },
      rolldownOptions: {
        optimization: {
          // Keep the demo's large public suffix list shared across its uses.
          inlineConst: false,
        },
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'react-framework',
                test: /node_modules[\\/](?:react|react-dom|react-router|scheduler)[\\/]/,
              },
            ],
          },
        },
      },
    },
  };
});
