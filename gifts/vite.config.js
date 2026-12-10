import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Served at /gifts/ on the personal site (BASE_PATH set by build.js), / in dev.
// In dev, run `npx wrangler dev` from the repo root for the API on :8787.
export default defineConfig({
  base: globalThis.process?.env.BASE_PATH || '/',
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: globalThis.process?.env.API_TARGET || 'http://localhost:8787', changeOrigin: true },
    },
  },
})
