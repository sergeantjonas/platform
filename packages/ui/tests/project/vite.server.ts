import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { ui } from '@vyoh/ui/vite';
import { defineConfig } from 'vite';

/** A page that the server draws. With `--ssr` it builds what draws it, in one file. */
export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react(), tailwindcss(), ui({ look: 'src/look.css' })],
  build: { rolldownOptions: { input: isSsrBuild ? 'src/server.tsx' : 'server.html' } },
  ssr: { noExternal: true },
}));
