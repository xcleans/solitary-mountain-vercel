import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    target: 'es2020',
    sourcemap: false,
    chunkSizeWarningLimit: 750,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/examples/jsm/loaders')) {
            return 'vendor-three-loaders';
          }
          if (id.includes('node_modules/three/examples/jsm/postprocessing') || id.includes('node_modules/three/examples/jsm/shaders')) {
            return 'vendor-three-postfx';
          }
          if (id.includes('node_modules/three')) {
            return 'vendor-three';
          }
        }
      }
    }
  }
});
