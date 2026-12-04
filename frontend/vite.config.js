import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Keep this in sync with backend/.env. The current local backend is configured
// to run on port 3001 rather than the server's fallback port (5000).
const backendUrl = process.env.VITE_PROXY_TARGET || 'http://localhost:3001';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': backendUrl,
      // WebSocket hub shares the backend port.
      '/ws': { target: backendUrl, ws: true }
    }
  }
});
