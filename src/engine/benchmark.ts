import type { Project, Pt, Slab, Beam, Column, Opening } from '../types/model'
import { benchmarkGrid } from '../types/model'
import { rectPoly, same, round3, segDist } from './geometry'

/**
 * Benchmark model 16.9 m x 19 m.
 * ASSUMPTION: the exact original drawing is not part of the project files, so the slab layout below is a
 * reasonable reconstruction: S1..S14 are the supported panels, S15/S16 are 1.5 m cantilevers beyond axis 2,
 * with a stair void in S6 and two light-wells in S9 and S11.
 */
const X = [0, 4, 7.2, 12.4, 16.9], Y = [0, 1.5, 6, 10, 13, 17.5, 19]
const R: [number, number, number, number][] = [
  [X[0], X[1], 0, 6], [X[1], X[2], 0, 6], [X[2], X[3], 0, 6], [X[3], X[4], 0, 6],          // S1..S4
  [X[0], X[1], 6, 10], [X[1], X[2], 6, 10], [X[2], X[3], 6, 10], [X[3], X[4], 6, 10],      // S5..S8
  [X[0], X[1], 10, 13], [X[1], X[2], 10, 13], [X[2], X[3], 10, 13], [X[3], X[4], 10, 13],  // S9..S12
  [X[0], X[2], 13, 17.5], [X[2], X[4], 13, 17.5],                                         // S13, S14
  [X[0], X[2], 17.5, 19], [X[2], X[4], 17.5, 19],                                         // S15, S16 (cantilevers)
]

export function buildBenchmark(sdl = 2, live = 2): Pick<Project, 'grid' | 'sections' | 'elements' | 'name'> {
  const slabs: Slab[] = R.map(([x0, x1, y0, y1], i) => ({ id: 'S' + (i + 1), pts: rectPoly([x0, y0], [x1, y1]), section: 'S200', sdl, live }))
  const openings: Opening[] = ([
    [[4.4, 6.5], [6.8, 9.5]],      // stair void in S6
    [[2.9, 11], [3.9, 12]],        // light-well beside S9 / inside S9
    [[11.3, 11], [12.3, 12]],      // light-well inside S11
  ] as [Pt, Pt][]).map((r, i) => ({ id: 'O' + (i + 1), pts: rectPoly(r[0], r[1]) }))

  // beams on every edge of the supported slabs (S1..S14), split at every slab vertex lying on the edge
  const supported = slabs.slice(0, 14), verts = slabs.flatMap(s => s.pts), seen = new Set<string>(), segs: [Pt, Pt][] = []
  for (const s of supported) for (let i = 0; i < 4; i++) {
    const a = s.pts[i], b = s.pts[(i + 1) % 4]
    const cuts = verts.filter(v => !same(v, a) && !same(v, b) && segDist(v, a, b).d < 1e-6).concat([a, b])
    cuts.sort((u, v) => Math.hypot(u[0] - a[0], u[1] - a[1]) - Math.hypot(v[0] - a[0], v[1] - a[1]))
    for (let k = 0; k < cuts.length - 1; k++) {
      const p = cuts[k], q = cuts[k + 1]
      if (same(p, q)) continue   // duplicate vertex shared by adjacent slabs -> would create a zero-length beam
      const key = [p, q].map(t => t.map(round3).join(',')).sort().join('|')
      if (!seen.has(key)) { seen.add(key); segs.push([p, q]) }
    }
  }
  const beams: Beam[] = segs.map(([p, q], i) => ({ id: 'B' + (i + 1), p1: p, p2: q, offset: 0, section: 'B300x600', lineLoad: 0 }))
  const nodes = new Map<string, Pt>(); segs.forEach(s => s.forEach(p => nodes.set(p.map(round3).join(','), p)))
  const columns: Column[] = [...nodes.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]).map((p, i) => ({ id: 'C' + (i + 1), x: p[0], y: p[1], section: 'C300x600' }))

  const g = benchmarkGrid()
  return {
    name: 'مشروع معياري 16.9 × 19 m',
    grid: { mode: 'ordinates', x: g.x, y: g.y },
    sections: {
      slabs: [{ name: 'S200', type: 'Shell-Thin', t: 200, cover: 25 }],
      beams: [{ name: 'B300x600', b: 300, h: 600 }],
      columns: [{ name: 'C300x600', b: 300, h: 600, height: 3000, support: 'Fixed' }],
    },
    elements: { columns, beams, slabs, openings },
  }
}
export const BENCH_AXES = { X, Y }
