import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * @dgreenheck/ez-tree's published bundle inlines ~4 MB of base64 bark/leaf textures and loads them at import.
 * We only use its geometry generator, so resolve its source build and swap its texture module for a stub
 * (the sanctuary loads its own downsized WebP copies from public/assets/trees/).
 */
const ezTreeGeometryOnly = (): Plugin => ({
  name: 'ez-tree-geometry-only',
  enforce: 'pre',
  resolveId(source, importer) {
    if (source === '@dgreenheck/ez-tree') return this.resolve('/node_modules/@dgreenheck/ez-tree/src/lib/index.js', importer, { skipSelf: true });
    if (source === './textures' && importer?.includes('ez-tree')) return this.resolve('/src/engine/ezTreeTextures.ts', importer, { skipSelf: true });
  },
});

export default defineConfig({
  plugins: [ezTreeGeometryOnly(), react(), tailwindcss()],
  optimizeDeps: { exclude: ['@dgreenheck/ez-tree'] },
  build: { chunkSizeWarningLimit: 1500 },
});
