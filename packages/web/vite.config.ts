import fs from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import {
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  buildWebManifest,
  transformIndexHtmlForSeo,
} from './src/lib/seo.ts';

const webPkg = JSON.parse(
  fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version?: string };
const appVersion =
  typeof webPkg.version === 'string' && webPkg.version.trim()
    ? webPkg.version.trim()
    : '0.2.0';
const isDemoBuild = process.env.VITE_DEMO_MODE === 'true';
const basePath = process.env.VITE_BASE_PATH || '/';

function reviewHubSeoPlugin(): Plugin {
  return {
    name: 'review-hub-seo',
    transformIndexHtml(html) {
      return transformIndexHtmlForSeo(html, {
        demoMode: isDemoBuild,
        basePath,
        appVersion,
      });
    },
    generateBundle() {
      if (!isDemoBuild) return;
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: buildSitemapXml(),
      });
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: buildRobotsTxt(),
      });
      this.emitFile({
        type: 'asset',
        fileName: 'llms.txt',
        source: buildLlmsTxt(appVersion),
      });
      this.emitFile({
        type: 'asset',
        fileName: 'site.webmanifest',
        source: buildWebManifest(basePath),
      });
    },
  };
}

export default defineConfig({
  base: basePath,
  plugins: [react(), tailwindcss(), reviewHubSeoPlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4317',
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
