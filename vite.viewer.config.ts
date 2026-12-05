import { defineConfig } from 'vite';
// Builds the self-contained 3D viewer bundle that the "Shareable 3D viewer" export inlines into one HTML file.
export default defineConfig({
  build: { lib: { entry: 'src/viewer/main.ts', formats: ['iife'], name: 'HomeViewer', fileName: () => 'viewer.iife.js' }, outDir: 'public', emptyOutDir: false, minify: true, target: 'es2022', copyPublicDir: false },
  define: { 'process.env.NODE_ENV': '"production"' },
});
