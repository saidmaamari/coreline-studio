import { createHash } from 'node:crypto';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * Writes a Content-Security-Policy into the built page. Only the app's own script (by its hash) can run, and only the
 * two optional map providers can be reached. This also protects the file opened from disk, where no server sends headers.
 */
function pagePolicy(): Plugin {
  return {
    name: 'page-policy',
    enforce: 'post',
    generateBundle: { order: 'post', handler(_o, bundle) {
      const page = bundle['index.html'];
      if (page?.type !== 'asset') throw new Error('page-policy: index.html not found');
      const html = String(page.source);
      const hashes = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')}'`);
      if (!hashes.length || /<script\b[^>]*\bsrc=/.test(html)) throw new Error('page-policy: the script is not inside the page yet');
      const policy = [
        "default-src 'none'",
        `script-src ${hashes.join(' ')} 'wasm-unsafe-eval' blob:`, // blob: is the model worker; wasm unpacks some GeoTIFFs
        'worker-src blob: data:',
        "style-src 'unsafe-inline'",
        'img-src data: blob: https://server.arcgisonline.com https://tile.openstreetmap.org',
        'font-src data:',
        'connect-src data: blob:',
        "base-uri 'none'",
        "form-action 'none'",
      ].join('; ');
      const head = '<meta charset="UTF-8" />';
      if (!html.includes(head)) throw new Error('page-policy: charset tag not found');
      page.source = html.replace(head, () => `${head}\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
    } },
  };
}

// Single-file build: dist/index.html contains everything (JS, CSS, worker),
// so the app can be opened by double-clicking it — fully offline, no server.
export default defineConfig({
  base: './',
  plugins: [viteSingleFile(), pagePolicy()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  test: { include: ['tests/**/*.test.ts'] },
});
