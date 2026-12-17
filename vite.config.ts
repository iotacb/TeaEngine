import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { wgslPlugin } from './tools/wgsl.mjs'

export default defineConfig({
  plugins: [wgslPlugin()],
  base: './',
  // Keep the installed SDK import convention in the examples while editing
  // the local engine. The standalone starter tests the actual tarball.
  resolve: {
    alias: [
      {
        find: /^@tea-engine\/core\/inspector$/,
        replacement: fileURLToPath(new URL('./src/lab/inspector.ts', import.meta.url)),
      },
      {
        find: /^@tea-engine\/core$/,
        replacement: fileURLToPath(new URL('./src/engine/index.ts', import.meta.url)),
      },
    ],
  },
  server: {
    fs: { deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.git/**', '**/Stillwater/**', '**/.local/**'] },
    watch: { ignored: ['**/.work/**', '**/release/**', '**/.local/**', '**/Stillwater/**'] },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 660,
    rollupOptions: {
      input: { gallery: 'index.html', minimal: 'minimal.html', water: 'water.html', foundry: 'foundry.html' },
      output: { manualChunks: { three: ['three'] } },
    },
  },
})
