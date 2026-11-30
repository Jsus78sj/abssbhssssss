import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { injectPrecache } from './scripts/precache'

/** After the build, list every emitted file inside dist/sw.js so the app is fully cached on the first visit. */
function precachePlugin(): Plugin {
  let outDir = ''
  return {
    name: 'etabs-precache',
    apply: 'build',
    configResolved(cfg) { outDir = resolve(cfg.root, cfg.build.outDir) },
    closeBundle() {
      const m = injectPrecache(outDir)
      if (m) console.log(`[precache] ${m.files.length} files · version ${m.version}`)
    },
  }
}

export default defineConfig({ plugins: [react(), precachePlugin()] })
