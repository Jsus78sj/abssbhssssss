import type { Project, Slab } from '../../types/model'
import type { AnalysisResults, CaseResult } from '../fem/types'
import { bbox, beamLine, segDist } from '../geometry'
import { woodArmerBot, woodArmerTop } from '../fem/fieldUtils'
import type { CalcStep, DesignSettings, DesignStatus, SlabDesignResult, SlabLayerDesign } from '../../types/design'
import {
  K_PRIME,
  deflectionModFactor,
  f2,
  f3,
  f4,
  meshAreaPerM,
  minSteelRatio,
  solveSinglyReinforced,
  vMaxBS8110,
  vcBS8110,
} from './bs8110Common'

/** Pick optimal bar diameter and standard spacing satisfying As_prov >= As_req and s <= min(3d, 750) */
export function selectSlabReinforcement(
  asReqMM2: number,
  dMM: number,
  preferredDias: number[],
  preferredSpacings: number[],
): { barDia: number; spacing: number; sMaxMM: number; asProvMM2: number; notation: string } {
  const sMaxMM = Math.min(3 * dMM, 750)
  const dias = [...new Set(preferredDias.length ? preferredDias : [10, 12, 16])].sort((a, b) => a - b)
  const spList = [...new Set(preferredSpacings.length ? preferredSpacings : [100, 125, 150, 175, 200])]
    .filter(s => s <= sMaxMM)
    .sort((a, b) => b - a) // prefer wider practical spacing first if same bar dia

  const effectiveSpacings = spList.length ? spList : [Math.max(75, Math.floor(sMaxMM / 25) * 25)]

  let best: { barDia: number; spacing: number; asProvMM2: number; score: number } | null = null
  for (const dia of dias) {
    for (const s of effectiveSpacings) {
      const prov = meshAreaPerM(dia, s)
      if (prov + 1e-6 >= asReqMM2) {
        // Prefer minimal steel area with a slight bonus for wider spacing (easier site fixing)
        const score = prov - s * 0.15
        if (!best || score < best.score) {
          best = { barDia: dia, spacing: s, asProvMM2: prov, score }
        }
      }
    }
    if (best) break // Found practical layout with smallest preferred diameter
  }

  if (!best) {
    // Fallback to heavier bars / tighter spacing if moment is very large
    for (const dia of [...dias, 16, 20, 25]) {
      for (const s of [100, 75]) {
        if (s > sMaxMM) continue
        const prov = meshAreaPerM(dia, s)
        if (prov + 1e-6 >= asReqMM2) {
          best = { barDia: dia, spacing: s, asProvMM2: prov, score: prov }
          break
        }
      }
      if (best) break
    }
  }

  if (!best) {
    const dia = Math.max(...dias, 20)
    const s = Math.min(100, Math.max(75, Math.floor(sMaxMM / 25) * 25))
    best = { barDia: dia, spacing: s, asProvMM2: meshAreaPerM(dia, s), score: 0 }
  }

  return {
    barDia: best.barDia,
    spacing: best.spacing,
    sMaxMM,
    asProvMM2: best.asProvMM2,
    notation: `T${best.barDia}@${best.spacing}`,
  }
}

/** Design one reinforcement layer of a 1 m slab strip according to BS 8110-97 */
export function designSlabLayer(
  label: string,
  momentKNm: number,
  hMM: number,
  dMM: number,
  fcu: number,
  fy: number,
  settings: DesignSettings,
): SlabLayerDesign {
  const bMM = 1000
  const flex = solveSinglyReinforced(momentKNm, bMM, dMM, fcu, fy)
  const asMinMM2 = minSteelRatio(fy) * bMM * hMM
  const asReqMM2 = Math.max(flex.asCalcMM2, asMinMM2)
  const bars = selectSlabReinforcement(asReqMM2, dMM, settings.slabDias, settings.slabSpacings)
  const status: DesignStatus = flex.overReinforced ? 'FAIL' : 'PASS'

  return {
    label,
    momentKNm: Math.abs(momentKNm),
    dMM,
    K: flex.K,
    KPrime: K_PRIME,
    overReinforced: flex.overReinforced,
    zMM: flex.zMM,
    asCalcMM2: flex.asCalcMM2,
    asMinMM2,
    asReqMM2,
    ...bars,
    status,
  }
}

/** Detect whether slab is a cantilever (1 supported edge), continuous, or simply supported */
function classifySlabSupport(
  slab: Slab,
  project: Project,
  maxTopM: number,
  maxBotM: number,
): { kind: 'Cantilever' | 'Continuous' | 'Simply Supported'; spanM: number; spanAxis: 'X' | 'Y' } {
  const bb = bbox(slab.pts)
  const lx = Math.max(bb.x1 - bb.x0, 0.1)
  const ly = Math.max(bb.y1 - bb.y0, 0.1)
  const beams = project.elements.beams.map(b => beamLine(b))

  const supportedEdges: { len: number; dx: number; dy: number }[] = []
  for (let i = 0; i < slab.pts.length; i++) {
    const a = slab.pts[i], b = slab.pts[(i + 1) % slab.pts.length]
    const mid: [number, number] = [0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1])]
    const hasBeam = beams.some(([p1, p2]) => segDist(mid, p1, p2).d < 0.15)
    if (hasBeam) {
      supportedEdges.push({ len: Math.hypot(b[0] - a[0], b[1] - a[1]), dx: b[0] - a[0], dy: b[1] - a[1] })
    }
  }

  // Cantilever: only 1 edge supported by a beam (e.g. S15 and S16 in the 16.9x19m benchmark)
  if (supportedEdges.length === 1) {
    const e = supportedEdges[0]
    const horiz = Math.abs(e.dx) >= Math.abs(e.dy)
    // The cantilever spans perpendicular to its supported edge: a horizontal root edge -> span along Y
    return { kind: 'Cantilever', spanM: horiz ? ly : lx, spanAxis: horiz ? 'Y' : 'X' }
  }

  // Also detect cantilever strip supported only by columns along one edge
  if (supportedEdges.length === 0) {
    const colsOnEdges = new Set<number>()
    for (let i = 0; i < slab.pts.length; i++) {
      const a = slab.pts[i], b = slab.pts[(i + 1) % slab.pts.length]
      if (project.elements.columns.some(c => segDist([c.x, c.y], a, b).d < 0.15)) colsOnEdges.add(i)
    }
    if (colsOnEdges.size === 1) {
      const idx = [...colsOnEdges][0]
      const a = slab.pts[idx], b = slab.pts[(idx + 1) % slab.pts.length]
      const horiz = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1])
      return { kind: 'Cantilever', spanM: horiz ? ly : lx, spanAxis: horiz ? 'Y' : 'X' }
    }
  }

  const shortSpan = Math.min(lx, ly)
  const continuous = maxTopM > 0.25 * Math.max(maxBotM, 1.0)
  return { kind: continuous ? 'Continuous' : 'Simply Supported', spanM: shortSpan, spanAxis: lx <= ly ? 'X' : 'Y' }
}

/** Direct standalone slab calculation (also used for BS 8110 hand-calc verification tests) */
export function designSlabFromForces(params: {
  slabId: string
  section: string
  hMM: number
  coverMM: number
  lxM: number
  lyM: number
  spanM: number
  supportKind: 'Cantilever' | 'Continuous' | 'Simply Supported'
  /** Direction of the governing span (cantilever: perpendicular to the supported edge). Default: the shorter side. */
  spanAxis?: 'X' | 'Y'
  fcu: number
  fy: number
  mxBot: number
  myBot: number
  mxTop: number
  myTop: number
  vEdKNm: number
  uzShortMM: number
  settings: DesignSettings
}): SlabDesignResult {
  const {
    slabId, section, hMM, coverMM, lxM, lyM, spanM, supportKind,
    fcu, fy, mxBot, myBot, mxTop, myTop, vEdKNm, uzShortMM, settings,
  } = params
  const spanAxis: 'X' | 'Y' = params.spanAxis ?? (lxM <= lyM ? 'X' : 'Y')

  const refDia = settings.slabDias[0] ?? 10
  // Outer (upper-most for hogging cantilever / lower-most for sagging) layer = main bars in the span direction
  const outerAxis: 'X' | 'Y' = spanAxis
  const dOuter = Math.max(30, hMM - coverMM - refDia / 2)
  const dInner = Math.max(25, hMM - coverMM - 1.5 * refDia)
  const dX = outerAxis === 'X' ? dOuter : dInner
  const dY = outerAxis === 'Y' ? dOuter : dInner

  const botX = designSlabLayer('B1 (سفلي X)', mxBot, hMM, dX, fcu, fy, settings)
  const botY = designSlabLayer('B2 (سفلي Y)', myBot, hMM, dY, fcu, fy, settings)
  const topX = designSlabLayer('T1 (علوي X)', mxTop, hMM, dX, fcu, fy, settings)
  const topY = designSlabLayer('T2 (علوي Y)', myTop, hMM, dY, fcu, fy, settings)

  // Shear check (BS 8110 Table 3.8)
  const dShear = Math.min(dX, dY)
  const asShear = Math.max(botX.asProvMM2, botY.asProvMM2, topX.asProvMM2, topY.asProvMM2)
  const vMPa = (Math.abs(vEdKNm) * 1000) / (1000 * dShear)
  const vcMPa = vcBS8110(asShear, 1000, dShear, fcu)
  const vMaxMPa = vMaxBS8110(fcu)
  const shearRatio = vcMPa > 1e-6 ? vMPa / vcMPa : 99
  const shearPass = vMPa <= vcMPa && vMPa <= vMaxMPa

  // Deflection check (BS 8110 Table 3.9 & 3.10 + SLS Uz <= L/250)
  const basicLd = supportKind === 'Cantilever' ? 7 : supportKind === 'Continuous' ? 26 : 20
  const govLayer =
    supportKind === 'Cantilever'
      ? (spanAxis === 'X' ? topX : topY) // main hogging bars run along the cantilever span
      : (spanAxis === 'X' ? botX : botY)
  const mfRes = deflectionModFactor(govLayer.momentKNm, 1000, govLayer.dMM, fy, govLayer.asReqMM2, govLayer.asProvMM2)
  const allowLd = basicLd * mfRes.mf
  const actualLd = (spanM * 1000) / govLayer.dMM
  const ldPass = actualLd <= allowLd

  const uzLongMM = uzShortMM * settings.longTermFactor
  const uzAllowMM = (spanM * 1000) / 250
  const uzPass = uzLongMM <= uzAllowMM

  const warnings: string[] = []
  const layers = [botX, botY, topX, topY]
  for (const ly of layers) {
    if (ly.overReinforced) {
      warnings.push(`تحذير O/S في ${ly.label}: قيمة K = ${f4(ly.K)} > 0.156 — يوصى بزيادة سماكة البلاطة.`)
    }
  }
  if (!shearPass) {
    warnings.push(`فشل فحص القص: v = ${f3(vMPa)} MPa > vc = ${f3(vcMPa)} MPa (الحد الأقصى ${f2(vMaxMPa)} MPa).`)
  }
  if (!ldPass) {
    warnings.push(`تجاوز نسبة النحافة (L/d): الفعلي ${f2(actualLd)} > المسموح ${f2(allowLd)} (BS 8110 Table 3.9/3.10).`)
  }
  if (!uzPass) {
    warnings.push(`تجاوز الترخيم طويل الأمد: ${f2(uzLongMM)} mm > L/250 = ${f2(uzAllowMM)} mm.`)
  }

  const anyFail = layers.some(l => l.overReinforced) || !shearPass || !ldPass || !uzPass
  const status: DesignStatus = anyFail ? 'FAIL' : (shearRatio > 0.85 || actualLd / allowLd > 0.9 ? 'WARN' : 'PASS')

  const layerStep = (ly: SlabLayerDesign): CalcStep => ({
    title: `تصميم الانحناء — ${ly.label}`,
    formula: `K = M/(fcu·b·d²), z = d(0.5 + √(0.25 - K/0.9)) ≤ 0.95d, As = M/(0.87·fy·z) ≥ As,min`,
    substitution: `M = ${f2(ly.momentKNm)} kN·m/m, d = ${f2(ly.dMM)} mm → K = ${f4(ly.K)} ${ly.overReinforced ? '> 0.156 (O/S!)' : '≤ 0.156'}, z = ${f2(ly.zMM)} mm, As,calc = ${f2(ly.asCalcMM2)}, As,min = ${f2(ly.asMinMM2)} mm²/m`,
    result: `As,req = ${f2(ly.asReqMM2)} mm²/m → ${ly.notation} (As,prov = ${f2(ly.asProvMM2)} mm²/m)`,
    status: ly.status,
  })

  const steps: CalcStep[] = [
    {
      title: '1. المعطيات والعمق الفعال (Effective Depth d)',
      formula: 'd1 = h − cover − φ/2 (الطبقة الخارجية)، d2 = h − cover − 1.5φ (الطبقة الداخلية)',
      substitution: `h = ${hMM} mm, cover = ${coverMM} mm, φ = ${refDia} mm, fcu = ${fcu} MPa, fy = ${fy} MPa, اتجاه البحر الحاكم = ${spanAxis}`,
      result: `dX = ${f2(dX)} mm · dY = ${f2(dY)} mm · النوع: ${supportKind} (L = ${f2(spanM)} m)`,
    },
    layerStep(botX),
    layerStep(botY),
    layerStep(topX),
    layerStep(topY),
    {
      title: '6. فحص القص في البلاطة (BS 8110 Table 3.8)',
      formula: 'v = V/(b·d) ≤ vc = (0.79/1.25)(100As/bd)^(1/3)(400/d)^(1/4)(fcu/25)^(1/3)',
      substitution: `V = ${f2(vEdKNm)} kN/m, d = ${f2(dShear)} mm, As = ${f2(asShear)} mm²/m → v = ${f3(vMPa)} MPa, vc = ${f3(vcMPa)} MPa, vmax = ${f2(vMaxMPa)} MPa`,
      result: shearPass ? `PASS (v/vc = ${f2(shearRatio)})` : `FAIL (v > vc — زد سماكة البلاطة)`,
      status: shearPass ? 'PASS' : 'FAIL',
    },
    {
      title: '7. فحص الترخيم بنسبة النحافة (BS 8110 Table 3.9 & 3.10)',
      formula: 'fs = (5/8)·fy·(As,req/As,prov), MF = 0.55 + (477 − fs)/(120(0.9 + M/bd²)) ≤ 2.0',
      substitution: `الطبقة الحاكمة: ${govLayer.label} (d = ${f2(govLayer.dMM)} mm) · Basic L/d = ${basicLd}, M/bd² = ${f3(mfRes.mBd2)}, fs = ${f2(mfRes.fsMPa)} MPa → MF = ${f3(mfRes.mf)}, Allowable L/d = ${f2(allowLd)}`,
      result: `Actual L/d = ${f2(actualLd)} ${ldPass ? '≤' : '>'} ${f2(allowLd)} → ${ldPass ? 'PASS' : 'FAIL'}`,
      status: ldPass ? 'PASS' : 'FAIL',
    },
    {
      title: '8. فحص الهبوط التشغيلي الفعلي (SLS vs L/250)',
      formula: 'Δlong = αcr · Uz(SLS) ≤ Δallow = L / 250  (Uz = هبوط البلاطة نسبةً إلى أقرب ركيزة: كمرة/عمود)',
      substitution: `Uz(SLS) = ${f2(uzShortMM)} mm, αcr = ${f2(settings.longTermFactor)} → Δlong = ${f2(uzLongMM)} mm, L/250 = ${f2(uzAllowMM)} mm`,
      result: uzPass ? `PASS (${f2(uzLongMM)} ≤ ${f2(uzAllowMM)} mm)` : `FAIL (${f2(uzLongMM)} > ${f2(uzAllowMM)} mm)`,
      status: uzPass ? 'PASS' : 'FAIL',
    },
  ]

  return {
    slabId,
    section,
    hMM,
    coverMM,
    lxM: lxM,
    lyM: lyM,
    spanM,
    supportKind,
    outerAxis,
    botX,
    botY,
    topX,
    topY,
    vEdKNm,
    vMPa,
    vcMPa,
    vMaxMPa,
    shearRatio,
    shearPass,
    basicLd,
    fsMPa: mfRes.fsMPa,
    modFactor: mfRes.mf,
    allowLd,
    actualLd,
    ldPass,
    uzShortMM,
    uzLongMM,
    uzAllowMM,
    uzPass,
    status,
    warnings,
    steps,
  }
}

/**
 * Slab deflection relative to its supports (mm, positive = sag).  The BS 8110 span/250 limit applies to the slab
 * panel itself, so the sag of the supporting beams/columns must not be charged to the slab: each slab node is
 * measured against the nearest supported (beam / column) node of the same slab.  Falls back to the absolute
 * deflection when the slab has no support nodes in the mesh.
 */
function relativeSlabDeflectionMM(
  ndSet: Set<number>,
  nodes: { x: number; y: number }[],
  supportIds: Set<number>,
  w: ArrayLike<number>,
): number {
  const sup: number[] = []
  for (const nd of ndSet) if (supportIds.has(nd)) sup.push(nd)
  let worst = 0
  for (const nd of ndSet) {
    let wRef = 0
    if (sup.length) {
      let best = Infinity
      for (const sn of sup) {
        const d2 = (nodes[sn].x - nodes[nd].x) ** 2 + (nodes[sn].y - nodes[nd].y) ** 2
        if (d2 < best) { best = d2; wRef = w[sn] }
      }
    }
    const sag = wRef - w[nd]
    if (sag > worst) worst = sag
  }
  return worst
}

/** Design all slabs in the project using ULS Wood-Armer nodal envelopes & SLS deflections */
export function designAllSlabs(
  project: Project,
  results: AnalysisResults,
  ulsCase: CaseResult,
  slsCase: CaseResult,
  settings: DesignSettings,
): SlabDesignResult[] {
  const secMap = new Map(project.sections.slabs.map(s => [s.name, s]))
  const { shells } = results.mesh

  // Group mesh shell elements by parent slab
  const slabNodeSets = new Map<string, Set<number>>()
  for (const sh of shells) {
    let set = slabNodeSets.get(sh.slabId)
    if (!set) { set = new Set<number>(); slabNodeSets.set(sh.slabId, set) }
    for (const nd of sh.nodes) set.add(nd)
  }

  const supportIds = new Set<number>()
  for (const b of results.mesh.beams) { supportIds.add(b.n1); supportIds.add(b.n2) }
  for (const c of results.mesh.columns) supportIds.add(c.node)

  return project.elements.slabs.map(slab => {
    const sec = secMap.get(slab.section) ?? project.sections.slabs[0]
    const hMM = sec?.t ?? 200
    const coverMM = sec?.cover ?? 25
    const bb = bbox(slab.pts)
    const lxM = Math.max(bb.x1 - bb.x0, 0.1)
    const lyM = Math.max(bb.y1 - bb.y0, 0.1)

    let mxBot = 0, myBot = 0, mxTop = 0, myTop = 0, vEdKNm = 0
    const ndSet = slabNodeSets.get(slab.id)
    if (ndSet) {
      for (const nd of ndSet) {
        const m11 = ulsCase.nodalM11[nd]
        const m22 = ulsCase.nodalM22[nd]
        const m12 = ulsCase.nodalM12[nd]
        const bx = woodArmerBot(m11, m12)
        const by = woodArmerBot(m22, m12)
        const tx = Math.abs(woodArmerTop(m11, m12))
        const ty = Math.abs(woodArmerTop(m22, m12))
        if (bx > mxBot) mxBot = bx
        if (by > myBot) myBot = by
        if (tx > mxTop) mxTop = tx
        if (ty > myTop) myTop = ty
        const vN = ulsCase.nodalVMax[nd]
        if (vN > vEdKNm) vEdKNm = vN
      }
    }

    const uzRelMM = ndSet ? relativeSlabDeflectionMM(ndSet, results.mesh.nodes, supportIds, slsCase.nodalW) : 0
    const { kind, spanM, spanAxis } = classifySlabSupport(slab, project, Math.max(mxTop, myTop), Math.max(mxBot, myBot))
    return designSlabFromForces({
      slabId: slab.id,
      section: slab.section,
      hMM,
      coverMM,
      lxM,
      lyM,
      spanM,
      supportKind: kind,
      spanAxis,
      fcu: project.materials.fcu,
      fy: project.materials.fy,
      mxBot,
      myBot,
      mxTop,
      myTop,
      vEdKNm,
      uzShortMM: uzRelMM,
      settings,
    })
  })
}
