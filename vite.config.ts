import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// GitHub Pages serves the site from /lofigen/
export default defineConfig({
  base: './',
  plugins: [vue()],
})
