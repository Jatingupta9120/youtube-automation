import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Override when the API runs elsewhere, e.g. API_PROXY_TARGET=http://localhost:4100 npm run dev
const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Dashboard talks ONLY to the server API — never Mongo/Redis directly.
      '/api': apiTarget,
      // Rendered reels / thumbnails served by the API from MEDIA_DIR (local storage driver).
      '/media': apiTarget,
    },
  },
});
