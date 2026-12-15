import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub project Pages are served from /<repository>/, while a custom domain
// or local preview uses /. Set VITE_BASE_PATH=/tte/ for the repository site.
const base = process.env.VITE_BASE_PATH?.trim() || '/';

export default defineConfig({
  base: base.endsWith('/') ? base : `${base}/`,
  plugins: [react()],
});
