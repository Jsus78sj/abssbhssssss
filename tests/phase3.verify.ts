/* Phase 3 acceptance tests — run with:  npx tsx tests/phase3.verify.ts */
import { defaultProject, ecGPa, type Project, type Pt } from '../src/types/model'
import { rectPoly } from '../src/engine/geometry'
import { runAnalysis } from '../src/engine/fem'
import { buildBenchmark } from '../src/engine/benchmark'

const pct = (a: number, b: number) => (Math.abs(b) < 1e-12 ? 0 : ((a - b) / b) * 100)
let failed = 0
const check = (name: string, ok: boolean, detail: string) => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  —  ${detail}`)
}

/* ---------- Navier series (Kirchhoff, simply supported rectangle, UDL) ---------- */
function navier(a: number, b: number, q: number, D: number, nu: number, x: number, y: number) {
  let w = 0, Mx = 0, My = 0
  for (let m = 1; m < 400; m += 2) for (let n = 1; n < 400; n += 2) {
    const A = m * m / (a * a), B = n * n / (b * b), den = m * n * (A + B) ** 2
    const s = Math.sin(m * Math.PI * x / a) * Math.sin(n * Math.PI * y / b)
    w += s / den
    Mx += (A + nu * B) * s / den
    My += (B + nu * A) * s / den
  }
  return { w: 16 * q / (Math.PI ** 6 * D) * w, Mx: 16 * q / Math.PI ** 4 * Mx, My: 16 * q / Math.PI ** 4 * My }
}

function baseProject(): Project {
  const p = defaultProject()
  p.sections.columns = [
    { name: 'TINY', b: 10, h: 10, height: 3000, support: 'Pinned' },   // ~ zero rotational stiffness => roller/pin support
    { name: 'WALL', b: 3000, h: 3000, height: 3000, support: 'Fixed' }, // ~ rigid rotational restraint => fixed edge
    { name: 'RX', b: 10, h: 3000, height: 3000, support: 'Fixed' },     // restrains rotation about X only (tangential rotation on edges parallel to Y)
    { name: 'RY', b: 3000, h: 10, height: 3000, support: 'Fixed' },     // restrains rotation about Y only (tangential rotation on edges parallel to X)
  ]
  return p
}

/* ═════════ TEST 1: 5 m x 5 m simply supported slab, UDL ═════════
 * Navier assumes w=0 AND zero tangential rotation along the edges (hard simple support), so the edge nodes
 * restrain w and the tangential rotation, while the normal rotation stays free (Mn = 0).            */
function test1(meshSize: number) {
  const p = baseProject()
  const L = 5, q = 10, t = 0.2
  p.elements.slabs = [{ id: 'S1', pts: rectPoly([0, 0], [L, L]), section: 'S200', sdl: q, live: 0 }]
  const n = Math.round(L / meshSize)
  const cols: Pt[] = []
  const secOf: string[] = []
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
    if (!(i === 0 || j === 0 || i === n || j === n)) continue
    const corner = (i === 0 || i === n) && (j === 0 || j === n)
    cols.push([i * meshSize, j * meshSize])
    secOf.push(corner ? 'WALL' : (i === 0 || i === n) ? 'RX' : 'RY')
  }
  p.elements.columns = cols.map((c, i) => ({ id: 'C' + i, x: c[0], y: c[1], section: secOf[i] }))
  const r = runAnalysis(p, meshSize)
  const res = r.cases['SuperDead']
  const E = ecGPa(p.materials.fcu) * 1e6, nu = p.materials.nu
  const D = E * t ** 3 / (12 * (1 - nu * nu))
  const ex = navier(L, L, q, D, nu, L / 2, L / 2)
  const nid = r.mesh.nodes.findIndex(n => Math.abs(n.x - L / 2) < 1e-6 && Math.abs(n.y - L / 2) < 1e-6)
  const wFEM = -res.nodalW[nid], M11 = res.nodalM11[nid], M22 = res.nodalM22[nid]
  console.log(`\n[Test 1] mesh ${meshSize} m  (nodes=${r.stats.nodes}, Q4=${r.stats.shellsQ4}, T3=${r.stats.shellsT3}, solve=${r.solveMs} ms)`)
  console.log(`  Navier : w=${(ex.w * 1000).toFixed(4)} mm  Mx=${ex.Mx.toFixed(4)}  My=${ex.My.toFixed(4)} kN.m/m`)
  console.log(`  FEM    : w=${wFEM.toFixed(4)} mm  M11=${M11.toFixed(4)}  M22=${M22.toFixed(4)} kN.m/m`)
  check(`Uz mid-span err < 3%  (mesh ${meshSize})`, Math.abs(pct(wFEM, ex.w * 1000)) < 3, `${pct(wFEM, ex.w * 1000).toFixed(2)} %`)
  check(`M11 mid-span err < 3% (mesh ${meshSize})`, Math.abs(pct(M11, ex.Mx)) < 3, `${pct(M11, ex.Mx).toFixed(2)} %`)
  check(`M22 mid-span err < 3% (mesh ${meshSize})`, Math.abs(pct(M22, ex.My)) < 3, `${pct(M22, ex.My).toFixed(2)} %`)
  check(`Equilibrium (mesh ${meshSize})`, res.equilibrium.errorPercent < 0.1, `applied=${res.equilibrium.appliedKN.toFixed(3)} reaction=${res.equilibrium.reactionKN.toFixed(3)} err=${res.equilibrium.errorPercent.toExponential(2)} %  (exact qL²=${q * L * L})`)
}
test1(0.5); test1(0.25); test1(0.125)

/* ═════════ TEST 2: 1.5 m cantilever slab strip, fixed edge ═════════ */
{
  const p = baseProject(), Lc = 1.5, W = 8, q = 10
  p.elements.slabs = [{ id: 'S1', pts: rectPoly([0, 0], [W, Lc]), section: 'S200', sdl: q, live: 0 }]
  const ms = 0.25, n = Math.round(W / ms)
  p.elements.columns = Array.from({ length: n + 1 }, (_, i) => ({ id: 'C' + i, x: i * ms, y: 0, section: 'WALL' }))
  const r = runAnalysis(p, ms), res = r.cases['SuperDead']
  const E = ecGPa(p.materials.fcu) * 1e6, nu = p.materials.nu, D = E * 0.2 ** 3 / (12 * (1 - nu * nu))
  const wTip = q * Lc ** 4 / (8 * D) * 1000
  const mid = r.mesh.nodes.findIndex(n => Math.abs(n.x - W / 2) < 1e-6 && Math.abs(n.y - 0) < 1e-6)
  const tip = r.mesh.nodes.findIndex(n => Math.abs(n.x - W / 2) < 1e-6 && Math.abs(n.y - Lc) < 1e-6)
  const M22root = res.nodalM22[mid], Mth = -q * Lc * Lc / 2
  const Vroot = res.nodalVMax[mid], Vth = q * Lc
  console.log(`\n[Test 2] cantilever Lc=${Lc} m, q=${q}`)
  console.log(`  root M22 FEM=${M22root.toFixed(4)}  theory wL²/2=${Mth.toFixed(4)} | tip w FEM=${(-res.nodalW[tip]).toFixed(4)} mm  theory≈${wTip.toFixed(4)} mm (strip, nu-effect ignored)`)
  console.log(`  root shear FEM=${Vroot.toFixed(3)} kN/m  theory qL=${Vth.toFixed(3)}`)
  check('Cantilever root moment err < 5%', Math.abs(pct(M22root, Mth)) < 5, `${pct(M22root, Mth).toFixed(2)} %`)
  check('Cantilever root shear err < 10%', Math.abs(pct(Vroot, Vth)) < 10, `${pct(Vroot, Vth).toFixed(2)} %`)
  check('Cantilever equilibrium', res.equilibrium.errorPercent < 0.1, `${res.equilibrium.errorPercent.toExponential(2)} %`)
}

/* ═════════ TEST 3: simply supported beam, wL²/8 and wL/2 ═════════ */
{
  const p = baseProject(), L = 6, w = 20
  p.elements.beams = [{ id: 'B1', p1: [0, 0], p2: [L, 0], offset: 0, section: 'B300x600', lineLoad: w }]
  p.elements.columns = [{ id: 'C1', x: 0, y: 0, section: 'TINY' }, { id: 'C2', x: L, y: 0, section: 'TINY' }]
  const r = runAnalysis(p, 0.5), res = r.cases['SuperDead'], b = res.beams[0]
  console.log(`\n[Test 3] beam L=${L}, w=${w}:  maxM3=${b.maxM3.toFixed(3)} (wL²/8=${(w * L * L / 8).toFixed(3)})  maxV2=${b.maxV2.toFixed(3)} (wL/2=${(w * L / 2).toFixed(3)})`)
  check('Beam M3 = wL²/8', Math.abs(pct(b.maxM3, w * L * L / 8)) < 1, `${pct(b.maxM3, w * L * L / 8).toFixed(3)} %`)
  check('Beam V2 = wL/2', Math.abs(pct(b.maxV2, w * L / 2)) < 1, `${pct(b.maxV2, w * L / 2).toFixed(3)} %`)
  check('Beam equilibrium', res.equilibrium.errorPercent < 0.1, `${res.equilibrium.errorPercent.toExponential(2)} %`)
}

/* ═════════ TEST 4: benchmark 16.9 x 19 m ═════════ */
{
  const p = defaultProject(); Object.assign(p, buildBenchmark(2, 2))
  const t0 = performance.now()
  const r = runAnalysis(p, 0.5)
  const ms = performance.now() - t0
  console.log(`\n[Test 4] benchmark: nodes=${r.stats.nodes} Q4=${r.stats.shellsQ4} T3=${r.stats.shellsT3} beams=${r.stats.beamSegs} cols=${r.stats.columns} freeDofs=${r.stats.freeDofs} halfBW=${r.stats.halfBandwidth}`)
  check('Benchmark solve time < 3000 ms', ms < 3000, `${ms.toFixed(0)} ms`)
  for (const k of r.caseOrder) {
    const c = r.cases[k]
    console.log(`  ${k.padEnd(10)} applied=${c.equilibrium.appliedKN.toFixed(2).padStart(10)} reaction=${c.equilibrium.reactionKN.toFixed(2).padStart(10)} err=${c.equilibrium.errorPercent.toExponential(2)} %  minUz=${c.summary.minUzMM.toFixed(2)} mm`)
    check(`Benchmark equilibrium ${k}`, c.equilibrium.errorPercent < 0.1, `${c.equilibrium.errorPercent.toExponential(2)} %`)
  }
  // independent check of applied total: slabs area*(25*t+sdl) + beams
  let slabKN = 0; const A = (pts: Pt[]) => { let a = 0; for (let i = 0; i < pts.length; i++) { const u = pts[i], v = pts[(i + 1) % pts.length]; a += u[0] * v[1] - v[0] * u[1] } return Math.abs(a / 2) }
  const openA = p.elements.openings.reduce((s, o) => s + A(o.pts), 0)
  for (const s of p.elements.slabs) slabKN += A(s.pts)
  console.log(`  slab area gross=${slabKN.toFixed(3)} m², openings=${openA.toFixed(3)} m², net=${(slabKN - openA).toFixed(3)} m²`)
  const netArea = slabKN - openA
  const expDead = netArea * 25 * 0.2 + r.mesh.beams.reduce((s, b) => s + 25 * b.b * b.h * b.L, 0)
  const got = r.cases['Dead'].equilibrium.appliedKN
  check('Dead load total matches analytic area*γ*t + beams', Math.abs(pct(got, expDead)) < 0.1, `mesh=${got.toFixed(3)} expected=${expDead.toFixed(3)} (${pct(got, expDead).toFixed(3)} %)`)
}

/* ═════════ TEST 5: slab with a cut (diagonal) corner => T3 (DKT) elements + Q4 mix ═════════ */
{
  const p = baseProject()
  const pts: Pt[] = [[0, 0], [6, 0], [6, 3], [3, 6], [0, 6]]
  p.elements.slabs = [{ id: 'S1', pts, section: 'S200', sdl: 5, live: 3 }]
  const cp: Pt[] = [[0, 0], [3, 0], [6, 0], [6, 3], [3, 6], [0, 6], [0, 3]]
  p.elements.columns = cp.map((c, i) => ({ id: 'C' + i, x: c[0], y: c[1], section: 'WALL' }))
  const r = runAnalysis(p, 0.5)
  console.log(`\n[Test 5] cut-corner slab: Q4=${r.stats.shellsQ4} T3=${r.stats.shellsT3}`)
  check('T3 elements generated along the diagonal edge', r.stats.shellsT3 > 0, `${r.stats.shellsT3} triangles`)
  const area = 36 - 4.5
  for (const k of ['Dead', 'SuperDead', 'Live', 'ULS']) {
    const c = r.cases[k]
    check(`T3-mix equilibrium ${k}`, c.equilibrium.errorPercent < 0.1, `${c.equilibrium.errorPercent.toExponential(2)} %`)
    const finite = [c.nodalM11, c.nodalM22, c.nodalM12, c.nodalVMax, c.nodalW].every(a => Array.from(a).every(Number.isFinite))
    check(`all nodal results finite ${k}`, finite, 'no NaN/Inf')
  }
  const dead = r.cases['Dead'].equilibrium.appliedKN
  check('Dead total = area*25*0.2 (clipped mesh area)', Math.abs(pct(dead, area * 5)) < 0.1, `${dead.toFixed(3)} vs ${(area * 5).toFixed(3)}`)
}

/* ═════════ TEST 6: 5x5 SS square split by its diagonal into two triangular slabs -> centre is surrounded by T3 (DKT) ═════════ */
for (const ms of [0.5, 0.25]) {
  const p = baseProject(), L = 5, q = 10
  p.elements.slabs = [
    { id: 'SA', pts: [[0, 0], [L, 0], [L, L]], section: 'S200', sdl: q, live: 0 },
    { id: 'SB', pts: [[0, 0], [L, L], [0, L]], section: 'S200', sdl: q, live: 0 },
  ]
  const n = Math.round(L / ms), cols: { id: string; x: number; y: number; section: string }[] = []
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
    if (!(i === 0 || j === 0 || i === n || j === n)) continue
    const corner = (i === 0 || i === n) && (j === 0 || j === n)
    cols.push({ id: `C${i}_${j}`, x: i * ms, y: j * ms, section: corner ? 'WALL' : (i === 0 || i === n) ? 'RX' : 'RY' })
  }
  p.elements.columns = cols
  const r = runAnalysis(p, ms), c = r.cases['SuperDead']
  const E = ecGPa(p.materials.fcu) * 1e6, nu = p.materials.nu, D = E * 0.2 ** 3 / (12 * (1 - nu * nu))
  const ex = navier(L, L, q, D, nu, L / 2, L / 2)
  const nid = r.mesh.nodes.findIndex(nd => Math.abs(nd.x - L / 2) < 1e-6 && Math.abs(nd.y - L / 2) < 1e-6)
  console.log(`\n[Test 6] triangular halves, mesh ${ms}: Q4=${r.stats.shellsQ4} T3=${r.stats.shellsT3}   w=${(-c.nodalW[nid]).toFixed(4)} (Navier ${(ex.w * 1000).toFixed(4)})  M11=${c.nodalM11[nid].toFixed(3)} M22=${c.nodalM22[nid].toFixed(3)} (Navier ${ex.Mx.toFixed(3)})`)
  const area = r.mesh.shells.reduce((a, sh) => a + sh.area, 0)
  check(`mesh area = 25 m² (mesh ${ms})`, Math.abs(area - 25) < 1e-6, `${area.toFixed(6)}`)
  check(`Uz centre err < 3% (DKT, mesh ${ms})`, Math.abs(pct(-c.nodalW[nid], ex.w * 1000)) < 3, `${pct(-c.nodalW[nid], ex.w * 1000).toFixed(2)} %`)
  const mAvg = 0.5 * (c.nodalM11[nid] + c.nodalM22[nid])   // diagonal mesh is not axis-symmetric: compare the mean of M11, M22
  check(`M centre err < 3% (DKT, mesh ${ms})`, Math.abs(pct(mAvg, ex.Mx)) < 3, `${pct(mAvg, ex.Mx).toFixed(2)} %`)
  check(`equilibrium (mesh ${ms})`, c.equilibrium.errorPercent < 0.1, `${c.equilibrium.errorPercent.toExponential(2)} %  applied=${c.equilibrium.appliedKN.toFixed(3)}`)
}
console.log(failed ? `\n${failed} CHECK(S) FAILED` : '\nALL CHECKS PASSED')
process.exit(failed ? 1 : 0)
