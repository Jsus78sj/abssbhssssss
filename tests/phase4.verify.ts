/* Phase 4 acceptance tests — run with:  npx tsx tests/phase4.verify.ts */
import { defaultProject } from '../src/types/model'
import { runAnalysis } from '../src/engine/fem'
import { buildBenchmark } from '../src/engine/benchmark'
import { buildCornerField, evalCorner } from '../src/engine/fem/fieldUtils'
import { buildSceneData, updateDeformedZ, triangulate, type SceneState } from '../src/components/viewer3d/sceneData'
import type { OverlayField } from '../src/engine/fem/types'

let failed = 0
const check = (name: string, ok: boolean, detail: string) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  —  ${detail}`) }

const p = defaultProject(); Object.assign(p, buildBenchmark(2, 2))
const res = runAnalysis(p, 0.5) as any
const R = res.results ?? res
const uls = R.cases['ULS'], sls = R.cases['SLS'], m = R.mesh
const ops = p.elements.openings.map(o => ({ x0: Math.min(...o.pts.map(q => q[0])), x1: Math.max(...o.pts.map(q => q[0])), y0: Math.min(...o.pts.map(q => q[1])), y1: Math.max(...o.pts.map(q => q[1])) }))
const inOpening = (x: number, y: number) => ops.some(o => x > o.x0 + 1e-6 && x < o.x1 - 1e-6 && y > o.y0 + 1e-6 && y < o.y1 - 1e-6)

/* ---- 1. contours: no coloured cell inside openings / stair void ---- */
check('mesh has no node inside the 3 openings', m.nodes.every((n: any) => !inOpening(n.x, n.y)), `${m.nodes.length} nodes`)
check('mesh has no element centre inside the openings', m.shells.every((s: any) => !inOpening(s.cx, s.cy)), `${m.shells.length} shells`)

/* ---- 2. signs: hogging over interior beams & at cantilever roots (discontinuous slab-wise recovery) ---- */
check('cornerFields present and finite', !!uls.cornerFields && Array.from(uls.cornerFields.M22 as Float64Array).every(Number.isFinite), 'M11/M22/M12/V13/V23')
const cM22 = buildCornerField(uls, 'M22', m.shells)
const rootVal = (slab: string, xt: number, y: number) => {
  let best = NaN, bd = 1e9
  m.shells.forEach((s: any, i: number) => { if (s.slabId !== slab) return; s.nodes.forEach((nd: number, k: number) => { const n = m.nodes[nd]; const d = Math.hypot(n.x - xt, n.y - y); if (d < bd) { bd = d; best = cM22[4 * i + k] } }) })
  return best
}
const s15 = rootVal('S15', 3.5, 17.5), s13 = rootVal('S13', 3.5, 17.5), s16 = rootVal('S16', 10, 17.5), s14 = rootVal('S14', 10, 17.5)
check('S15 root M22 is negative (hogging)', s15 < -5, `${s15.toFixed(2)} kN·m/m`)
check('S16 root M22 is negative (hogging)', s16 < -5, `${s16.toFixed(2)} kN·m/m`)
check('contour is DISCONTINUOUS across the beam line (S15 vs S13 corner at the same node)', Math.abs(s15 - s13) > 0.5, `S15=${s15.toFixed(2)}  S13=${s13.toFixed(2)}`)
check('cantilever root now > old blended nodal value (-4.57)', Math.abs(s15) > 6 && Math.abs(s16) > 6, `|S15|=${Math.abs(s15).toFixed(2)} |S16|=${Math.abs(s16).toFixed(2)}`)
const cM11 = buildCornerField(uls, 'M11', m.shells)
let minOverBeam = 0; m.shells.forEach((s: any, i: number) => s.nodes.forEach((nd: number, k: number) => { const n = m.nodes[nd]; if (Math.abs(n.x - 7.2) < 1e-6 && n.y > 0.5 && n.y < 5.5 && cM11[4 * i + k] < minOverBeam) minOverBeam = cM11[4 * i + k] }))
check('M11 negative over the interior beam on axis x=7.2', minOverBeam < -3, `min ${minOverBeam.toFixed(2)} kN·m/m`)

/* ---- 3. probe: corner interpolation reproduces corner values at element corners ---- */
{
  const i = 100, sh = m.shells[i], pts = sh.nodes.map((nd: number) => [m.nodes[nd].x, m.nodes[nd].y] as [number, number])
  const v = evalCorner(pts[2][0], pts[2][1], pts, uls.cornerFields.M11, i, sh.nodes.length)
  check('evalCorner returns the corner value at a corner', Math.abs(v - uls.cornerFields.M11[4 * i + 2]) < 1e-6, `${v.toFixed(4)} vs ${uls.cornerFields.M11[4 * i + 2].toFixed(4)}`)
}

/* ---- 4. 3D scene data ---- */
const pal = { ac: [0.04, 0.43, 0.45] as [number, number, number], ink: [0.1, 0.1, 0.1] as [number, number, number], mut: [0.5, 0.5, 0.5] as [number, number, number], bad: [0.9, 0.2, 0.2] as [number, number, number], bg: [1, 1, 1] as [number, number, number] }
const mk = (over: Partial<SceneState> = {}): SceneState => ({ results: R, activeCase: 'SLS', overlay: 'Uz' as OverlayField, extrude3d: true, showMesh: false, wireShadow: true, showReactions: true, ...over })
const sd = buildSceneData(p, mk(), pal)
const nTri = m.shells.reduce((s: number, e: any) => s + (e.nodes.length === 4 ? 2 : 1), 0)
check('slab surface has 2 triangles per Q4 + 1 per T3', sd.slabSurface!.nodeOf.length === nTri * 3, `${sd.slabSurface!.nodeOf.length / 3} tris`)
const allFinite = sd.tris.concat(sd.lines.map(l => l.layer)).every(l => Array.from(l.pos).every(Number.isFinite) && Array.from(l.col).every(c => c >= 0 && c <= 1.0001))
check('all vertices finite, all colours within 0..1', allFinite, `${sd.tris.length} tri layers, ${sd.lines.length} line layers`)
{
  const l = sd.slabSurface!, k = 150 / 1000
  updateDeformedZ(l, sls.nodalW, k)
  let zmin = Infinity; for (let i = 0; i < l.nodeOf.length; i++) zmin = Math.min(zmin, l.pos[3 * i + 2])
  const wmin = Math.min(...Array.from(sls.nodalW as Float64Array)) * k
  check('deformed Z = nodalW·scale (min Z matches min Uz × 150)', Math.abs(zmin - wmin) < 1e-4, `${zmin.toFixed(4)} m vs ${wmin.toFixed(4)} m`)
  updateDeformedZ(l, sls.nodalW, 0)
  let z0 = 0; for (let i = 0; i < l.nodeOf.length; i++) z0 = Math.max(z0, Math.abs(l.pos[3 * i + 2]))
  check('phase 0 returns the undeformed plane (Z = 0)', z0 < 1e-9, `max|Z|=${z0}`)
}
{
  const l = sd.slabSurface!; let inside = 0
  for (let i = 0; i < l.nodeOf.length; i++) if (inOpening(l.pos[3 * i], l.pos[3 * i + 1])) inside++
  check('3D surface has no vertex inside the light-wells / stair void', inside === 0, `${inside} vertices`)
  const cs = buildCornerField(sls, 'Uz', m.shells)
  check('legend range = corner-field range', Math.abs(sd.legend!.vMin - Math.min(...Array.from(cs))) < 1e-9 && Math.abs(sd.legend!.vMax - Math.max(...Array.from(cs))) < 1e-9, `${sd.legend!.vMin.toFixed(3)} … ${sd.legend!.vMax.toFixed(3)} mm`)
}
check('reaction arrows = one per column', sd.reactions.length === p.elements.columns.length, `${sd.reactions.length}`)
check('Σ|reaction| ordering: largest Fz has rel = 1', Math.abs(Math.max(...sd.reactions.map(r => r.rel)) - 1) < 1e-9, 'rel max = 1')
check('no legend when overlay = none', buildSceneData(p, mk({ overlay: 'none' }), pal).legend === null, 'ok')
for (const f of ['M11', 'M22', 'M12', 'MxStar', 'MyStar', 'V13', 'V23', 'VMax', 'MMax', 'MMin'] as OverlayField[]) {
  const d = buildSceneData(p, mk({ activeCase: 'ULS', overlay: f }), pal)
  check(`overlay ${f}: finite legend`, !!d.legend && Number.isFinite(d.legend.vMin) && Number.isFinite(d.legend.vMax) && d.legend.vMax >= d.legend.vMin, `${d.legend!.vMin.toFixed(2)} … ${d.legend!.vMax.toFixed(2)}`)
}
{
  const u = buildSceneData(p, mk({ results: null }), pal)
  check('undeformed model (no results) builds beams, slabs, columns', u.tris.length >= 3 && u.lines.length >= 2, `${u.tris.length} tri layers`)
  const w = buildSceneData(p, mk({ extrude3d: false, showMesh: true }), pal)
  check('wire mode + mesh overlay builds', w.lines.length >= 3, `${w.lines.length} line layers`)
}
{
  const tr = triangulate([[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]])   // L-shape
  const area = tr.reduce((s, [a, b, c]) => { const P = [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]]; return s + Math.abs((P[b][0] - P[a][0]) * (P[c][1] - P[a][1]) - (P[c][0] - P[a][0]) * (P[b][1] - P[a][1])) / 2 }, 0)
  check('triangulate(L-shape) covers the exact area', Math.abs(area - 12) < 1e-9, `area=${area}`)
}
console.log(failed ? `\n${failed} CHECK(S) FAILED` : '\nALL PHASE 4 CHECKS PASSED')
if (failed) throw new Error(`${failed} phase-4 check(s) failed`)
