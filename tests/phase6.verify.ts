/* Phase 6 acceptance tests — .e2k round-trip, PDF binary generation, Excel export, & Verification Suite
 * Run with: npx tsx tests/phase6.verify.ts
 */
import { defaultProject } from '../src/types/model'
import { buildBenchmark } from '../src/engine/benchmark'
import { runAnalysis } from '../src/engine/fem'
import { runBS8110Design } from '../src/engine/design'
import { defaultDesignSettings } from '../src/types/design'
import { exportProjectToE2k, importProjectFromE2k } from '../src/utils/e2kParser'
import { buildCalculationPdfBytes } from '../src/engine/export/pdfExport'
import { buildXlsxBytes } from '../src/engine/export/xlsxExport'
import { runVerificationSuite, cantileverRootIntegral } from '../src/engine/verification'
import { injectPrecache, SW_TOKEN } from '../scripts/precache'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let failed = 0
const check = (name: string, ok: boolean, detail: string) => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  —  ${detail}`)
}

// 1. ETABS .e2k round-trip export -> import on 16.9m x 19m benchmark
{
  const p = defaultProject()
  Object.assign(p, buildBenchmark(2, 2))
  const e2k = exportProjectToE2k(p)
  check('.e2k contains required ETABS sections', e2k.includes('$ GRIDS') && e2k.includes('$ AREA CONNECTIVITIES') && e2k.includes('$ LOAD COMBINATIONS') && e2k.includes('$ END OF MODEL FILE'), `${e2k.length} chars`)
  const imp = importProjectFromE2k(e2k)
  check('.e2k import recovers all grids X & Y', imp.counts.gridsX === p.grid.x.length && imp.counts.gridsY === p.grid.y.length, `X=${imp.counts.gridsX} Y=${imp.counts.gridsY}`)
  check('.e2k import recovers all 16 slabs & 3 openings', imp.counts.slabs === 16 && imp.counts.openings === 3, `slabs=${imp.counts.slabs} openings=${imp.counts.openings}`)
  check('.e2k import recovers all beams & columns', imp.counts.beams === p.elements.beams.length && imp.counts.columns === p.elements.columns.length, `beams=${imp.counts.beams} cols=${imp.counts.columns}`)
  check('.e2k import recovers slab SDL/Live loads', Math.abs(imp.project.elements.slabs[0].sdl - 2) < 1e-3 && Math.abs(imp.project.elements.slabs[0].live - 2) < 1e-3, `SDL=${imp.project.elements.slabs[0].sdl} LL=${imp.project.elements.slabs[0].live}`)
}

// 2. Native PDF 1.4 binary calculation report generation
{
  const p = defaultProject()
  Object.assign(p, buildBenchmark(2, 2))
  const fem = runAnalysis(p, 0.5)
  const des = runBS8110Design(p, fem, defaultDesignSettings())
  const pdf = buildCalculationPdfBytes(p, fem, des, 'ULS', null)
  const head = new TextDecoder().decode(pdf.slice(0, 8))
  const tail = new TextDecoder().decode(pdf.slice(-16))
  check('PDF binary has valid %PDF-1.4 header and %%EOF trailer', head.startsWith('%PDF-1.4') && tail.includes('%%EOF'), `${pdf.length} bytes`)
  const fullText = new TextDecoder().decode(pdf)
  check('PDF includes Slab, Beam, and Column BS 8110 schedules', fullText.includes('Slab Reinforcement Schedule') && fullText.includes('Beam Forces & Design Schedule') && fullText.includes('Column Reactions'), 'all schedules embedded')
  // section numbers must be contiguous 1..N (an optional plan-image section used to leave a gap: 1,3,4,5,6)
  const nums = [...fullText.matchAll(/\((\d+)\. (?:[^()\\]|\\.)*\) Tj/g)].map(m => +m[1])
  check('PDF section numbers are contiguous (no gap when the plan image is absent)', nums.length >= 5 && nums.every((n, i) => n === i + 1), `sections=${nums.join(',')}`)
  check('PDF includes the load & load-combination summary (plan item)', fullText.includes('Loads & Load Combinations Summary') && fullText.includes('1.4Dead + 1.4SuperDead + 1.6Live'), 'ULS combo + slab load groups')
  const yOf = (label: string) => { const m = fullText.match(new RegExp(`([\\d.]+) ([\\d.]+) Td \\(${label}:\\) Tj`)); return m ? +m[2] : NaN }
  const yModel = yOf('Model Elements'), yMesh = yOf('FEM Mesh & Solver')
  check('PDF long key/value rows get their own line (no overprint with the neighbouring column)', Number.isFinite(yModel) && Number.isFinite(yMesh) && Math.abs(yModel - yMesh) > 5, `y(Model Elements)=${yModel} y(FEM Mesh)=${yMesh}`)
}

// 3. Multi-sheet OOXML .xlsx byte stream sanity check
{
  const xlsx = buildXlsxBytes([{ name: 'Summary', headers: ['Key', 'Val'], rows: [['fcu', 30]] }])
  check('XLSX binary starts with PK zip signature', xlsx[0] === 0x50 && xlsx[1] === 0x4b, `${xlsx.length} bytes`)
}

// 4. Built-in Verification & Benchmark Suite
{
  const rep = runVerificationSuite()
  for (const ch of rep.checks) {
    check(`[Suite] ${ch.group} — ${ch.title}`, ch.pass, `actual=${ch.actual} vs expected=${ch.expected}`)
  }
  check('All verification suite benchmarks pass', rep.failed === 0, `${rep.passed}/${rep.checks.length} passed in ${rep.runMs} ms`)
}

// 5. Cantilever root-moment convergence (static equilibrium ∫M22 dx = wL²W/2 for the joined overhang S15+S16)
{
  const p = defaultProject()
  Object.assign(p, buildBenchmark(2, 2))
  const rows: string[] = []
  const errs: number[] = []
  for (const ms of [0.5, 0.25]) {
    const r = runAnalysis(p, ms)
    const ci = cantileverRootIntegral(r, 'ULS', p, ['S15', 'S16'])
    const e = (ci.integral / ci.expected - 1) * 100
    errs.push(e); rows.push(`h=${ms}: ${e.toFixed(2)}%`)
  }
  check('S15+S16 root moment integral converges to wL²W/2 with mesh refinement (h=0.25 → |err| < 2.5%)', Math.abs(errs[1]) < 2.5 && Math.abs(errs[1]) < Math.abs(errs[0]), rows.join('  '))
  const bad = cantileverRootIntegral(runAnalysis(p, 0.5), 'ULS', p, ['S16'])
  check('Single-slab S16 integral is NOT statically determinate (S15|S16 are one plate) — why they are checked together', Math.abs(bad.integral / bad.expected - 1) > 0.03, `S16 alone off by ${((bad.integral / bad.expected - 1) * 100).toFixed(1)}%`)
}

// 6. XLSX container validity (DOS date must not be month 0 / day 0)
{
  const x = buildXlsxBytes([{ name: 'A', headers: ['k'], rows: [[1]] }])
  const dv = new DataView(x.buffer, x.byteOffset, x.byteLength)
  const date = dv.getUint16(12, true), month = (date >> 5) & 15, day = date & 31
  check('XLSX zip entries carry a valid DOS date', month >= 1 && month <= 12 && day >= 1, `month=${month} day=${day}`)
}

// 7. PWA: manifest icons + build-time precache injection
{
  const pub = join(process.cwd(), 'public')
  const m = JSON.parse(readFileSync(join(pub, 'manifest.json'), 'utf8'))
  const icons = m.icons as { src: string; sizes: string; type: string; purpose?: string }[]
  const has = (size: string, purpose: string) => icons.some(i => i.sizes === size && i.type === 'image/png' && (i.purpose ?? 'any') === purpose && existsSync(join(pub, i.src)))
  check('manifest has installable PNG icons (192 any, 512 any, 512 maskable) that exist on disk', has('192x192', 'any') && has('512x512', 'any') && has('512x512', 'maskable'), `${icons.length} icons`)
  const swSrc = readFileSync(join(pub, 'sw.js'), 'utf8')
  check('sw.js template contains the injection token exactly once', swSrc.split(SW_TOKEN).length === 2, 'token ok')
  const d = mkdtempSync(join(tmpdir(), 'dist-'))
  mkdirSync(join(d, 'assets'))
  writeFileSync(join(d, 'index.html'), '<html></html>'); writeFileSync(join(d, 'assets', 'index-ab12.js'), '1'); writeFileSync(join(d, 'assets', 'index-ab12.js.map'), '{}')
  writeFileSync(join(d, 'assets', 'solver-cd34.js'), '2'); copyFileSync(join(pub, 'sw.js'), join(d, 'sw.js'))
  const man = injectPrecache(d)
  const sw = readFileSync(join(d, 'sw.js'), 'utf8')
  check('precache lists every built file (JS chunk + worker + html), excludes sw.js and .map', !!man && man.files.includes('/assets/index-ab12.js') && man.files.includes('/assets/solver-cd34.js') && man.files.includes('/index.html') && !man.files.some(f => f.endsWith('.map') || f.endsWith('sw.js')), man?.files.join(' ') ?? 'null')
  check('injected sw.js is valid JS with the manifest embedded', !sw.includes(SW_TOKEN) && sw.includes(`"version":"${man!.version}"`) && (() => { try { new Function(sw); return true } catch { return false } })(), `version ${man?.version}`)
}

console.log(failed ? `\n${failed} CHECK(S) FAILED` : '\nALL PHASE 6 CHECKS PASSED')
process.exit(failed ? 1 : 0)
