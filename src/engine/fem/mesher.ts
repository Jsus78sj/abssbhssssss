import type { Project, Pt } from '../../types/model'
import { beamLine, ccw, clean, clipConvex, clipHalf, isConvex, pointInPoly, polyArea, round3, segDist } from '../geometry'
import type { BeamSeg, ColSupport, FemNode, MeshData, ShellElem } from './types'

const EPS = 1e-4

function uniqueSorted(vals: number[], tol = 1e-3): number[] {
  const s = [...vals].sort((a, b) => a - b)
  const out: number[] = []
  for (const v of s) {
    if (!out.length || v - out[out.length - 1] > tol) out.push(round3(v))
  }
  return out
}

function refineBreaks(breaks: number[], maxStep: number): number[] {
  const out: number[] = []
  for (let i = 0; i < breaks.length - 1; i++) {
    const a = breaks[i], b = breaks[i + 1], span = b - a
    const n = Math.max(1, Math.ceil(span / maxStep - 1e-6))
    for (let k = 0; k < n; k++) out.push(round3(a + (span * k) / n))
  }
  if (breaks.length) out.push(round3(breaks[breaks.length - 1]))
  return uniqueSorted(out, 1e-3)
}

export function generateMesh(project: Project, meshSize = 0.5): MeshData {
  const hMax = Math.max(0.2, Math.min(2.0, meshSize))
  const { slabs, beams, columns, openings } = project.elements
  if (!slabs.length && !beams.length) {
    throw new Error('لا توجد بلاطات أو كمرات في النموذج. ارسم عناصر المشروع أو حمّل المشروع المعياري أولاً.')
  }
  if (!columns.length) {
    throw new Error('لا توجد أعمدة (ركائز) في النموذج. أضف أعمدة لإسناد البلاطات والكمرات قبل التحليل.')
  }

  const slabSecMap = new Map(project.sections.slabs.map(s => [s.name, s]))
  const beamSecMap = new Map(project.sections.beams.map(b => [b.name, b]))
  const colSecMap = new Map(project.sections.columns.map(c => [c.name, c]))

  const rawX: number[] = project.grid.x.map(a => a.v)
  const rawY: number[] = project.grid.y.map(a => a.v)
  for (const s of slabs) for (const [x, y] of s.pts) { rawX.push(x); rawY.push(y) }
  for (const o of openings) for (const [x, y] of o.pts) { rawX.push(x); rawY.push(y) }
  for (const c of columns) { rawX.push(c.x); rawY.push(c.y) }
  const beamLines = beams.map(b => ({ b, line: beamLine(b) }))
  for (const { line: [p1, p2] } of beamLines) {
    rawX.push(p1[0], p2[0]); rawY.push(p1[1], p2[1])
  }

  const xs = refineBreaks(uniqueSorted(rawX), hMax)
  const ys = refineBreaks(uniqueSorted(rawY), hMax)

  const nodes: FemNode[] = []
  const nodeMap = new Map<string, number>()
  const getNode = (x: number, y: number): number => {
    const rx = round3(x), ry = round3(y)
    const key = `${rx.toFixed(3)},${ry.toFixed(3)}`
    let id = nodeMap.get(key)
    if (id === undefined) {
      id = nodes.length
      nodes.push({ id, x: rx, y: ry })
      nodeMap.set(key, id)
    }
    return id
  }

  const shells: ShellElem[] = []
  const claimedArea = new Map<string, number>()   // cell -> area already given to a slab (two slabs may share a cut cell)
  const isInsideOpening = (pt: Pt): boolean => openings.some(o => pointInPoly(pt, o.pts))

  for (const slab of slabs) {
    const sec = slabSecMap.get(slab.section) ?? project.sections.slabs[0]
    if (!sec) throw new Error(`قطاع البلاطة "${slab.section}" غير معرّف`)
    const tM = sec.t / 1000
    const poly = ccw(slab.pts)
    const convex = isConvex(poly)

    for (let j = 0; j < ys.length - 1; j++) {
      const y0 = ys[j], y1 = ys[j + 1]
      for (let i = 0; i < xs.length - 1; i++) {
        const x0 = xs[i], x1 = xs[i + 1]
        const cellKey = `${i},${j}`
        const cx = 0.5 * (x0 + x1), cy = 0.5 * (y0 + y1)
        const cellRect: Pt[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
        const cellArea = (x1 - x0) * (y1 - y0)
        if (isInsideOpening([cx, cy])) continue

        // Exact intersection of the cell with the slab. (The old "cell-centre inside the slab" pre-test silently dropped
        // the part of every cell cut by a skew edge whose centre fell on/outside it: lost area AND lost load.)
        let clipped: Pt[] = convex
          ? clipConvex(cellRect, poly)
          : clipHalf(clipHalf(clipHalf(clipHalf(poly, 0, x1, 'lt'), 0, x0, 'gt'), 1, y1, 'lt'), 1, y0, 'gt')
        clipped = clean(clipped)
        if (clipped.length < 3) continue
        let area = polyArea(clipped)
        if (area < 1e-5) continue
        if (!convex && !isConvex(clipped)) {
          // rare: concave piece inside one cell -> fall back to the cell-centre rule for this cell
          if (!pointInPoly([cx, cy], poly)) continue
          clipped = cellRect
          area = cellArea
        }
        const prev = claimedArea.get(cellKey) ?? 0
        if (prev + area > cellArea * (1 + 1e-6)) continue   // overlapping slabs: never double count
        claimedArea.set(cellKey, prev + area)

        if (clipped.length === 4 && Math.abs(area - cellArea) < 1e-4 * cellArea) {
          const nIds = cellRect.map(([px, py]) => getNode(px, py))
          shells.push({
            id: shells.length,
            slabId: slab.id,
            section: slab.section,
            kind: 'Q4',
            nodes: nIds,
            area: cellArea,
            cx,
            cy,
            t: tM,
            sdl: slab.sdl,
            live: slab.live,
          })
        } else {
          const cPoly = ccw(clipped)
          const nIds = cPoly.map(([px, py]) => getNode(px, py))
          for (let k = 1; k < nIds.length - 1; k++) {
            const triPts: Pt[] = [cPoly[0], cPoly[k], cPoly[k + 1]]
            const triA = polyArea(triPts)
            if (triA < 1e-6) continue
            const tcx = (triPts[0][0] + triPts[1][0] + triPts[2][0]) / 3
            const tcy = (triPts[0][1] + triPts[1][1] + triPts[2][1]) / 3
            if (isInsideOpening([tcx, tcy])) continue
            shells.push({
              id: shells.length,
              slabId: slab.id,
              section: slab.section,
              kind: 'T3',
              nodes: [nIds[0], nIds[k], nIds[k + 1]],
              area: triA,
              cx: tcx,
              cy: tcy,
              t: tM,
              sdl: slab.sdl,
              live: slab.live,
            })
          }
        }
      }
    }
  }

  const beamSegs: BeamSeg[] = []
  for (const { b, line: [p1, p2] } of beamLines) {
    const sec = beamSecMap.get(b.section) ?? project.sections.beams[0]
    if (!sec) throw new Error(`قطاع الكمرة "${b.section}" غير معرّف`)
    const totalL = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
    if (totalL < 1e-4) continue

    getNode(p1[0], p1[1])
    getNode(p2[0], p2[1])

    const hits: { t: number; nodeId: number }[] = []
    for (const nd of nodes) {
      const sd = segDist([nd.x, nd.y], p1, p2)
      if (sd.d <= 2e-3) hits.push({ t: sd.t, nodeId: nd.id })
    }
    hits.sort((a, b2) => a.t - b2.t)

    const chain: { s: number; nodeId: number }[] = []
    for (const h of hits) {
      const sPos = h.t * totalL
      if (!chain.length || sPos - chain[chain.length - 1].s > EPS) {
        chain.push({ s: sPos, nodeId: h.nodeId })
      }
    }
    const finalChain: { s: number; nodeId: number }[] = [chain[0]]
    for (let k = 0; k < chain.length - 1; k++) {
      const a = chain[k], z = chain[k + 1], segL = z.s - a.s
      const sub = Math.max(1, Math.ceil(segL / hMax - 1e-6))
      for (let m = 1; m < sub; m++) {
        const frac = (a.s + (segL * m) / sub) / totalL
        const px = p1[0] + (p2[0] - p1[0]) * frac
        const py = p1[1] + (p2[1] - p1[1]) * frac
        finalChain.push({ s: frac * totalL, nodeId: getNode(px, py) })
      }
      finalChain.push(z)
    }

    for (let k = 0; k < finalChain.length - 1; k++) {
      const a = finalChain[k], z = finalChain[k + 1]
      const segL = z.s - a.s
      if (segL < 1e-4) continue
      beamSegs.push({
        id: beamSegs.length,
        beamId: b.id,
        section: b.section,
        n1: a.nodeId,
        n2: z.nodeId,
        s0: a.s,
        L: segL,
        b: sec.b / 1000,
        h: sec.h / 1000,
        lineLoad: b.lineLoad,
      })
    }
  }

  const colSupports: ColSupport[] = columns.map(c => {
    const sec = colSecMap.get(c.section) ?? project.sections.columns[0]
    if (!sec) throw new Error(`قطاع العمود "${c.section}" غير معرّف`)
    return {
      columnId: c.id,
      section: c.section,
      node: getNode(c.x, c.y),
      b: sec.b / 1000,
      h: sec.h / 1000,
      height: sec.height / 1000,
      support: sec.support,
    }
  })

  if (!shells.length && !beamSegs.length) {
    throw new Error('لم تُولَّد أي عناصر تحليلية؛ تأكد أن البلاطات ليست مغطاة بالكامل بالفتحات.')
  }

  return { meshSize: hMax, nodes, shells, beams: beamSegs, columns: colSupports }
}
