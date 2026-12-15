import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { crx } from '@crxjs/vite-plugin'
import { fileURLToPath } from 'node:url'
import manifest from './manifest.config.ts'

export default defineConfig({
  plugins: [react(), tailwindcss(), crx({ manifest })],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    dedupe: ['react', 'react-dom'],
  },
  build: {
    rollupOptions: {
      // Pages not referenced by the manifest must be listed explicitly.
      input: {
        onboarding: 'src/onboarding/index.html',
      },
      output: {
        // One React for every page. A second copy leaves the hook dispatcher null,
        // and the popup dies on the first useRef.
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react'
        },
      },
    },
  },
  server: {
    cors: { origin: [/chrome-extension:\/\//] },
  },
})
