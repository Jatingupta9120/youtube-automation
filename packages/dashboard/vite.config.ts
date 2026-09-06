import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Dashboard talks ONLY to the server API — never Mongo/Redis directly.
      '/api': 'http://localhost:4000',
    },
  },
});
