/* Phase 5 acceptance tests — BS 8110-97 Concrete Design verification
 * Run with: npx tsx tests/phase5.verify.ts
 */
import { defaultProject } from '../src/types/model'
import { buildBenchmark } from '../src/engine/benchmark'
import { runAnalysis } from '../src/engine/fem'
import {
  designSlabFromForces,
  designBeamFromForces,
  checkColumnFromForce,
  runBS8110Design,
  vcBS8110,
} from '../src/engine/design'
import { defaultDesignSettings } from '../src/types/design'

let failed = 0
const check = (name: string, ok: boolean, detail: string) => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  —  ${detail}`)
}
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol

const settings = defaultDesignSettings()

/* ═════════ TEST 1: Reference slab hand-calculation exact match (BS 8110-97) ═════════
 * Slab: h = 200 mm, cover = 25 mm, phi = 10 mm -> d_outer = 170 mm, d_inner = 160 mm
 * Concrete fcu = 30 MPa, fy = 460 MPa, M_x* = 35 kN·m/m, V = 55 kN/m
 * Hand calc:
 *   K = 35e6 / (30 * 1000 * 170^2) = 0.04036908881199539
 *   z = 170 * min(0.95, 0.5 + sqrt(0.25 - K/0.9)) = 170 * 0.95 = 161.5 mm (0.5 + 0.45293 = 0.95293 -> capped at 0.95d)
 *   As_calc = 35e6 / (0.87 * 460 * 161.5) = 541.5250932 mm²/m
 *   As_min  = 0.0013 * 1000 * 200 = 260 mm²/m
 */
{
  const res = designSlabFromForces({
    slabId: 'S_REF',
    section: 'S200',
    hMM: 200,
    coverMM: 25,
    lxM: 4.0,
    lyM: 5.0,
    spanM: 4.0,
    supportKind: 'Continuous',
    fcu: 30,
    fy: 460,
    mxBot: 35,
    myBot: 20,
    mxTop: 42,
    myTop: 18,
    vEdKNm: 55,
    uzShortMM: 4.5,
    settings,
  })
  const K_hand = 35e6 / (30 * 1000 * 170 * 170)
  const z_hand = 170 * 0.95
  const As_hand = 35e6 / (0.87 * 460 * z_hand)
  const As_min_hand = 0.0013 * 1000 * 200

  check('Slab K matches hand calc (0% err)', near(res.botX.K, K_hand, 1e-9), `got=${res.botX.K.toFixed(6)} hand=${K_hand.toFixed(6)}`)
  check('Slab z matches hand calc (0.95d cap)', near(res.botX.zMM, z_hand, 1e-9), `got=${res.botX.zMM.toFixed(4)} hand=${z_hand.toFixed(4)}`)
  check('Slab As_req matches hand calc (0% err)', near(res.botX.asReqMM2, As_hand, 1e-6), `got=${res.botX.asReqMM2.toFixed(4)} hand=${As_hand.toFixed(4)}`)
  check('Slab As_min = 0.0013 b h', near(res.botX.asMinMM2, As_min_hand, 1e-9), `got=${res.botX.asMinMM2}`)
  check('Slab bar selection provides >= As_req', res.botX.asProvMM2 >= res.botX.asReqMM2, `${res.botX.notation} (${res.botX.asProvMM2.toFixed(1)} >= ${res.botX.asReqMM2.toFixed(1)})`)
  check('Slab shear vc matches Table 3.8', res.shearPass && res.vcMPa > 0.4, `v=${res.vMPa.toFixed(3)} vc=${res.vcMPa.toFixed(3)} MPa`)
  check('Reference 200mm slab passes all checks', res.status === 'PASS', `status=${res.status}`)
}

/* ═════════ TEST 2: Thin unsafe slab triggers O/S, Shear, and Deflection warnings ═════════ */
{
  const thin = designSlabFromForces({
    slabId: 'S_THIN',
    section: 'S100',
    hMM: 100,
    coverMM: 25,
    lxM: 5.5,
    lyM: 6.0,
    spanM: 5.5,
    supportKind: 'Simply Supported',
    fcu: 25,
    fy: 460,
    mxBot: 30, // d=70 -> K = 30e6/(25*1000*4900) = 0.2449 > 0.156 => O/S!
    myBot: 15,
    mxTop: 0,
    myTop: 0,
    vEdKNm: 95, // v = 95000/(1000*60) = 1.583 MPa > vc => Shear FAIL!
    uzShortMM: 18, // 18*2 = 36 mm > 5500/250 = 22 mm => Deflection FAIL!
    settings,
  })
  check('Thin slab triggers O/S flexure warning (K > 0.156)', thin.botX.overReinforced && thin.botX.status === 'FAIL', `K=${thin.botX.K.toFixed(4)}`)
  check('Thin slab triggers shear FAIL', !thin.shearPass, `v=${thin.vMPa.toFixed(3)} > vc=${thin.vcMPa.toFixed(3)}`)
  check('Thin slab triggers L/d & Uz deflection FAIL', !thin.ldPass && !thin.uzPass, `L/d=${thin.actualLd.toFixed(1)}/${thin.allowLd.toFixed(1)}, Uz=${thin.uzLongMM.toFixed(1)}/${thin.uzAllowMM.toFixed(1)}`)
  check('Thin slab overall status is FAIL with warnings', thin.status === 'FAIL' && thin.warnings.length >= 3, `warnings=${thin.warnings.length}`)
}

/* ═════════ TEST 3: Doubly reinforced beam & shear links (BS 8110) ═════════ */
{
  const bm = designBeamFromForces({
    beamId: 'B_DBL',
    section: 'B300x500',
    lengthM: 6.0,
    bMM: 300,
    hMM: 500,
    fcu: 30,
    fy: 460,
    maxM3Pos: 320, // d = 500 - 30 - 8 - 8 = 454 -> K = 320e6 / (30*300*454^2) = 0.1725 > 0.156 => doubly!
    maxM3Neg: 140,
    maxV2KN: 260,
    maxTKNm: 5,
    uzShortMM: 6,
    settings,
  })
  check('Beam detects doubly reinforced flexure when K > 0.156', bm.bottom.doubly && bm.bottom.asCompReqMM2 > 0, `K=${bm.bottom.K.toFixed(4)}, As'=${bm.bottom.asCompReqMM2.toFixed(1)} mm²`)
  check('Beam shear link design passes with v <= vmax', bm.shearPass, `${bm.linkNotation} (v=${bm.vMPa.toFixed(2)} <= vmax=${bm.vMaxMPa.toFixed(2)})`)
}

/* ═════════ TEST 4: Short braced column axial capacity check ═════════ */
{
  const col = checkColumnFromForce({
    columnId: 'C1',
    section: 'C300x600',
    bMM: 300,
    hMM: 600,
    heightMM: 3000,
    fcu: 30,
    fy: 460,
    nEdKN: 1200,
    mxKNm: 15,
    myKNm: 10,
    settings,
  })
  const expectedCap = (0.4 * 30 * (180000 - col.ascProvMM2) + 0.75 * 460 * col.ascProvMM2) / 1000
  check('Column N_cap matches 0.4 fcu Ac + 0.75 fy Asc', near(col.nCapKN, expectedCap, 1e-6), `Ncap=${col.nCapKN.toFixed(2)} kN`)
  check('Column utilization ratio = N / Ncap', near(col.utilization, 1200 / expectedCap, 1e-6) && col.status === 'PASS', `util=${(col.utilization * 100).toFixed(1)}%`)
}

/* ═════════ TEST 5: Full benchmark (16.9m x 19m) end-to-end FEM + BS 8110 design ═════════ */
{
  const p = defaultProject()
  Object.assign(p, buildBenchmark(2, 2))
  const fem = runAnalysis(p, 0.5)
  const des = runBS8110Design(p, fem, settings)
  const s15 = des.slabs.find(s => s.slabId === 'S15')!
  const s16 = des.slabs.find(s => s.slabId === 'S16')!
  check('Benchmark designs all 16 slabs, all beams, all columns', des.slabs.length === 16 && des.beams.length > 0 && des.columns.length > 0, `S=${des.slabs.length} B=${des.beams.length} C=${des.columns.length}`)
  check('Cantilevers S15 & S16 auto-classified as Cantilever (L=1.5m)', s15.supportKind === 'Cantilever' && near(s15.spanM, 1.5, 1e-3) && s16.supportKind === 'Cantilever', `S15=${s15.supportKind} L=${s15.spanM}m`)
  // Cantilever deflection: L/d must use the MAIN hogging layer along the cantilever span (Y), with its own d
  check('Benchmark cantilevers: governing L/d uses span-direction layer (d_outer = 170 mm)', Math.abs(s15.actualLd - 1500 / 170) < 1e-6 && Math.abs(s16.actualLd - 1500 / 170) < 1e-6, `S15 L/d=${s15.actualLd.toFixed(3)} S16 L/d=${s16.actualLd.toFixed(3)} (hand 1500/170 = ${(1500 / 170).toFixed(3)})`)
  check('Benchmark S15/S16 pass L/d and span/250 (200 mm cantilever, 1.5 m)', s15.ldPass && s16.ldPass && s15.uzPass && s16.uzPass, `S15 ${s15.actualLd.toFixed(2)}/${s15.allowLd.toFixed(2)} S16 ${s16.actualLd.toFixed(2)}/${s16.allowLd.toFixed(2)}`)
  // Slab deflection is measured relative to the supporting beams (root beam sags ~6 mm at S16, tip adds < 2.5 mm)
  check('Slab Uz is relative to supports (S16 tip - root beam sag < 3 mm)', s16.uzShortMM > 0 && s16.uzShortMM < 3, `S16 Uz,rel=${s16.uzShortMM.toFixed(2)} mm`)
  check('Benchmark: all 16 slabs, beams and columns pass BS 8110 checks', des.summary.allPass, JSON.stringify(des.summary))
  check('Table 3.8 vc helper sanity', vcBS8110(523.6, 1000, 170, 30) > 0.45 && vcBS8110(523.6, 1000, 170, 30) < 0.75, `vc=${vcBS8110(523.6, 1000, 170, 30).toFixed(4)} MPa`)
}

/* ═════════ TEST 6: Cantilever hand calc — L/d governed by span-direction layer ═════════
 * h = 200, cover 25, phi 10 -> d_outer = 170 (main top bars along span), d_inner = 160; L = 1.5 m, fcu = 30
 * Main layer T2 (Y): M = 25.8 -> K = 25.8e6/(30*1000*170^2) = 0.029757, z = 0.95d = 161.5, As = 25.8e6/(0.87*460*161.5) = 399.17
 * Cross layer T1 (X) carries a larger M = 36.8 on d = 160, but it must NOT govern the cantilever L/d.
 */
{
  const c = designSlabFromForces({
    slabId: 'S_CANT', section: 'S200', hMM: 200, coverMM: 25, lxM: 7.2, lyM: 1.5, spanM: 1.5,
    supportKind: 'Cantilever', spanAxis: 'Y', fcu: 30, fy: 460,
    mxBot: 5, myBot: 5, mxTop: 36.8, myTop: 25.8, vEdKNm: 30, uzShortMM: 1, settings,
  })
  const asHand = 25.8e6 / (0.87 * 460 * 0.95 * 170)
  const mfHand = (() => {
    const prov = c.topY.asProvMM2
    const fs = 0.625 * 460 * Math.min(1, asHand / prov)
    return Math.min(2, 0.55 + (477 - fs) / (120 * (0.9 + 25.8e6 / (1000 * 170 * 170))))
  })()
  check('Cantilever T2 (span-direction) uses d = 170 mm', near(c.topY.dMM, 170, 1e-9) && near(c.topX.dMM, 160, 1e-9), `dY=${c.topY.dMM} dX=${c.topX.dMM}`)
  check('Cantilever T2 As_req matches hand calc', near(c.topY.asCalcMM2, asHand, 1e-6), `got=${c.topY.asCalcMM2.toFixed(3)} hand=${asHand.toFixed(3)}`)
  check('Cantilever allowable L/d = 7 x MF from span-direction layer', near(c.allowLd, 7 * mfHand, 1e-9) && near(c.actualLd, 1500 / 170, 1e-9), `allow=${c.allowLd.toFixed(3)} hand=${(7 * mfHand).toFixed(3)} actual=${c.actualLd.toFixed(3)}`)
}

console.log(failed ? `\n${failed} CHECK(S) FAILED` : '\nALL PHASE 5 CHECKS PASSED')
process.exit(failed ? 1 : 0)
