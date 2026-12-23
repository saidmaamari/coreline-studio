import { defineConfig } from 'vite';
export default defineConfig({ build: { ssr: 'scripts/demo-models.ts', outDir: '.demo', emptyOutDir: true, minify: false } });
