import type { Project } from '../../types/model'
import type { CaseResult } from '../fem/types'
import type { CalcStep, ColumnDesignResult, DesignSettings, DesignStatus } from '../../types/design'
import { barAreaMM2, f2, f3 } from './bs8110Common'

/** Choose symmetric column longitudinal bar arrangement (4, 6, 8, 10, 12 bars) */
function selectColumnBars(ascTargetMM2: number): { barCount: number; barDia: number; ascProvMM2: number; notation: string } {
  const dias = [12, 16, 20, 25, 32]
  const counts = [4, 6, 8, 10, 12, 16]
  let best: { barCount: number; barDia: number; ascProvMM2: number } | null = null
  for (const dia of dias) {
    const a1 = barAreaMM2(dia)
    for (const n of counts) {
      const prov = n * a1
      if (prov + 1e-6 >= ascTargetMM2) {
        if (!best || prov < best.ascProvMM2) {
          best = { barCount: n, barDia: dia, ascProvMM2: prov }
        }
        break
      }
    }
  }
  if (!best) best = { barCount: 16, barDia: 32, ascProvMM2: 16 * barAreaMM2(32) }
  return { ...best, notation: `${best.barCount}T${best.barDia}` }
}

/**
 * Preliminary BS 8110-97 short braced column axial capacity check:
 * N_cap = (0.4 * fcu * Ac + 0.75 * fy * Asc) / 1000  (kN)
 */
export function checkColumnFromForce(params: {
  columnId: string
  section: string
  bMM: number
  hMM: number
  heightMM: number
  fcu: number
  fy: number
  nEdKN: number
  mxKNm: number
  myKNm: number
  settings: DesignSettings
}): ColumnDesignResult {
  const { columnId, section, bMM, hMM, heightMM, fcu, fy, nEdKN, mxKNm, myKNm, settings } = params
  const agMM2 = bMM * hMM
  const ascMinMM2 = 0.004 * agMM2
  const ascMaxMM2 = 0.06 * agMM2
  const rhoPct = Math.max(0.4, Math.min(6.0, settings.colRhoPct))
  const ascTarget = Math.max(ascMinMM2, (rhoPct / 100) * agMM2)
  const bars = selectColumnBars(ascTarget)
  const acMM2 = Math.max(0, agMM2 - bars.ascProvMM2)

  // BS 8110 Cl. 3.8.4.3 short braced column carrying predominantly axial load
  const nCapKN = (0.4 * fcu * acMM2 + 0.75 * fy * bars.ascProvMM2) / 1000
  const nAbs = Math.max(0, nEdKN)
  const utilization = nCapKN > 1e-6 ? nAbs / nCapKN : 99

  // Required Asc from N = 0.4 fcu (Ag - Asc) + 0.75 fy Asc
  const denom = Math.max(0.75 * fy - 0.4 * fcu, 1)
  const ascReqRaw = (nAbs * 1000 - 0.4 * fcu * agMM2) / denom
  const ascReqMM2 = Math.max(ascMinMM2, ascReqRaw)

  const warnings: string[] = []
  if (utilization > 1.0) {
    if (ascReqMM2 <= 0.04 * agMM2) {
      warnings.push(`تجاوز المقاومة بنسبة التسليح الحالية (${f2(rhoPct)}%) — يمكن زيادتها إلى ${f2((ascReqMM2 / agMM2) * 100)}% أو تكبير القطاع.`)
    } else {
      warnings.push(`قطاع العمود غير كافٍ (الاستغلال ${f2(utilization * 100)}%) — يجب زيادة أبعاد الخرسانة.`)
    }
  } else if (utilization > 0.85) {
    warnings.push(`نسبة الاستغلال مرتفعة (${f2(utilization * 100)}%) — يُنصح بفحص العزم ثنائي المحور (Mx, My).`)
  }
  if (nEdKN < -1e-3) {
    warnings.push(`العمود يتعرض لشد صافي (${f2(nEdKN)} kN) — راجع توازن الأحمال والبروزات.`)
  }

  const status: DesignStatus = utilization > 1.0 || ascReqMM2 > ascMaxMM2 ? 'FAIL' : utilization > 0.85 ? 'WARN' : 'PASS'

  const steps: CalcStep[] = [
    {
      title: '1. أبعاد العمود والحمل المحوري المصعّد (ULS)',
      formula: 'Ag = b × h, N = Fz (ULS)',
      substitution: `b = ${bMM} mm, h = ${hMM} mm, H = ${heightMM} mm, fcu = ${fcu} MPa, fy = ${fy} MPa`,
      result: `Ag = ${agMM2.toFixed(0)} mm² · N = ${f2(nEdKN)} kN (Mx = ${f2(mxKNm)}, My = ${f2(myKNm)} kN·m)`,
    },
    {
      title: '2. تسليح العمود المبدئي',
      formula: 'Asc,min = 0.4% Ag ≤ Asc ≤ 6% Ag',
      substitution: `النسبة المبدئية ${f2(rhoPct)}% → المستهدف ${f2(ascTarget)} mm² → المقترح ${bars.notation}`,
      result: `Asc,prov = ${f2(bars.ascProvMM2)} mm² (${f2((bars.ascProvMM2 / agMM2) * 100)}%) · Ac = ${acMM2.toFixed(0)} mm²`,
    },
    {
      title: '3. مقاومة القطاع ونسبة الاستغلال (BS 8110 Cl. 3.8.4.3)',
      formula: 'Ncap = (0.4·fcu·Ac + 0.75·fy·Asc) / 1000',
      substitution: `Ncap = (0.4×${fcu}×${acMM2.toFixed(0)} + 0.75×${fy}×${f2(bars.ascProvMM2)}) / 1000 = ${f2(nCapKN)} kN`,
      result: `Utilization = ${f2(nAbs)} / ${f2(nCapKN)} = ${f3(utilization)} (${f2(utilization * 100)}%) → ${status}`,
      status,
    },
  ]

  return {
    columnId,
    section,
    bMM,
    hMM,
    heightMM,
    agMM2,
    nEdKN,
    mxKNm,
    myKNm,
    rhoAssumedPct: rhoPct,
    barCount: bars.barCount,
    barDia: bars.barDia,
    ascProvMM2: bars.ascProvMM2,
    ascMinMM2,
    ascReqMM2,
    ascMaxMM2,
    notation: bars.notation,
    nCapKN,
    utilization,
    status,
    warnings,
    steps,
  }
}

/** Run preliminary axial check for all columns */
export function designAllColumns(
  project: Project,
  ulsCase: CaseResult,
  settings: DesignSettings,
): ColumnDesignResult[] {
  const secMap = new Map(project.sections.columns.map(c => [c.name, c]))
  return ulsCase.columns.map(cr => {
    const sec = secMap.get(cr.section) ?? project.sections.columns[0]
    return checkColumnFromForce({
      columnId: cr.columnId,
      section: cr.section,
      bMM: sec?.b ?? 300,
      hMM: sec?.h ?? 600,
      heightMM: sec?.height ?? 3000,
      fcu: project.materials.fcu,
      fy: project.materials.fy,
      nEdKN: cr.Fz,
      mxKNm: cr.Mx,
      myKNm: cr.My,
      settings,
    })
  })
}
