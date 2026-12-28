import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { ui } from '@vyoh/ui/vite';
import { defineConfig } from 'vite';

// `pnpm dev` picks a free port for the server, so two projects can run at once.
const server = `http://127.0.0.1:${process.env.PORT || 3000}`;

export default defineConfig({
  plugins: [react(), tailwindcss(), ui()],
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
    // Written out, because the short form gives the server another host than the page has.
    // It then takes a change from a phone in the same network for one from another site.
    proxy: { '/api': { target: server }, '/health': { target: server } },
  },
});
