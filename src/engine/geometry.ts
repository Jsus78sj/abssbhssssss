import type { Pt, Column, Beam, Slab, Opening } from '../types/model'

export const round3 = (n: number) => Math.round(n * 1000) / 1000
export const same = (a: Pt, b: Pt, e = 1e-6) => Math.abs(a[0] - b[0]) < e && Math.abs(a[1] - b[1]) < e

export const signedArea = (p: Pt[]) => {
  let a = 0
  for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q[0] * r[1] - r[0] * q[1] }
  return a / 2
}
export const polyArea = (p: Pt[]) => Math.abs(signedArea(p))
export const ccw = (p: Pt[]) => (signedArea(p) < 0 ? [...p].reverse() : p)

export function centroid(p: Pt[]): Pt {
  const A = signedArea(p)
  if (Math.abs(A) < 1e-12) return [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length]
  let cx = 0, cy = 0
  for (let i = 0; i < p.length; i++) {
    const q = p[i], r = p[(i + 1) % p.length], c = q[0] * r[1] - r[0] * q[1]
    cx += (q[0] + r[0]) * c; cy += (q[1] + r[1]) * c
  }
  return [cx / (6 * A), cy / (6 * A)]
}

export function bbox(p: Pt[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  return { x0, y0, x1, y1 }
}

export function pointInPoly(pt: Pt, poly: Pt[]) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j]
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export function segDist(p: Pt, a: Pt, b: Pt) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy
  const t = L2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2))
  const q: Pt = [a[0] + t * dx, a[1] + t * dy]
  return { d: Math.hypot(p[0] - q[0], p[1] - q[1]), q, t }
}

export function isConvex(p: Pt[]) {
  const s = Math.sign(signedArea(p)); let ok = true
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], c = p[(i + 2) % p.length]
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
    if (cr * s < -1e-9) ok = false
  }
  return ok
}

export const rectPoly = (a: Pt, b: Pt): Pt[] => {
  const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1])
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
}

/** remove duplicate / collinear vertices and round to 1 mm */
export function clean(poly: Pt[]): Pt[] {
  let p = poly.map(q => [round3(q[0]), round3(q[1])] as Pt).filter((q, i, a) => !same(q, a[(i + a.length - 1) % a.length]))
  let changed = true
  while (changed && p.length > 3) {
    changed = false
    for (let i = 0; i < p.length; i++) {
      const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length]
      if (Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) < 1e-9) { p = p.filter((_, k) => k !== i); changed = true; break }
    }
  }
  return p
}

/** Sutherland–Hodgman against the half-plane  p[axis] <= c  ('lt')  or  >= c  ('gt') */
export function clipHalf(poly: Pt[], axis: 0 | 1, c: number, keep: 'lt' | 'gt'): Pt[] {
  const inside = (p: Pt) => (keep === 'lt' ? p[axis] <= c + 1e-12 : p[axis] >= c - 1e-12)
  const out: Pt[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], ia = inside(a), ib = inside(b)
    if (ia) out.push(a)
    if (ia !== ib) {
      const t = (c - a[axis]) / (b[axis] - a[axis])
      out.push(axis === 0 ? [c, a[1] + t * (b[1] - a[1])] : [a[0] + t * (b[0] - a[0]), c])
    }
  }
  return out
}

/** clip `subject` by a CONVEX polygon */
export function clipConvex(subject: Pt[], clipPoly: Pt[]): Pt[] {
  const cp = ccw(clipPoly)
  let out = subject
  for (let i = 0; i < cp.length && out.length; i++) {
    const a = cp[i], b = cp[(i + 1) % cp.length]
    const side = (p: Pt) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
    const inp = out; out = []
    for (let j = 0; j < inp.length; j++) {
      const p = inp[j], q = inp[(j + 1) % inp.length], sp = side(p), sq = side(q)
      if (sp >= 0) out.push(p)
      if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]) }
    }
  }
  return out
}

/** beam centre-line after plan offset; +offset = to the LEFT of p1→p2 */
export function beamLine(b: Pick<Beam, 'p1' | 'p2' | 'offset'>): [Pt, Pt] {
  const dx = b.p2[0] - b.p1[0], dy = b.p2[1] - b.p1[1], L = Math.hypot(dx, dy) || 1
  const nx = (-dy / L) * b.offset, ny = (dx / L) * b.offset
  return [[b.p1[0] + nx, b.p1[1] + ny], [b.p2[0] + nx, b.p2[1] + ny]]
}
export const beamLength = (b: Pick<Beam, 'p1' | 'p2'>) => Math.hypot(b.p2[0] - b.p1[0], b.p2[1] - b.p1[1])

/** slab area minus the openings that lie inside it (m²) */
export function slabAreas(s: Slab, openings: Opening[]) {
  const gross = polyArea(s.pts), convex = isConvex(s.pts); let holes = 0
  for (const o of openings) {
    if (convex) { const c = clipConvex(ccw(o.pts), s.pts); if (c.length >= 3) holes += polyArea(c) }
    else if (pointInPoly(centroid(o.pts), s.pts)) holes += polyArea(o.pts)
  }
  return { gross, holes, net: Math.max(0, gross - holes) }
}

/** split a polygon at every grid line that crosses its interior */
export function splitAtGrid(poly: Pt[], xs: number[], ys: number[]): Pt[][] {
  let parts = [poly]
  for (const axis of [0, 1] as const) {
    for (const c of axis === 0 ? xs : ys) {
      const next: Pt[][] = []
      for (const part of parts) {
        const bb = bbox(part), lo = axis === 0 ? bb.x0 : bb.y0, hi = axis === 0 ? bb.x1 : bb.y1
        if (c > lo + 1e-6 && c < hi - 1e-6) {
          for (const q of [clipHalf(part, axis, c, 'lt'), clipHalf(part, axis, c, 'gt')]) { const k = clean(q); if (k.length >= 3 && polyArea(k) > 1e-6) next.push(k) }
        } else next.push(part)
      }
      parts = next
    }
  }
  return parts
}

export function bayAt(p: Pt, xs: number[], ys: number[]) {
  const X = [...xs].sort((a, b) => a - b), Y = [...ys].sort((a, b) => a - b)
  const i = X.findIndex((v, k) => k < X.length - 1 && p[0] >= v && p[0] <= X[k + 1])
  const j = Y.findIndex((v, k) => k < Y.length - 1 && p[1] >= v && p[1] <= Y[k + 1])
  return i < 0 || j < 0 ? null : { x0: X[i], x1: X[i + 1], y0: Y[j], y1: Y[j + 1] }
}

/** the grid-line segment (between two neighbouring intersections) nearest to p, within tol */
export function gridSegmentAt(p: Pt, xs: number[], ys: number[], tol: number): [Pt, Pt] | null {
  const X = [...xs].sort((a, b) => a - b), Y = [...ys].sort((a, b) => a - b)
  let best: { d: number; seg: [Pt, Pt] } | null = null
  const seg = (S: number[], v: number): [number, number] | null => { const k = S.findIndex((s, i) => i < S.length - 1 && v >= s && v <= S[i + 1]); return k < 0 ? null : [S[k], S[k + 1]] }
  for (const x of X) { const d = Math.abs(p[0] - x), r = seg(Y, p[1]); if (d <= tol && r && (!best || d < best.d)) best = { d, seg: [[x, r[0]], [x, r[1]]] } }
  for (const y of Y) { const d = Math.abs(p[1] - y), r = seg(X, p[0]); if (d <= tol && r && (!best || d < best.d)) best = { d, seg: [[r[0], y], [r[1], y]] } }
  return best ? best.seg : null
}

export type SnapKind = 'end' | 'int' | 'mid' | 'grid' | 'free'
export interface SnapCtx { xs: number[]; ys: number[]; columns: Column[]; beams: Beam[]; slabs: Slab[]; openings: Opening[] }

/** Smart snap: end/vertex > grid intersection > beam mid-point > grid line > free (1 mm) */
export function snapPoint(p: Pt, tol: number, c: SnapCtx, enabled = true): { p: Pt; kind: SnapKind } {
  if (!enabled) return { p: [round3(p[0]), round3(p[1])], kind: 'free' }
  const nearest = (pts: Pt[]) => {
    let b: Pt | null = null, bd = tol
    for (const q of pts) { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d <= bd) { bd = d; b = q } }
    return b
  }
  const ends: Pt[] = [...c.columns.map(k => [k.x, k.y] as Pt), ...c.beams.flatMap(b => [b.p1, b.p2]), ...c.slabs.flatMap(s => s.pts), ...c.openings.flatMap(o => o.pts)]
  const e = nearest(ends); if (e) return { p: e, kind: 'end' }
  const ints: Pt[] = []; for (const x of c.xs) for (const y of c.ys) ints.push([x, y])
  const i = nearest(ints); if (i) return { p: i, kind: 'int' }
  const m = nearest(c.beams.map(b => [(b.p1[0] + b.p2[0]) / 2, (b.p1[1] + b.p2[1]) / 2] as Pt)); if (m) return { p: m, kind: 'mid' }
  let q: Pt = [p[0], p[1]], onGrid = false
  for (const x of c.xs) if (Math.abs(p[0] - x) <= tol) { q[0] = x; onGrid = true }
  for (const y of c.ys) if (Math.abs(p[1] - y) <= tol) { q[1] = y; onGrid = true }
  return { p: [round3(q[0]), round3(q[1])], kind: onGrid ? 'grid' : 'free' }
}
