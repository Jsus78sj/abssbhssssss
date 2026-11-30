/**
 * Build-time precache manifest (offline-first PWA).
 *
 * Replaces `vite-plugin-pwa` (which needs network access to install) with the same essential behaviour:
 * after `vite build`, every emitted file (hashed JS/CSS chunks, the solver Web Worker, icons, manifest …) is
 * listed and injected into dist/sw.js, so the very FIRST visit already caches the whole app and it works
 * offline immediately — a runtime-only cache would miss the hashed bundles loaded before the SW took control.
 *
 * The version is a content hash, so sw.js changes byte-wise on every release and browsers update it.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

export const SW_TOKEN = '/*__PRECACHE_MANIFEST__*/ null'

export interface PrecacheManifest { version: string; files: string[] }

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

export function buildPrecacheManifest(distDir: string): PrecacheManifest {
  const skip = (rel: string) => rel === 'sw.js' || rel.endsWith('.map') || rel === 'precache-manifest.json'
  const hash = createHash('sha1')
  const files: string[] = []
  for (const full of walk(distDir).sort()) {
    const rel = relative(distDir, full).split(sep).join('/')
    if (skip(rel)) continue
    files.push('/' + rel)
    hash.update(rel).update(readFileSync(full))
  }
  return { version: hash.digest('hex').slice(0, 10), files }
}

/** Inject the manifest into dist/sw.js. Returns the manifest, or null when there is no sw.js / token. */
export function injectPrecache(distDir: string): PrecacheManifest | null {
  const swPath = join(distDir, 'sw.js')
  if (!existsSync(swPath)) return null
  const src = readFileSync(swPath, 'utf8')
  if (!src.includes(SW_TOKEN)) return null
  const manifest = buildPrecacheManifest(distDir)
  writeFileSync(swPath, src.replace(SW_TOKEN, JSON.stringify(manifest)))
  return manifest
}
