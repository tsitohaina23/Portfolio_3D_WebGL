import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base './' : the site works on Vercel, Netlify and GitHub Pages (sub-folder) alike.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // three.js in its own long-cached chunk; each scene is lazy-loaded on top of it
        manualChunks: { three: ['three'], r3f: ['@react-three/fiber'] },
      },
    },
  },
})
