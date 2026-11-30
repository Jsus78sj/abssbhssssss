/**
 * Phase 4 — pure scene-geometry builder for the Three.js viewer (no `three` import → unit-testable under tsx).
 *
 * Coordinates: X/Y = plan (m), Z = up (m); slab top surface at Z = 0, members hang below.
 * Every vertex may be BOUND to a mesh node: z = nodalW[node]·k + zOff  (k = deformScale·phase / 1000),
 * so the animation only rewrites Z (see `updateDeformedZ`) instead of rebuilding geometry.
 */
import type { Project, Pt } from '../../types/model'
import type { AnalysisResults, OverlayField, CaseResult } from '../../engine/fem/types'
import { beamLine } from '../../engine/geometry'
import { buildCornerField } from '../../engine/fem/fieldUtils'

export type RGB = [number, number, number]

/** Indexed-or-not vertex layer. `idx` absent → consecutive triangles (tri layer) or segment pairs (line layer). */
export interface Layer {
  pos: Float32Array        // xyz
  col: Float32Array        // rgb 0..1 (same vertex count)
  nodeOf: Int32Array       // bound mesh node or -1
  zOff: Float32Array       // z offset added after deformation
  opacity: number          // material opacity (1 = opaque)
}

export interface SceneState {
  results: AnalysisResults | null
  activeCase: string
  overlay: OverlayField
  extrude3d: boolean
  showMesh: boolean
  wireShadow: boolean
  showReactions: boolean
}

export interface SceneData {
  bounds: { cx: number; cy: number; cz: number; span: number; H: number }
  tris: Layer[]            // all triangle layers (slab surface, skirts, beams, columns, undeformed slabs…)
  slabSurface: Layer | null  // the contour surface (also contained in `tris`); null when no results
  lines: { layer: Layer; dashed: boolean; opacity: number }[]
  supports: { x: number; y: number; z: number; fixed: boolean }[]
  reactions: { x: number; y: number; z: number; Fz: number; rel: number }[]
  legend: { vMin: number; vMax: number; field: OverlayField } | null
  deformable: Layer[]      // layers containing bound vertices (convenience)
}

const SHADE: [number[], number][] = [
  [[4, 5, 6, 7], 1.0], [[0, 1, 5, 4], 0.82], [[1, 2, 6, 5], 0.68],
  [[2, 3, 7, 6], 0.78], [[3, 0, 4, 7], 0.90], [[0, 3, 2, 1], 0.56],
]

/** hue 240 (blue, min) → 0 (red, max), same ramp as the 2D contour and legend */
export function contourRgb(t: number): RGB {
  const h = (1 - Math.max(0, Math.min(1, t))) * 240 / 360, s = 0.84, l = 0.5
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q
  const f = (tt: number) => {
    if (tt < 0) tt += 1; if (tt > 1) tt -= 1
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)]
}

class Acc {
  pos: number[] = []; col: number[] = []; nodeOf: number[] = []; zOff: number[] = []
  get n() { return this.pos.length / 3 }
  v(x: number, y: number, z: number, node: number, c: RGB): number {
    this.pos.push(x, y, node >= 0 ? 0 : z); this.col.push(c[0], c[1], c[2]); this.nodeOf.push(node); this.zOff.push(node >= 0 ? z : 0)
    return this.n - 1
  }
  tri(a: number[], b: number[], c: number[], rgb: RGB, na = -1, nb = -1, nc = -1) {
    this.v(a[0], a[1], a[2], na, rgb); this.v(b[0], b[1], b[2], nb, rgb); this.v(c[0], c[1], c[2], nc, rgb)
  }
  layer(opacity = 1): Layer {
    return { pos: new Float32Array(this.pos), col: new Float32Array(this.col), nodeOf: new Int32Array(this.nodeOf), zOff: new Float32Array(this.zOff), opacity }
  }
}

type Corner = [number, number, number, number] // x, y, z, node (-1 = static)

function addPrism(A: Acc, c: Corner[], base: RGB) {
  for (const [ix, shade] of SHADE) {
    const col: RGB = [base[0] * shade, base[1] * shade, base[2] * shade]
    const q = ix.map(i => c[i])
    for (const tri of [[0, 1, 2], [0, 2, 3]]) for (const k of tri) A.v(q[k][0], q[k][1], q[k][2], q[k][3], col)
  }
}
const prismFromSegment = (a: Pt, b: Pt, w: number, zTop: [number, number], zBot: [number, number], na: number, nb: number): Corner[] => {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1
  const nx = (-dy / L) * w * 0.5, ny = (dx / L) * w * 0.5
  return [
    [a[0] - nx, a[1] - ny, zBot[0], na], [b[0] - nx, b[1] - ny, zBot[1], nb], [b[0] + nx, b[1] + ny, zBot[1], nb], [a[0] + nx, a[1] + ny, zBot[0], na],
    [a[0] - nx, a[1] - ny, zTop[0], na], [b[0] - nx, b[1] - ny, zTop[1], nb], [b[0] + nx, b[1] + ny, zTop[1], nb], [a[0] + nx, a[1] + ny, zTop[0], na],
  ]
}

/** Ear-clipping triangulation of a simple polygon → index triples */
export function triangulate(pts: Pt[]): [number, number, number][] {
  const n = pts.length
  if (n < 3) return []
  let area = 0
  for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1] }
  const idx = [...Array(n).keys()]; if (area < 0) idx.reverse()
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const inTri = (p: Pt, a: Pt, b: Pt, c: Pt) => cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12
  const out: [number, number, number][] = []
  let guard = 0
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length]
      const a = pts[i0], b = pts[i1], c = pts[i2]
      if (cross(a, b, c) <= 1e-12) continue
      if (idx.some(j => j !== i0 && j !== i1 && j !== i2 && inTri(pts[j], a, b, c))) continue
      out.push([i0, i1, i2]); idx.splice(k, 1); cut = true; break
    }
    if (!cut) break
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]])
  return out
}

export function getBounds(p: Project) {
  const xs = [...p.grid.x.map(a => a.v), ...p.elements.slabs.flatMap(s => s.pts.map(q => q[0])), ...p.elements.columns.map(c => c.x)]
  const ys = [...p.grid.y.map(a => a.v), ...p.elements.slabs.flatMap(s => s.pts.map(q => q[1])), ...p.elements.columns.map(c => c.y)]
  const x0 = xs.length ? Math.min(...xs) : 0, x1 = xs.length ? Math.max(...xs) : 10
  const y0 = ys.length ? Math.min(...ys) : 0, y1 = ys.length ? Math.max(...ys) : 10
  const H = (p.sections.columns[0]?.height ?? 3000) / 1000
  return { cx: 0.5 * (x0 + x1), cy: 0.5 * (y0 + y1), cz: -0.35 * H, span: Math.max(Math.hypot(x1 - x0, y1 - y0), 4), H }
}

export function buildSceneData(p: Project, st: SceneState, palette: { ac: RGB; ink: RGB; mut: RGB; bad: RGB; bg: RGB }): SceneData {
  const bounds = getBounds(p), H = bounds.H
  const colSec = new Map(p.sections.columns.map(s => [s.name, s]))
  const beamSec = new Map(p.sections.beams.map(s => [s.name, s]))
  const slabSec = new Map(p.sections.slabs.map(s => [s.name, s]))
  const cs: CaseResult | undefined = st.results?.cases[st.activeCase]
  const out: SceneData = { bounds, tris: [], slabSurface: null, lines: [], supports: [], reactions: [], legend: null, deformable: [] }
  const push = (l: Layer, tri = true) => { if (tri) out.tris.push(l); if (l.nodeOf.some(n => n >= 0)) out.deformable.push(l) }
  const lineLayer = (A: Acc, dashed: boolean, opacity: number) => { const l = A.layer(opacity); out.lines.push({ layer: l, dashed, opacity }); if (l.nodeOf.some(n => n >= 0)) out.deformable.push(l) }

  // base grid at Z = -H
  {
    const A = new Acc(), X = [...p.grid.x].sort((a, b) => a.v - b.v), Y = [...p.grid.y].sort((a, b) => a.v - b.v)
    if (X.length >= 2 && Y.length >= 2) {
      for (const a of X) { A.v(a.v, Y[0].v, -H, -1, palette.mut); A.v(a.v, Y[Y.length - 1].v, -H, -1, palette.mut) }
      for (const a of Y) { A.v(X[0].v, a.v, -H, -1, palette.mut); A.v(X[X.length - 1].v, a.v, -H, -1, palette.mut) }
      lineLayer(A, true, 0.28)
    }
  }

  // columns (static), supports, reactions
  const rx = new Map(cs?.columns.map(c => [c.columnId, c]) ?? [])
  const maxFz = Math.max(cs?.summary.maxColFz ?? 1, 1)
  {
    const A = new Acc(), AL = new Acc(), steel: RGB = [112 / 255, 134 / 255, 146 / 255]
    for (const k of p.elements.columns) {
      const sec = colSec.get(k.section) ?? p.sections.columns[0]
      const hc = (sec?.height ?? 3000) / 1000, b = (sec?.b ?? 300) / 1000, h = (sec?.h ?? 300) / 1000
      if (st.extrude3d) {
        const x0 = k.x - b / 2, x1 = k.x + b / 2, y0 = k.y - h / 2, y1 = k.y + h / 2
        addPrism(A, [[x0, y0, -hc, -1], [x1, y0, -hc, -1], [x1, y1, -hc, -1], [x0, y1, -hc, -1], [x0, y0, 0, -1], [x1, y0, 0, -1], [x1, y1, 0, -1], [x0, y1, 0, -1]], steel)
      } else { AL.v(k.x, k.y, 0, -1, palette.ink); AL.v(k.x, k.y, -hc, -1, palette.ink) }
      out.supports.push({ x: k.x, y: k.y, z: -hc, fixed: (sec?.support ?? 'Fixed') === 'Fixed' })
      const cr = rx.get(k.id)
      if (st.showReactions && cr) out.reactions.push({ x: k.x, y: k.y, z: -hc, Fz: cr.Fz, rel: Math.abs(cr.Fz) / maxFz })
    }
    if (A.n) push(A.layer())
    if (AL.n) lineLayer(AL, false, 0.7)
  }

  const outline = (pts: Pt[], z: number, c: RGB, A: Acc) => {
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; A.v(a[0], a[1], z, -1, c); A.v(b[0], b[1], z, -1, c) }
  }

  if (!cs || !st.results) {
    // ---- undeformed model ----
    const AB = new Acc(), bcol: RGB = [74 / 255, 108 / 255, 122 / 255]
    for (const bm of p.elements.beams) {
      const [a, b] = beamLine(bm), sec = beamSec.get(bm.section) ?? p.sections.beams[0]
      const bw = (sec?.b ?? 300) / 1000, bh = (sec?.h ?? 600) / 1000
      if (st.extrude3d) addPrism(AB, prismFromSegment(a, b, bw, [0, 0], [-bh, -bh], -1, -1), bcol)
    }
    if (AB.n) push(AB.layer(0.95))
    if (!st.extrude3d) { const AL = new Acc(); for (const bm of p.elements.beams) { const [a, b] = beamLine(bm); AL.v(a[0], a[1], 0, -1, palette.ink); AL.v(b[0], b[1], 0, -1, palette.ink) } lineLayer(AL, false, 0.9) }
    const AS = new Acc(), SK = new Acc(), AO = new Acc(), OF = new Acc(), AL = new Acc()
    const skirtCol: RGB = [palette.ac[0] * 0.55, palette.ac[1] * 0.55, palette.ac[2] * 0.55]
    for (const s of p.elements.slabs) {
      const t = (slabSec.get(s.section)?.t ?? 200) / 1000
      for (const [i, j, k] of triangulate(s.pts)) AS.tri([s.pts[i][0], s.pts[i][1], 0], [s.pts[j][0], s.pts[j][1], 0], [s.pts[k][0], s.pts[k][1], 0], palette.ac)
      if (st.extrude3d) for (let i = 0; i < s.pts.length; i++) {
        const a = s.pts[i], b = s.pts[(i + 1) % s.pts.length]
        SK.tri([a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], -t], skirtCol); SK.tri([a[0], a[1], 0], [b[0], b[1], -t], [a[0], a[1], -t], skirtCol)
      }
      outline(s.pts, 0.001, palette.ac, AL)
    }
    for (const o of p.elements.openings) {
      for (const [i, j, k] of triangulate(o.pts)) OF.tri([o.pts[i][0], o.pts[i][1], 0.004], [o.pts[j][0], o.pts[j][1], 0.004], [o.pts[k][0], o.pts[k][1], 0.004], palette.bg)
      outline(o.pts, 0.006, palette.bad, AO)
    }
    if (AS.n) out.tris.push(AS.layer(0.35))
    if (SK.n) push(SK.layer(0.5))
    if (OF.n) push(OF.layer())
    if (AL.n) lineLayer(AL, false, 0.9)
    if (AO.n) lineLayer(AO, false, 1)
    return out
  }

  // ---- deformed FEM model ----
  const { nodes, shells, beams } = st.results.mesh
  const field: OverlayField = st.overlay === 'none' ? 'Uz' : st.overlay
  const cField = buildCornerField(cs, field, shells)
  let vMin = Infinity, vMax = -Infinity
  for (let i = 0; i < shells.length; i++) for (let k = 0; k < shells[i].nodes.length; k++) { const v = cField[4 * i + k]; if (v < vMin) vMin = v; if (v > vMax) vMax = v }
  if (!Number.isFinite(vMin)) { vMin = 0; vMax = 1 }
  const vSpan = Math.max(vMax - vMin, 1e-6)

  // contour surface: one vertex per element corner → discontinuous across beam lines (matches the 2D plan)
  {
    const A = new Acc()
    for (let i = 0; i < shells.length; i++) {
      const sh = shells[i], nd = sh.nodes
      const v = nd.map((n, k) => ({ n, c: st.overlay === 'none' ? palette.ac : contourRgb((cField[4 * i + k] - vMin) / vSpan) }))
      const T: number[][] = nd.length === 4 ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 2]]
      for (const t of T) for (const k of t) A.v(nodes[v[k].n].x, nodes[v[k].n].y, 0, v[k].n, v[k].c)
    }
    const l = A.layer(st.overlay === 'none' ? 0.45 : 0.9); out.slabSurface = l; push(l)
    if (st.overlay !== 'none') out.legend = { vMin, vMax, field }
  }

  // slab thickness skirts on free boundary edges
  if (st.extrude3d) {
    const edge = new Map<string, { a: number; b: number; t: number; c: number }>()
    for (const sh of shells) for (let i = 0; i < sh.nodes.length; i++) {
      const a = sh.nodes[i], b = sh.nodes[(i + 1) % sh.nodes.length], key = a < b ? `${a}_${b}` : `${b}_${a}`
      const e = edge.get(key); if (e) e.c++; else edge.set(key, { a, b, t: sh.t, c: 1 })
    }
    const A = new Acc(), c: RGB = [22 / 255 * 1.6, 48 / 255 * 1.6, 58 / 255 * 1.6]
    for (const e of edge.values()) {
      if (e.c !== 1) continue
      const a = nodes[e.a], b = nodes[e.b]
      A.tri([a.x, a.y, 0], [b.x, b.y, 0], [b.x, b.y, -e.t], c, e.a, e.b, e.b); A.tri([a.x, a.y, 0], [b.x, b.y, -e.t], [a.x, a.y, -e.t], c, e.a, e.b, e.a)
    }
    if (A.n) push(A.layer(0.6))
  }

  // beams (extruded prisms hanging under the deformed slab) or centre-lines
  if (st.extrude3d && beams.length) {
    const A = new Acc(), c: RGB = [72 / 255, 102 / 255, 118 / 255]
    for (const bm of beams) {
      const a = nodes[bm.n1], b = nodes[bm.n2]
      const corners = prismFromSegment([a.x, a.y], [b.x, b.y], bm.b, [0, 0], [-bm.h, -bm.h], bm.n1, bm.n2)
      // prismFromSegment binds by (a→na, b→nb) already; deformation applied through nodeOf
      addPrism(A, corners, c)
    }
    push(A.layer(0.95))
  }
  if (beams.length) {
    const A = new Acc()
    for (const bm of beams) { A.v(nodes[bm.n1].x, nodes[bm.n1].y, 0.003, bm.n1, palette.ink); A.v(nodes[bm.n2].x, nodes[bm.n2].y, 0.003, bm.n2, palette.ink) }
    lineLayer(A, false, st.extrude3d ? 0.55 : 0.9)
  }
  if (st.showMesh) {
    const A = new Acc()
    for (const sh of shells) for (let i = 0; i < sh.nodes.length; i++) {
      const a = sh.nodes[i], b = sh.nodes[(i + 1) % sh.nodes.length]
      A.v(nodes[a].x, nodes[a].y, 0.002, a, palette.ink); A.v(nodes[b].x, nodes[b].y, 0.002, b, palette.ink)
    }
    lineLayer(A, false, 0.34)
  }
  if (st.wireShadow) {
    const A = new Acc(); for (const s of p.elements.slabs) outline(s.pts, 0, palette.mut, A)
    lineLayer(A, true, 0.4)
  }
  {
    const A = new Acc(); for (const o of p.elements.openings) outline(o.pts, 0.004, palette.bad, A)
    if (A.n) lineLayer(A, true, 0.9)
  }
  return out
}

/** Rewrite the Z of every bound vertex: z = W[node]·k + zOff   (k = deformScale·phase/1000, W in mm → m) */
export function updateDeformedZ(layer: Layer, W: Float64Array, k: number) {
  const n = layer.nodeOf.length
  for (let i = 0; i < n; i++) { const nd = layer.nodeOf[i]; if (nd >= 0) layer.pos[3 * i + 2] = W[nd] * k + layer.zOff[i] }
}
