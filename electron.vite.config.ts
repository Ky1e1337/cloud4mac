import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: { index: resolve('src/main/index.ts'), worker: resolve('src/main/worker.ts') },
      },
    },
  },
  preload: {},
  renderer: {
    plugins: [react()],
    build: {
      rollupOptions: {
        // Two documents: the app itself and the floating lyric bar, which is a
        // separate window with its own transparent body.
        input: {
          index: resolve('src/renderer/index.html'),
          lyrics: resolve('src/renderer/lyrics.html'),
        },
      },
    },
  },
})
