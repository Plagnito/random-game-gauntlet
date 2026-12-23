import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => ({
  // Chemins relatifs : le jeu est servi depuis un sous-dossier.
  base: mode.startsWith('atlas') ? '/umbra/' : './',
  // Le classement du jour n'existe que sur plagnito.com/umbra : ailleurs, son code n'est même pas inclus.
  define: { __HOSTED__: JSON.stringify(mode.startsWith('atlas')) },
  plugins: [react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
  },
}));
