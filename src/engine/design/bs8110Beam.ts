import type { Project } from '../../types/model'
import type { AnalysisResults, CaseResult } from '../fem/types'
import type { BeamDesignResult, BeamFlexureZone, CalcStep, DesignSettings, DesignStatus } from '../../types/design'
import {
  K_PRIME,
  barAreaMM2,
  f2,
  f3,
  f4,
  minSteelRatio,
  vMaxBS8110,
  vcBS8110,
} from './bs8110Common'

/** Select practical beam longitudinal bar count & diameter (e.g. 3T16, 4T20) fitting beam width b */
export function selectBeamBars(
  asReqMM2: number,
  bMM: number,
  coverMM: number,
  linkDia: number,
  preferredDias: number[],
): { barCount: number; barDia: number; asProvMM2: number; notation: string } {
  const dias = [...new Set(preferredDias.length ? preferredDias : [12, 16, 20, 25])].sort((a, b) => a - b)
  const availW = Math.max(60, bMM - 2 * (coverMM + linkDia))

  let best: { barCount: number; barDia: number; asProvMM2: number; score: number } | null = null
  for (const dia of dias) {
    const a1 = barAreaMM2(dia)
    const minN = Math.max(2, Math.ceil(asReqMM2 / a1))
    const maxSingleLayer = Math.max(2, Math.floor((availW + Math.max(25, dia)) / (dia + Math.max(25, dia))))
    if (minN <= maxSingleLayer * 2 && minN <= 10) {
      const prov = minN * a1
      const layerPenalty = minN > maxSingleLayer ? 250 : 0
      const score = prov + layerPenalty
      if (!best || score < best.score) {
        best = { barCount: minN, barDia: dia, asProvMM2: prov, score }
      }
    }
  }
  if (!best) {
    const dia = Math.max(...dias, 25)
    const n = Math.max(2, Math.ceil(asReqMM2 / barAreaMM2(dia)))
    best = { barCount: n, barDia: dia, asProvMM2: n * barAreaMM2(dia), score: 0 }
  }
  return {
    barCount: best.barCount,
    barDia: best.barDia,
    asProvMM2: best.asProvMM2,
    notation: `${best.barCount}T${best.barDia}`,
  }
}

/**
 * BS 8110-97 rectangular beam bending design supporting singly (K <= 0.156) and doubly reinforced (K > 0.156) sections.
 */
export function designBeamFlexureZone(
  label: string,
  momentKNm: number,
  bMM: number,
  hMM: number,
  dMM: number,
  dPrimeMM: number,
  fcu: number,
  fy: number,
): {
  label: string
  momentKNm: number
  K: number
  KPrime: number
  doubly: boolean
  zMM: number
  xMM: number
  asTensionReqMM2: number
  asCompReqMM2: number
  asMinMM2: number
  asMaxMM2: number
} {
  const mAbs = Math.max(0, Math.abs(momentKNm))
  const mNmm = mAbs * 1e6
  const K = mNmm / Math.max(fcu * bMM * dMM * dMM, 1e-6)
  const asMinMM2 = minSteelRatio(fy) * bMM * hMM
  const asMaxMM2 = 0.04 * bMM * hMM

  if (K <= 1e-9) {
    return {
      label, momentKNm: 0, K: 0, KPrime: K_PRIME, doubly: false,
      zMM: 0.95 * dMM, xMM: 0, asTensionReqMM2: 0, asCompReqMM2: 0, asMinMM2, asMaxMM2,
    }
  }

  if (K <= K_PRIME) {
    const zFactor = Math.min(0.95, 0.5 + Math.sqrt(Math.max(0, 0.25 - K / 0.9)))
    const zMM = zFactor * dMM
    const xMM = (dMM - zMM) / 0.45
    const asTensionReqMM2 = mNmm / (0.87 * fy * zMM)
    return {
      label, momentKNm: mAbs, K, KPrime: K_PRIME, doubly: false,
      zMM, xMM, asTensionReqMM2, asCompReqMM2: 0, asMinMM2, asMaxMM2,
    }
  }

  // Doubly reinforced section (K > K' = 0.156) per BS 8110 Cl. 3.4.4.4
  const zMM = dMM * (0.5 + Math.sqrt(0.25 - K_PRIME / 0.9)) // ≈ 0.777 d
  const xMM = (dMM - zMM) / 0.45                             // ≈ 0.496 d
  const leverComp = Math.max(20, dMM - dPrimeMM)
  // Compression steel stress: yields at 0.87 fy if d'/x <= 0.37, otherwise elastic strain compatibility
  const epsSc = 0.0035 * Math.max(0, 1 - dPrimeMM / Math.max(xMM, 1))
  const fsc = dPrimeMM / Math.max(xMM, 1) <= 0.37 ? 0.87 * fy : Math.min(0.87 * fy, 200000 * epsSc)
  const asCompReqMM2 = ((K - K_PRIME) * fcu * bMM * dMM * dMM) / (Math.max(fsc, 50) * leverComp)
  const asTensionReqMM2 = (K_PRIME * fcu * bMM * dMM * dMM) / (0.87 * fy * zMM) + asCompReqMM2 * (fsc / (0.87 * fy))

  return {
    label, momentKNm: mAbs, K, KPrime: K_PRIME, doubly: true,
    zMM, xMM, asTensionReqMM2, asCompReqMM2, asMinMM2, asMaxMM2,
  }
}

/** Design a single beam from factored forces & SLS deflection */
export function designBeamFromForces(params: {
  beamId: string
  section: string
  lengthM: number
  bMM: number
  hMM: number
  fcu: number
  fy: number
  maxM3Pos: number
  maxM3Neg: number
  maxV2KN: number
  maxTKNm: number
  uzShortMM: number
  settings: DesignSettings
}): BeamDesignResult {
  const {
    beamId, section, lengthM, bMM, hMM, fcu, fy,
    maxM3Pos, maxM3Neg, maxV2KN, maxTKNm, uzShortMM, settings,
  } = params

  const coverMM = settings.beamCover
  const linkDia = settings.linkDia
  const estDia = 16
  const dMM = Math.max(80, hMM - coverMM - linkDia - estDia / 2)
  const dPrimeMM = coverMM + linkDia + estDia / 2

  const botCalc = designBeamFlexureZone('سفلي (Bottom — M3+)', maxM3Pos, bMM, hMM, dMM, dPrimeMM, fcu, fy)
  const topCalc = designBeamFlexureZone('علوي (Top — M3−)', maxM3Neg, bMM, hMM, dMM, dPrimeMM, fcu, fy)

  // Combine tension & compression requirements on each face
  const botGov = Math.max(botCalc.asTensionReqMM2, topCalc.asCompReqMM2, botCalc.asMinMM2)
  const topGov = Math.max(topCalc.asTensionReqMM2, botCalc.asCompReqMM2, topCalc.asMinMM2)

  const botBars = selectBeamBars(botGov, bMM, coverMM, linkDia, settings.beamDias)
  const topBars = selectBeamBars(topGov, bMM, coverMM, linkDia, settings.beamDias)

  const botOver = botGov > botCalc.asMaxMM2 || botCalc.K > 0.35
  const topOver = topGov > topCalc.asMaxMM2 || topCalc.K > 0.35

  const bottom: BeamFlexureZone = {
    ...botCalc,
    asGovMM2: botGov,
    ...botBars,
    overCapacity: botOver,
    status: botOver ? 'FAIL' : botCalc.doubly ? 'WARN' : 'PASS',
  }
  const top: BeamFlexureZone = {
    ...topCalc,
    asGovMM2: topGov,
    ...topBars,
    overCapacity: topOver,
    status: topOver ? 'FAIL' : topCalc.doubly ? 'WARN' : 'PASS',
  }

  // Shear link design (BS 8110 Cl. 3.4.5)
  const vEdKN = Math.abs(maxV2KN)
  const vMPa = (vEdKN * 1000) / (bMM * dMM)
  const vMaxMPa = vMaxBS8110(fcu)
  // Tension steel at support governs shear capacity
  const asShear = Math.max(top.asProvMM2, bottom.asProvMM2)
  const vcMPa = vcBS8110(asShear, bMM, dMM, fcu)
  const fyv = Math.min(settings.linkFy, 460)
  const minAsvSv = (0.4 * bMM) / (0.87 * fyv)
  const designAsvSv = vMPa > vcMPa + 0.4 ? (bMM * (vMPa - vcMPa)) / (0.87 * fyv) : minAsvSv
  const asvSvReq = Math.max(minAsvSv, designAsvSv)

  const svMax = Math.min(0.75 * dMM, 300)
  const linkLegs = bMM >= 450 ? 4 : 2
  const candidateDias = linkDia === 10 ? [10, 12] : [8, 10, 12]
  const candidateSpacings = [300, 250, 200, 175, 150, 125, 100, 75].filter(s => s <= svMax + 1e-6)
  if (!candidateSpacings.length) candidateSpacings.push(Math.max(75, Math.floor(svMax / 25) * 25))

  let chosenDia = candidateDias[0]
  let chosenSv = candidateSpacings[candidateSpacings.length - 1]
  let foundLink = false
  for (const ld of candidateDias) {
    const asv = linkLegs * barAreaMM2(ld)
    for (const sv of candidateSpacings) {
      if (asv / sv + 1e-6 >= asvSvReq) {
        chosenDia = ld
        chosenSv = sv
        foundLink = true
        break
      }
    }
    if (foundLink) break
  }
  const shearPass = vMPa <= vMaxMPa && foundLink
  const linkNotation = `${linkLegs > 2 ? `${linkLegs}L-` : ''}T${chosenDia}@${chosenSv}`

  // Deflection check
  const uzLongMM = uzShortMM * settings.longTermFactor
  const uzAllowMM = (Math.max(lengthM, 0.5) * 1000) / 250
  const deflectionPass = uzLongMM <= uzAllowMM

  const warnings: string[] = []
  if (bottom.doubly) warnings.push(`تسليح مزدوج مطلوب للعزم الموجب (K = ${f4(bottom.K)} > 0.156).`)
  if (top.doubly) warnings.push(`تسليح مزدوج مطلوب للعزم السالب (K = ${f4(top.K)} > 0.156).`)
  if (botOver || topOver) warnings.push('تجاوز الحد الأقصى للتسليح (4% bh) — يجب تكبير قطاع الكمرة.')
  if (vMPa > vMaxMPa) warnings.push(`فشل القص الأقصى: v = ${f2(vMPa)} > vmax = ${f2(vMaxMPa)} MPa — كبّر القطاع الخرساني.`)
  if (!deflectionPass) warnings.push(`تجاوز الترخيم: ${f2(uzLongMM)} mm > L/250 = ${f2(uzAllowMM)} mm.`)

  const anyFail = botOver || topOver || !shearPass || !deflectionPass
  const anyWarn = bottom.doubly || top.doubly || vMPa > 0.8 * vMaxMPa
  const status: DesignStatus = anyFail ? 'FAIL' : anyWarn ? 'WARN' : 'PASS'

  const zoneStep = (z: BeamFlexureZone): CalcStep => ({
    title: `تصميم الانحناء — ${z.label}`,
    formula: z.doubly
      ? `K > 0.156 (مزدوج): As' = (K−K')fcu·b·d² / (fsc(d−d')), As = K'fcu·b·d² / (0.87fy·z) + As'`
      : `K = M/(fcu·b·d²) ≤ 0.156, z = d(0.5 + √(0.25 − K/0.9)) ≤ 0.95d, As = M/(0.87·fy·z)`,
    substitution: `M = ${f2(z.momentKNm)} kN·m → K = ${f4(z.K)}, z = ${f2(z.zMM)} mm, As,calc = ${f2(z.asTensionReqMM2)} mm², As' = ${f2(z.asCompReqMM2)} mm², As,min = ${f2(z.asMinMM2)} mm²`,
    result: `As,gov = ${f2(z.asGovMM2)} mm² → ${z.notation} (As,prov = ${f2(z.asProvMM2)} mm²)`,
    status: z.status,
  })

  const steps: CalcStep[] = [
    {
      title: '1. أبعاد الكمرة والعمق الفعال',
      formula: 'd = h − cover − φlink − φbar/2',
      substitution: `b = ${bMM} mm, h = ${hMM} mm, L = ${f2(lengthM)} m, cover = ${coverMM} mm, fcu = ${fcu} MPa, fy = ${fy} MPa`,
      result: `d = ${f2(dMM)} mm · d' = ${f2(dPrimeMM)} mm`,
    },
    zoneStep(bottom),
    zoneStep(top),
    {
      title: '4. تصميم كانات القص (BS 8110 Cl. 3.4.5 & Table 3.8)',
      formula: 'v = V/(b·d) ≤ min(0.8√fcu, 5), Asv/sv ≥ max(0.4b, b(v−vc)) / (0.87·fyv)',
      substitution: `V = ${f2(vEdKN)} kN → v = ${f3(vMPa)} MPa, vc = ${f3(vcMPa)} MPa, vmax = ${f2(vMaxMPa)} MPa, Asv/sv = ${f3(asvSvReq)} mm²/mm, sv,max = ${f2(svMax)} mm`,
      result: shearPass ? `PASS → ${linkNotation}` : `FAIL (v > vmax — كبّر القطاع)`,
      status: shearPass ? 'PASS' : 'FAIL',
    },
    {
      title: '5. فحص الترخيم التشغيلي (SLS vs L/250)',
      formula: 'Δlong = αcr · Uz(SLS) ≤ L / 250',
      substitution: `Uz(SLS) = ${f2(uzShortMM)} mm, αcr = ${f2(settings.longTermFactor)} → Δlong = ${f2(uzLongMM)} mm, L/250 = ${f2(uzAllowMM)} mm`,
      result: deflectionPass ? 'PASS' : 'FAIL',
      status: deflectionPass ? 'PASS' : 'FAIL',
    },
  ]

  return {
    beamId,
    section,
    lengthM,
    bMM,
    hMM,
    coverMM,
    dMM,
    dPrimeMM,
    bottom,
    top,
    vEdKN,
    tEdKNm: Math.abs(maxTKNm),
    vMPa,
    vcMPa,
    vMaxMPa,
    asvSvReq,
    linkLegs,
    linkDia: chosenDia,
    linkSpacing: chosenSv,
    linkNotation,
    shearPass,
    uzShortMM,
    uzLongMM,
    uzAllowMM,
    deflectionPass,
    status,
    warnings,
    steps,
  }
}

/** Design all beams in the project */
export function designAllBeams(
  project: Project,
  _results: AnalysisResults,
  ulsCase: CaseResult,
  slsCase: CaseResult,
  settings: DesignSettings,
): BeamDesignResult[] {
  const secMap = new Map(project.sections.beams.map(b => [b.name, b]))
  const slsBeamMap = new Map(slsCase.beams.map(b => [b.beamId, b]))

  return ulsCase.beams.map(br => {
    const sec = secMap.get(br.section) ?? project.sections.beams[0]
    const slsBm = slsBeamMap.get(br.beamId)
    let minUzSls = 0
    if (slsBm) {
      for (const st of slsBm.stations) if (st.Uz < minUzSls) minUzSls = st.Uz
    }
    return designBeamFromForces({
      beamId: br.beamId,
      section: br.section,
      lengthM: br.length,
      bMM: sec?.b ?? 300,
      hMM: sec?.h ?? 600,
      fcu: project.materials.fcu,
      fy: project.materials.fy,
      maxM3Pos: Math.max(0, br.maxM3),
      maxM3Neg: Math.max(0, -br.minM3),
      maxV2KN: br.maxV2,
      maxTKNm: br.maxT,
      uzShortMM: Math.max(0, -minUzSls),
      settings,
    })
  })
}
