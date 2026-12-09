import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    build: {
      outDir: 'out/main',
      rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } }
    }
  },
  preload: {
    build: {
      outDir: 'out/preload',
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          // WhatsApp 视图的 preload（只做 postMessage <-> ipc 转发）
          whatsapp: resolve(__dirname, 'src/preload/whatsapp.ts')
        }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    // Node 把 localhost 解析成 ::1，而 Electron 解析成 127.0.0.1，两边对不上会 ERR_CONNECTION_REFUSED；固定用 IPv4。
    server: { host: '127.0.0.1', strictPort: true },
    build: {
      outDir: 'out/renderer',
      rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } }
    }
  }
})
