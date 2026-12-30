import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'chrome120',
    // Required, not a preference: core/hook.js is sent to the page as source text and
    // relies on its function names. Minifying would rename them and break tracing.
    minify: false,
    modulePreload: false,
    rollupOptions: {
      input: { panel: 'panel.html', popup: 'popup.html', devtools: 'devtools.html', background: 'src/background.js' },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name].js'),
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
