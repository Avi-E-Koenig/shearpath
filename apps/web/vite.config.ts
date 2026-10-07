import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// In Compose, the proxy serves the build and routes /api to api. `pnpm dev` does the same for a local api.
export default defineConfig({
  plugins: [vue()],
  server: {
    proxy: { '/api': 'http://localhost:3000' },
  },
});
