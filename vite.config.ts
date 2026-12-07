import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';

const root = resolve(import.meta.dirname, 'src/client');

export default defineConfig({
  root,
  publicDir: resolve(root, 'public'),
  plugins: [
    cloudflare({
      configPath: resolve(import.meta.dirname, 'wrangler.jsonc'),
      persistState: { path: resolve(import.meta.dirname, '.wrangler/state') },
    }),
  ],
  environments: {
    passkey_refresh_demo: {
      build: { outDir: resolve(import.meta.dirname, 'dist/passkey_refresh_demo'), emptyOutDir: true },
    },
    client: {
      build: {
        outDir: resolve(import.meta.dirname, 'dist/client'),
        emptyOutDir: true,
        rollupOptions: {
          input: {
            index: resolve(root, 'index.html'),
            account: resolve(root, 'account.html'),
            shop: resolve(root, 'shop.html'),
          },
        },
      },
    },
  },
  server: { port: 5173, strictPort: true },
});
