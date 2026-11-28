import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { sitePlugin } from './build/site-plugin';

export default defineConfig({
  plugins: [sitePlugin()],
  build: {
    target: 'es2019',
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        notFound: fileURLToPath(new URL('./404.html', import.meta.url)),
      },
    },
  },
});
