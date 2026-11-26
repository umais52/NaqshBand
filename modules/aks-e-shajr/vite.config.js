import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],

  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        secure: false,
      },
      // Same-origin stand-in for the GCS tile bucket. Mapbox fetches rasters
      // with CORS, and this bucket does not send Access-Control-Allow-Origin.
      '/tiles': {
        target: 'https://storage.googleapis.com/aks-e-shajr',
        changeOrigin: true,
        secure: true,
      },
    },
  },
})
