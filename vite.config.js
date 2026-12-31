import { adminStore } from './server/admin/store.mjs';
import { adminBackend } from './scripts/admin-dev-plugin.mjs';
import { viewerShell } from './scripts/viewer-shell.mjs';
import { mcpDataPlugin } from './scripts/mcp-data.mjs';
import { seoPlugin } from './scripts/seo.mjs';
import { securityHeadersPlugin } from './scripts/security-headers.mjs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => {
  const offline = mode === 'offline';
  return {
    plugins: [adminBackend(), react(), ...(offline ? [viteSingleFile({ removeViteModuleLoader: true })] : [viewerShell(), mcpDataPlugin(), seoPlugin(), securityHeadersPlugin()])],
    define: {
      __OFFLINE_BUILD__: JSON.stringify(offline)
    },
    server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/admin-data/**', '**/review-data/**', `${adminStore.directory}/**`] }, host: '127.0.0.1', port: 5173, strictPort: true },
    preview: { host: '127.0.0.1', port: 4173, strictPort: true },
    build: {
      outDir: offline ? 'dist-offline' : 'dist',
      rollupOptions: offline ? {} : {
        output: {
          onlyExplicitManualChunks: true,
          manualChunks(id) {
            if (!id.includes('/node_modules/')) return;
            if (id.includes('/three/')) return 'three';
            if (id.includes('/three-geojson-geometry/') || id.includes('/earcut/')) return 'geometry';
            if (id.includes('/globe.gl/') || id.includes('/three-globe/')) return 'globe';
          }
        }
      },
      // offline: don't copy public/ data files — they get inlined by scripts/build-offline.mjs
      copyPublicDir: !offline
    }
  };
});
