/** Shared BS 8110-97 structural concrete design constants and helper formulas */

export const K_PRIME = 0.156
export const GAMMA_MC_SHEAR = 1.25

/** Single bar cross-sectional area (mm²) */
export const barAreaMM2 = (diaMM: number): number => (Math.PI * diaMM * diaMM) / 4

/** Area per meter width (mm²/m) for bar diameter at spacing s (mm) */
export const meshAreaPerM = (diaMM: number, spacingMM: number): number =>
  (barAreaMM2(diaMM) * 1000) / spacingMM

/** BS 8110 Table 3.25 minimum tension reinforcement ratio relative to gross b*h */
export const minSteelRatio = (fy: number): number => (fy >= 400 ? 0.0013 : 0.0024)

/** BS 8110 Cl. 3.4.5.2 maximum allowable design shear stress (MPa) */
export const vMaxBS8110 = (fcu: number): number => Math.min(0.8 * Math.sqrt(Math.max(fcu, 0)), 5.0)

/**
 * BS 8110-97 Table 3.8 design concrete shear stress vc (MPa):
 * vc = (0.79 / gamma_m) * (100 As / (bv d))^(1/3) * (400 / d)^(1/4) * (fcu / 25)^(1/3)
 * Limits: 0.15 <= 100As/(bv*d) <= 3.0, 400/d >= 1.0, fcu <= 40 MPa.
 */
export function vcBS8110(asMM2: number, bvMM: number, dMM: number, fcu: number): number {
  const rawRho = (100 * asMM2) / Math.max(bvMM * dMM, 1)
  const rho = Math.min(3.0, Math.max(0.15, rawRho))
  const depthFactor = Math.max(1.0, 400 / Math.max(dMM, 1))
  const fcuEff = Math.min(40.0, Math.max(10.0, fcu))
  return (
    (0.79 / GAMMA_MC_SHEAR) *
    Math.cbrt(rho) *
    Math.pow(depthFactor, 0.25) *
    Math.cbrt(fcuEff / 25)
  )
}

/**
 * BS 8110 Cl. 3.4.4.4 singly reinforced bending design.
 * Returns K, lever arm z (capped at 0.95d), and calculated As (mm²).
 */
export function solveSinglyReinforced(
  mKNm: number,
  bMM: number,
  dMM: number,
  fcu: number,
  fy: number,
): { K: number; overReinforced: boolean; zMM: number; asCalcMM2: number } {
  const mAbs = Math.max(0, Math.abs(mKNm))
  const mNmm = mAbs * 1e6
  const denom = Math.max(fcu * bMM * dMM * dMM, 1e-6)
  const K = mNmm / denom
  if (K <= 1e-9) {
    return { K: 0, overReinforced: false, zMM: 0.95 * dMM, asCalcMM2: 0 }
  }
  const overReinforced = K > K_PRIME
  const kUse = Math.min(K, K_PRIME)
  const zFactor = Math.min(0.95, 0.5 + Math.sqrt(Math.max(0, 0.25 - kUse / 0.9)))
  const zMM = zFactor * dMM
  const asCalcMM2 = mNmm / (0.87 * fy * zMM)
  return { K, overReinforced, zMM, asCalcMM2 }
}

/**
 * BS 8110 Table 3.10 tension reinforcement modification factor for deflection.
 */
export function deflectionModFactor(
  mKNmPerM: number,
  bMM: number,
  dMM: number,
  fy: number,
  asReqMM2: number,
  asProvMM2: number,
): { fsMPa: number; mBd2: number; mf: number } {
  const ratio = asProvMM2 > 1e-6 ? Math.min(1.0, asReqMM2 / asProvMM2) : 1.0
  // Consistent with 0.87 fy design strength in BS 8110-97
  const fsMPa = (5 / 8) * fy * ratio
  const mBd2 = (Math.abs(mKNmPerM) * 1e6) / Math.max(bMM * dMM * dMM, 1)
  const rawMf = 0.55 + (477 - fsMPa) / (120 * (0.9 + mBd2))
  const mf = Math.min(2.0, Math.max(0.55, rawMf))
  return { fsMPa, mBd2, mf }
}

export const f2 = (n: number): string => n.toFixed(2)
export const f3 = (n: number): string => n.toFixed(3)
export const f4 = (n: number): string => n.toFixed(4)
