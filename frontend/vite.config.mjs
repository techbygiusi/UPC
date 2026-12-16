// 1.5.45: Vite replaces Create React App (react-scripts), which is no longer maintained
// and pulled in many deprecated packages. Output stays in build/ with hashed files under
// static/, so the Dockerfile, nginx.conf (cache rule for /static/) and the CSP stay unchanged.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Values that CRA used to inject; the source keeps reading process.env.*
  define: {
    'process.env.REACT_APP_API_URL': JSON.stringify(process.env.REACT_APP_API_URL || ''),
    'process.env.PUBLIC_URL': JSON.stringify(''),
  },
  build: {
    outDir: 'build',
    assetsDir: 'static',
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
  },
  server: { port: 3000 },
});
