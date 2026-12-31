import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the website runs on port 5173 and passes /api requests to the
// Node API on port 4000, so both look like one site to the browser.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': `http://127.0.0.1:${process.env.API_PORT || 4000}` },
  },
});
