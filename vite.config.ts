import { defineConfig } from 'vite'

export default defineConfig({
  build: { rollupOptions: { input: ['index.html', 'use-cases.html', 'rules.html', 'privacy.html', 'terms.html'] } },
})
