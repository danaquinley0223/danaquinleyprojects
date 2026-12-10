import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Served at /nightstand/ on the personal site, but at / during local dev.
// The BASE_PATH env var lets the build script override this when assembling
// the production site.
const base = process.env.BASE_PATH || '/'

// https://vite.dev/config/
export default defineConfig({
  base,
  plugins: [react()],
  // The hub API lives on the site Worker. In dev, run `npx wrangler dev` from
  // the repo root (port 8787) or point API_TARGET at the deployed site.
  server: {
    proxy: {
      '/api': { target: process.env.API_TARGET || 'http://localhost:8787', changeOrigin: true },
    },
  },
})
