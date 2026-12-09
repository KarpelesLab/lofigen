import vue from '@vitejs/plugin-vue'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

/**
 * Writes dist/sw.js from pwa/sw.js after the build, with the list of every
 * emitted file (hashed assets, index.html, public/ icons + manifest) to
 * precache and a version derived from their contents.
 */
function serviceWorker(): Plugin {
  let outDir = 'dist'
  return {
    name: 'lofigen-sw',
    apply: 'build',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir)
    },
    closeBundle() {
      const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
      const files = walk(outDir)
        .map((f) => relative(outDir, f).split(sep).join('/'))
        .filter((f) => f !== 'sw.js' && !f.endsWith('.map'))
        .sort()
      const hash = createHash('sha256')
      for (const f of files) hash.update(f).update(readFileSync(join(outDir, f)))
      const src = readFileSync(fileURLToPath(new URL('./pwa/sw.js', import.meta.url)), 'utf8')
        .replace('__VERSION__', hash.digest('hex').slice(0, 12))
        .replace('__PRECACHE__', JSON.stringify(files))
      writeFileSync(join(outDir, 'sw.js'), src)
    },
  }
}

// GitHub Pages serves the site from /lofigen/
export default defineConfig({
  base: './',
  plugins: [vue(), serviceWorker()],
  build: {
    // embed.html: the mini player for iframes
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), embed: fileURLToPath(new URL('./embed.html', import.meta.url)) } },
  },
})
