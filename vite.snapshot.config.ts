import { defineConfig } from 'vite';
// Builds the headless snapshot bundle (public/snapshot.iife.js) that node/snapshot.ts loads with page.setContent. No dev server needed.
export default defineConfig({
  build: { lib: { entry: 'src/snapshot/main.ts', formats: ['iife'], name: 'HomeSnapshot', fileName: () => 'snapshot.iife.js' }, outDir: 'public', emptyOutDir: false, minify: true, target: 'es2022', copyPublicDir: false },
  define: { 'process.env.NODE_ENV': '"production"' },
});
