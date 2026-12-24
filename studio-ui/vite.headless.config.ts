// The call drawing without the window, for the MCP server (views_export): one file beside the server's own, which the
// plugin copies with them. Run by `npm run build` after the window's build.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  publicDir: false,
  build: {
    outDir: path.resolve(__dirname, '../src'),
    emptyOutDir: false,
    copyPublicDir: false,
    sourcemap: false,
    target: 'node20',
    minify: true,
    lib: { entry: path.resolve(__dirname, 'src/headless.ts'), formats: ['es'], fileName: () => 'view-svg.mjs' },
    rollupOptions: { external: [/^node:/, 'web-worker'] }
  }
});
