import { ecGPa, type Project, type Pt } from '../../types/model'
import {
  beamSegmentForces,
  beamStiffnessAndLoad,
  columnRotationalK,
  dktCenterForces,
  dktVertexMoments,
  dktStiffnessAndLoad,
  mitc4CenterForces,
  mitc4NodalForces,
  mitc4StiffnessAndLoad,
  type BeamElemMatrices,
} from './elements'
import { generateMesh } from './mesher'
import { recoverNodalFields, type CentreSample } from './recovery'
import { rcmOrder, SkylineLDLT } from './sparse'
import type {
  AnalysisProgress,
  AnalysisResults,
  BeamResult,
  CaseResult,
  ColumnReaction,
  ShellForce,
} from './types'

export function runAnalysis(
  project: Project,
  meshSize = 0.5,
  onProgress?: (p: AnalysisProgress) => void,
): AnalysisResults {
  const t0 = performance.now()
  const report = (stage: AnalysisProgress['stage'], label: string, pct: number) =>
    onProgress?.({ stage, label, pct })

  report('mesh', 'توليد الشبكة المتوافقة (Meshing)...', 10)
  const mesh = generateMesh(project, meshSize)
  const { nodes, shells, beams, columns } = mesh
  const nNodes = nodes.length
  const totalDofs = 3 * nNodes

  const E = ecGPa(project.materials.fcu) * 1e6
  const nu = project.materials.nu
  const gamma = project.materials.gamma

  report('assemble', 'ترتيب العقد وتقليص النطاق (RCM)...', 25)
  const adjSets: Set<number>[] = Array.from({ length: nNodes }, () => new Set<number>())
  for (const sh of shells) {
    for (let i = 0; i < sh.nodes.length; i++) {
      for (let j = i + 1; j < sh.nodes.length; j++) {
        adjSets[sh.nodes[i]].add(sh.nodes[j])
        adjSets[sh.nodes[j]].add(sh.nodes[i])
      }
    }
  }
  for (const bm of beams) {
    adjSets[bm.n1].add(bm.n2)
    adjSets[bm.n2].add(bm.n1)
  }
  const order = rcmOrder(nNodes, adjSets.map(s => [...s]))

  const isFixedW = new Uint8Array(nNodes)
  for (const col of columns) isFixedW[col.node] = 1

  const dofMap = new Int32Array(totalDofs).fill(-1)
  let freeDofs = 0
  for (let k = 0; k < nNodes; k++) {
    const nd = order[k]
    if (!isFixedW[nd]) dofMap[3 * nd] = freeDofs++
    dofMap[3 * nd + 1] = freeDofs++
    dofMap[3 * nd + 2] = freeDofs++
  }

  const colHeights = new Int32Array(freeDofs)
  const registerElemDofs = (dofs: number[]) => {
    let minEq = freeDofs
    const eqs: number[] = []
    for (const d of dofs) {
      const eq = dofMap[d]
      if (eq >= 0) { eqs.push(eq); if (eq < minEq) minEq = eq }
    }
    for (const eq of eqs) {
      const h = eq - minEq
      if (h > colHeights[eq]) colHeights[eq] = h
    }
  }

  for (const sh of shells) {
    const dofs: number[] = []
    for (const nd of sh.nodes) dofs.push(3 * nd, 3 * nd + 1, 3 * nd + 2)
    registerElemDofs(dofs)
  }
  for (const bm of beams) {
    registerElemDofs([3 * bm.n1, 3 * bm.n1 + 1, 3 * bm.n1 + 2, 3 * bm.n2, 3 * bm.n2 + 1, 3 * bm.n2 + 2])
  }

  report('assemble', 'تجميع مصفوفة الجساءة والأحمال...', 42)
  const sky = new SkylineLDLT(freeDofs, colHeights)

  const colNodeIndex = new Map<number, number>()
  const colNodes: number[] = []
  for (const col of columns) {
    if (!colNodeIndex.has(col.node)) {
      colNodeIndex.set(col.node, colNodes.length)
      colNodes.push(col.node)
    }
  }
  const reactRowMaps: Map<number, number>[] = colNodes.map(() => new Map<number, number>())
  const addK = (d1: number, d2: number, val: number) => {
    const e1 = dofMap[d1], e2 = dofMap[d2]
    if (e1 >= 0 && e2 >= 0) {
      if (e1 <= e2) sky.add(e1, e2, val)
    } else if (e1 < 0 && e2 >= 0) {
      const ci = colNodeIndex.get(Math.floor(d1 / 3))
      if (ci !== undefined) reactRowMaps[ci].set(d2, (reactRowMaps[ci].get(d2) ?? 0) + val)
    }
  }

  const patternNames = project.patterns.map(p => p.name)
  const FFull: Record<string, Float64Array> = {}
  const appliedTotal: Record<string, number> = {}
  for (const pn of patternNames) {
    FFull[pn] = new Float64Array(totalDofs)
    appliedTotal[pn] = 0
  }

  const shellCoords: Pt[][] = []
  for (const sh of shells) {
    const coords: Pt[] = sh.nodes.map(id => [nodes[id].x, nodes[id].y])
    shellCoords.push(coords)
    const { Ke, FeUnit } =
      sh.kind === 'Q4'
        ? mitc4StiffnessAndLoad(coords, E, nu, sh.t, 1)
        : dktStiffnessAndLoad(coords, E, nu, sh.t, 1)
    const ndof = sh.nodes.length * 3
    const dofs = new Int32Array(ndof)
    for (let i = 0; i < sh.nodes.length; i++) {
      dofs[3 * i] = 3 * sh.nodes[i]
      dofs[3 * i + 1] = 3 * sh.nodes[i] + 1
      dofs[3 * i + 2] = 3 * sh.nodes[i] + 2
    }
    for (let a = 0; a < ndof; a++) {
      for (let b = 0; b < ndof; b++) addK(dofs[a], dofs[b], Ke[a * ndof + b])
    }

    for (const pat of project.patterns) {
      let qDown = 0
      if (pat.selfWeight) qDown += pat.selfWeight * gamma * sh.t
      if (pat.type === 'SuperDead') qDown += sh.sdl
      if (pat.type === 'Live') qDown += sh.live
      if (qDown === 0) continue
      const fArr = FFull[pat.name]
      for (let a = 0; a < ndof; a++) fArr[dofs[a]] += -qDown * FeUnit[a]
      appliedTotal[pat.name] += qDown * sh.area
    }
  }

  const beamMats: BeamElemMatrices[] = []
  for (const bm of beams) {
    const p1: Pt = [nodes[bm.n1].x, nodes[bm.n1].y]
    const p2: Pt = [nodes[bm.n2].x, nodes[bm.n2].y]
    const m = beamStiffnessAndLoad(p1, p2, E, nu, bm.b, bm.h)
    beamMats.push(m)
    const dofs = [3 * bm.n1, 3 * bm.n1 + 1, 3 * bm.n1 + 2, 3 * bm.n2, 3 * bm.n2 + 1, 3 * bm.n2 + 2]
    for (let a = 0; a < 6; a++) {
      for (let b = 0; b < 6; b++) addK(dofs[a], dofs[b], m.Ke[a * 6 + b])
    }
    for (const pat of project.patterns) {
      let wDown = 0
      if (pat.selfWeight) wDown += pat.selfWeight * gamma * bm.b * bm.h
      if (pat.type === 'SuperDead') wDown += bm.lineLoad
      if (wDown === 0) continue
      const fArr = FFull[pat.name]
      for (let a = 0; a < 6; a++) fArr[dofs[a]] += -wDown * m.FeUnit[a]
      appliedTotal[pat.name] += wDown * bm.L
    }
  }

  const colSprings = columns.map(col => {
    const { kx, ky } = columnRotationalK(E, col.b, col.h, col.height, col.support)
    const ex = dofMap[3 * col.node + 1], ey = dofMap[3 * col.node + 2]
    if (ex >= 0) sky.add(ex, ex, kx)
    if (ey >= 0) sky.add(ey, ey, ky)
    return { kx, ky }
  })

  report('factor', 'تحليل المصفوفة المباشر (Skyline LDLᵀ)...', 65)
  sky.factorize()

  report('solve', 'حل حالات الأحمال (Dead, SuperDead, Live)...', 80)
  const uPatterns: Record<string, Float64Array> = {}
  for (const pat of project.patterns) {
    const rhs = new Float64Array(freeDofs)
    const fFull = FFull[pat.name]
    for (let d = 0; d < totalDofs; d++) {
      const eq = dofMap[d]
      if (eq >= 0) rhs[eq] = fFull[d]
    }
    const uRed = sky.solve(rhs)
    const uFull = new Float64Array(totalDofs)
    for (let d = 0; d < totalDofs; d++) {
      const eq = dofMap[d]
      if (eq >= 0) uFull[d] = uRed[eq]
    }
    uPatterns[pat.name] = uFull
  }

  report('post', 'استخراج العزوم والقص وردود الأفعال والتحقق من الاتزان...', 92)

  const beamGroups = new Map<string, number[]>()
  beams.forEach((bm, idx) => {
    const arr = beamGroups.get(bm.beamId) ?? []
    arr.push(idx)
    beamGroups.set(bm.beamId, arr)
  })

  const buildCaseResult = (
    name: string,
    kind: 'pattern' | 'combo',
    factors: Record<string, number>,
  ): CaseResult => {
    const u = new Float64Array(totalDofs)
    const f = new Float64Array(totalDofs)
    let appliedKN = 0
    for (const [pn, fac] of Object.entries(factors)) {
      if (!fac || !uPatterns[pn]) continue
      const up = uPatterns[pn], fp = FFull[pn]
      for (let i = 0; i < totalDofs; i++) {
        u[i] += fac * up[i]
        f[i] += fac * fp[i]
      }
      appliedKN += fac * appliedTotal[pn]
    }

    const nodalW = new Float64Array(nNodes)
    let minUzMM = 0, maxUzMM = 0
    for (let i = 0; i < nNodes; i++) {
      const wmm = u[3 * i] * 1000
      nodalW[i] = wmm
      if (wmm < minUzMM) minUzMM = wmm
      if (wmm > maxUzMM) maxUzMM = wmm
    }

    const shellRes: ShellForce[] = []
    const cornerValues: number[][][] = []
    const centreSamples: CentreSample[] = []
    let maxM11 = -Infinity, minM11 = Infinity, maxM22 = -Infinity, minM22 = Infinity, maxVSlab = 0

    for (let idx = 0; idx < shells.length; idx++) {
      const sh = shells[idx]
      const ndof = sh.nodes.length * 3
      const ue = new Float64Array(ndof)
      for (let i = 0; i < sh.nodes.length; i++) {
        const nd = sh.nodes[i]
        ue[3 * i] = u[3 * nd]; ue[3 * i + 1] = u[3 * nd + 1]; ue[3 * i + 2] = u[3 * nd + 2]
      }
      const sf =
        sh.kind === 'Q4'
          ? mitc4CenterForces(shellCoords[idx], E, nu, sh.t, ue)
          : dktCenterForces(shellCoords[idx], E, nu, sh.t, ue)
      const avg = 0.5 * (sf.M11 + sf.M22)
      const rad = Math.hypot(0.5 * (sf.M11 - sf.M22), sf.M12)
      const MMax = avg + rad, MMin = avg - rad
      const VMax = Math.hypot(sf.V13, sf.V23)
      shellRes.push({
        elemId: sh.id, slabId: sh.slabId, cx: sh.cx, cy: sh.cy,
        M11: sf.M11, M22: sf.M22, M12: sf.M12, MMax, MMin,
        V13: sf.V13, V23: sf.V23, VMax,
      })
      if (sf.M11 > maxM11) maxM11 = sf.M11
      if (sf.M11 < minM11) minM11 = sf.M11
      if (sf.M22 > maxM22) maxM22 = sf.M22
      if (sf.M22 < minM22) minM22 = sf.M22
      if (VMax > maxVSlab) maxVSlab = VMax
      // nodal recovery inputs: Q4 -> 2x2 Gauss points extrapolated to corners; T3 -> DKT vertex moments; + centre value
      centreSamples.push({ x: sh.cx, y: sh.cy, v: [sf.M11, sf.M22, sf.M12, sf.V13, sf.V23] })
      cornerValues.push(
        sh.kind === 'Q4'
          ? mitc4NodalForces(shellCoords[idx], E, nu, sh.t, ue).map(f => [f.M11, f.M22, f.M12, f.V13, f.V23])
          : dktVertexMoments(shellCoords[idx], E, nu, sh.t, ue).map(m => [m.M11, m.M22, m.M12, sf.V13, sf.V23]),
      )
    }
    // Nodal recovery: corner extrapolation + averaging (interior) / ZZ boundary rule (edges)
    let nodalM11: Float64Array = new Float64Array(nNodes)
    let nodalM22: Float64Array = new Float64Array(nNodes)
    let nodalM12: Float64Array = new Float64Array(nNodes)
    let nodalV13: Float64Array = new Float64Array(nNodes)
    let nodalV23: Float64Array = new Float64Array(nNodes)
    const nodalVMax = new Float64Array(nNodes)
    if (shells.length) {
      const [m11, m22, m12, v13, v23] = recoverNodalFields(nodes, shells.map(s => s.nodes), shells.map(s => s.area), cornerValues, centreSamples, 5)
      nodalM11 = m11; nodalM22 = m22; nodalM12 = m12; nodalV13 = v13; nodalV23 = v23
      for (let i = 0; i < nNodes; i++) nodalVMax[i] = Math.hypot(v13[i], v23[i])
    }
    // Phase 4: slab-by-slab recovery -> discontinuous corner values (no blending across beam lines / slab edges)
    let cornerFields: CaseResult['cornerFields']
    if (shells.length) {
      const nS = shells.length
      const cf = {
        M11: new Float64Array(nS * 4), M22: new Float64Array(nS * 4), M12: new Float64Array(nS * 4),
        V13: new Float64Array(nS * 4), V23: new Float64Array(nS * 4),
      }
      const keys = ['M11', 'M22', 'M12', 'V13', 'V23'] as const
      const groups = new Map<string, number[]>()
      shells.forEach((s, i) => { const g = groups.get(s.slabId); if (g) g.push(i); else groups.set(s.slabId, [i]) })
      for (const idxs of groups.values()) {
        const rec = recoverNodalFields(
          nodes, idxs.map(i => shells[i].nodes), idxs.map(i => shells[i].area),
          idxs.map(i => cornerValues[i]), idxs.map(i => centreSamples[i]), 5,
        )
        for (const i of idxs) shells[i].nodes.forEach((nd, k) => { keys.forEach((key, f) => { cf[key][4 * i + k] = rec[f][nd] }) })
      }
      cornerFields = cf
    }
    if (!shells.length) { maxM11 = minM11 = maxM22 = minM22 = 0 }

    const beamResults: BeamResult[] = []
    let maxBeamM3 = -Infinity, minBeamM3 = Infinity, maxBeamV2 = 0
    for (const [beamId, segIdxs] of beamGroups.entries()) {
      segIdxs.sort((a, b) => beams[a].s0 - beams[b].s0)
      const stations: BeamResult['stations'] = []
      let bMaxM = -Infinity, bMinM = Infinity, bMaxV = 0, bMaxT = 0
      let totalLen = 0
      for (const si of segIdxs) {
        const seg = beams[si]
        totalLen = Math.max(totalLen, seg.s0 + seg.L)
        let wDown = 0
        for (const pat of project.patterns) {
          const fac = factors[pat.name] ?? 0
          if (!fac) continue
          if (pat.selfWeight) wDown += fac * pat.selfWeight * gamma * seg.b * seg.h
          if (pat.type === 'SuperDead') wDown += fac * seg.lineLoad
        }
        const uSeg = new Float64Array([
          u[3 * seg.n1], u[3 * seg.n1 + 1], u[3 * seg.n1 + 2],
          u[3 * seg.n2], u[3 * seg.n2 + 1], u[3 * seg.n2 + 2],
        ])
        const sts = beamSegmentForces(beamMats[si], -wDown, uSeg, 3)
        for (const st of sts) {
          stations.push({ s: seg.s0 + st.s, V2: st.V2, M3: st.M3, T: st.T, Uz: st.Uz })
          if (st.M3 > bMaxM) bMaxM = st.M3
          if (st.M3 < bMinM) bMinM = st.M3
          if (Math.abs(st.V2) > bMaxV) bMaxV = Math.abs(st.V2)
          if (Math.abs(st.T) > bMaxT) bMaxT = Math.abs(st.T)
        }
      }
      if (bMaxM > maxBeamM3) maxBeamM3 = bMaxM
      if (bMinM < minBeamM3) minBeamM3 = bMinM
      if (bMaxV > maxBeamV2) maxBeamV2 = bMaxV
      beamResults.push({
        beamId,
        section: beams[segIdxs[0]].section,
        length: totalLen,
        stations,
        maxM3: bMaxM,
        minM3: bMinM,
        maxV2: bMaxV,
        maxT: bMaxT,
      })
    }
    if (!beamResults.length) { maxBeamM3 = minBeamM3 = 0 }

    const nodeColCount = new Map<number, number>()
    for (const c of columns) nodeColCount.set(c.node, (nodeColCount.get(c.node) ?? 0) + 1)

    const colResults: ColumnReaction[] = []
    let reactionKN = 0, maxColFz = 0
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i]
      const ci = colNodeIndex.get(col.node)!
      let ku = 0
      for (const [d2, kval] of reactRowMaps[ci].entries()) ku += kval * u[d2]
      const rawRz = ku - f[3 * col.node]
      const share = rawRz / (nodeColCount.get(col.node) ?? 1)
      const Mx = colSprings[i].kx * u[3 * col.node + 1]
      const My = colSprings[i].ky * u[3 * col.node + 2]
      reactionKN += share
      if (Math.abs(share) > maxColFz) maxColFz = Math.abs(share)
      colResults.push({
        columnId: col.columnId,
        section: col.section,
        x: nodes[col.node].x,
        y: nodes[col.node].y,
        Fz: share,
        Mx,
        My,
      })
    }

    const errorPercent =
      Math.abs(appliedKN) > 1e-6 ? (Math.abs(reactionKN - appliedKN) / Math.abs(appliedKN)) * 100 : 0

    return {
      name,
      kind,
      nodalW,
      nodalM11,
      nodalM22,
      nodalM12,
      nodalV13,
      nodalV23,
      nodalVMax,
      cornerFields,
      shells: shellRes,
      beams: beamResults,
      columns: colResults,
      equilibrium: { appliedKN, reactionKN, errorPercent },
      summary: {
        minUzMM,
        maxUzMM,
        maxM11,
        minM11,
        maxM22,
        minM22,
        maxVSlab,
        maxBeamM3,
        minBeamM3,
        maxBeamV2,
        maxColFz,
      },
    }
  }

  const cases: Record<string, CaseResult> = {}
  const caseOrder: string[] = []
  for (const combo of project.combos) {
    cases[combo.name] = buildCaseResult(combo.name, 'combo', combo.factors)
    caseOrder.push(combo.name)
  }
  for (const pat of project.patterns) {
    cases[pat.name] = buildCaseResult(pat.name, 'pattern', { [pat.name]: 1 })
    caseOrder.push(pat.name)
  }

  const solveMs = Math.round(performance.now() - t0)
  const shellsQ4 = shells.filter(s => s.kind === 'Q4').length
  const shellsT3 = shells.length - shellsQ4

  return {
    timestamp: Date.now(),
    solveMs,
    mesh,
    stats: {
      nodes: nNodes,
      shellsQ4,
      shellsT3,
      beamSegs: beams.length,
      columns: columns.length,
      totalDofs,
      freeDofs,
      halfBandwidth: sky.maxHalfBandwidth,
      skylineEntries: sky.totalEntries,
    },
    cases,
    caseOrder,
  }
}
