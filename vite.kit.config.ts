import { defineConfig } from 'vite';
// Bundles the kit's checker into one file that runs with plain Node and nothing installed. tools/build-kit.ts zips it with the skill.
export default defineConfig({
  build: { ssr: 'src/kit/main.ts', outDir: 'dist/kit/before-the-box/scripts', emptyOutDir: true, minify: true, target: 'node18', copyPublicDir: false, rollupOptions: { output: { format: 'cjs', entryFileNames: 'check.cjs', codeSplitting: false } } },
  ssr: { noExternal: true },
});
