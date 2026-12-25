import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        // The libraries are nearly all of the page and change far less often. In a
        // file of their own they stay in the browser's cache when the page changes.
        // `entriesAware` keeps the libraries of a page that loads later out of it.
        codeSplitting: { groups: [{ name: 'vendor', test: /node_modules/, entriesAware: true }] },
      },
    },
  },
  server: {
    // In development Vite serves the page and passes the rest on to Fastify.
    proxy: { '/api': server, '/health': server },
  },
});
