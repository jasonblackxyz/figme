import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@primitives': path.resolve(import.meta.dirname, 'src/primitives'),
      '@features': path.resolve(import.meta.dirname, 'src/features'),
      '@stores': path.resolve(import.meta.dirname, 'src/stores'),
      '@renderer': path.resolve(import.meta.dirname, 'src/renderer'),
      '@hooks': path.resolve(import.meta.dirname, 'src/hooks'),
      '@shared': path.resolve(import.meta.dirname, 'src/shared'),
    },
  },
  server: {
    watch: {
      ignored: ['**/.claude/**'],
    },
  },
  optimizeDeps: {
    entries: ['index.html'],
  },
  css: {
    modules: {
      localsConvention: 'camelCase',
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'vendor-react', test: /node_modules\/(react|react-dom|scheduler)/ },
            { name: 'vendor-jszip', test: /node_modules\/jszip/ },
            { name: 'vendor-icons', test: /node_modules\/lucide-react/ },
          ],
        },
      },
    },
  },
})
