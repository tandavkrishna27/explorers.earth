import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'admin',
  base: '/super-admin/',
  publicDir: false,
  envDir: false,
  envPrefix: [],
  plugins: [react(), {
    name: 'poppins-license',
    generateBundle() {
      this.emitFile({
        type: 'asset', fileName: 'assets/Poppins-OFL.txt',
        source: readFileSync(new URL('./src/admin/fonts/OFL.txt', import.meta.url)),
      });
    },
  }],
  build: { outDir: '../dist/super-admin', emptyOutDir: true, assetsInlineLimit: 0 },
});
