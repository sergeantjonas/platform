import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { ui } from '@vyoh/ui/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss(), ui({ look: 'src/look.css' })],
});
