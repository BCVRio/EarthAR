import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// `npm run dev -- --host` serves over HTTPS (self-signed) so phones on the same
// network can use the camera / WebXR. Set NO_SSL=1 for plain http on localhost.
export default defineConfig({
  base: './',
  plugins: process.env.NO_SSL ? [] : [basicSsl()],
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
