import type { Pt } from '../../types/model'

const INV_SQRT3 = 1 / Math.sqrt(3)
const GP2 = [-INV_SQRT3, INV_SQRT3]

/** St. Venant torsional constant J (m^4) for a rectangular beam section */
export function rectTorsionJ(b: number, h: number): number {
  const a = Math.min(b, h)
  const c = Math.max(b, h)
  const r = a / c
  const beta = 1 / 3 - 0.21 * r * (1 - (r * r * r * r) / 12)
  return beta * a * a * a * c
}

/** 1-story ETABS column rotational stiffness springs at slab level (kN·m/rad) */
export function columnRotationalK(
  E: number,
  b: number,
  h: number,
  height: number,
  support: 'Fixed' | 'Pinned',
): { kx: number; ky: number } {
  const factor = support === 'Fixed' ? 4 : 3
  // b along X, h along Y -> Ix resists rotation about X (bending in Y-Z), Iy resists rotation about Y (bending in X-Z)
  const Ix = (b * h * h * h) / 12
  const Iy = (h * b * b * b) / 12
  return { kx: (factor * E * Ix) / height, ky: (factor * E * Iy) / height }
}

/* ═══════════════════════════════════════════════════════════════
 * 1. MITC4 Q4 Plate Bending Element (Bathe & Dvorkin, 1985)
 *    DOFs per node: [w (+Z up), tx (= +dw/dy), ty (= -dw/dx)]
 *    ETABS sign convention: M11/M22 > 0 for sagging (bottom tension)
 * ═══════════════════════════════════════════════════════════════ */

function q4Shape(xi: number, eta: number) {
  const N = [
    0.25 * (1 - xi) * (1 - eta),
    0.25 * (1 + xi) * (1 - eta),
    0.25 * (1 + xi) * (1 + eta),
    0.25 * (1 - xi) * (1 + eta),
  ]
  const dxi = [-0.25 * (1 - eta), 0.25 * (1 - eta), 0.25 * (1 + eta), -0.25 * (1 + eta)]
  const deta = [-0.25 * (1 - xi), -0.25 * (1 + xi), 0.25 * (1 + xi), 0.25 * (1 - xi)]
  return { N, dxi, deta }
}

function q4Jac(coords: Pt[], dxi: number[], deta: number[]) {
  let j00 = 0, j01 = 0, j10 = 0, j11 = 0
  for (let i = 0; i < 4; i++) {
    j00 += dxi[i] * coords[i][0]
    j01 += dxi[i] * coords[i][1]
    j10 += deta[i] * coords[i][0]
    j11 += deta[i] * coords[i][1]
  }
  const det = j00 * j11 - j01 * j10
  if (det <= 1e-12) throw new Error('عنصر بلاطة رباعي مشوّه أو مساحته صفرية')
  const inv00 = j11 / det, inv01 = -j01 / det, inv10 = -j10 / det, inv11 = j00 / det
  return { j00, j01, j10, j11, det, inv00, inv01, inv10, inv11 }
}

function mitc4CovShearRow(coords: Pt[], xi: number, eta: number, comp: 0 | 1): Float64Array {
  const { N, dxi, deta } = q4Shape(xi, eta)
  const J = q4Jac(coords, dxi, deta)
  const row = new Float64Array(12)
  if (comp === 0) {
    for (let i = 0; i < 4; i++) {
      row[3 * i] = dxi[i]
      row[3 * i + 1] = -J.j01 * N[i]
      row[3 * i + 2] = J.j00 * N[i]
    }
  } else {
    for (let i = 0; i < 4; i++) {
      row[3 * i] = deta[i]
      row[3 * i + 1] = -J.j11 * N[i]
      row[3 * i + 2] = J.j10 * N[i]
    }
  }
  return row
}

export function mitc4StiffnessAndLoad(
  coords: Pt[],
  E: number,
  nu: number,
  t: number,
  qUnit = 1,
): { Ke: Float64Array; FeUnit: Float64Array } {
  const D0 = (E * t * t * t) / (12 * (1 - nu * nu))
  const d11 = D0, d12 = D0 * nu, d33 = D0 * 0.5 * (1 - nu)
  const G = E / (2 * (1 + nu))
  const Ds = (5 / 6) * G * t

  const gxiA = mitc4CovShearRow(coords, 0, -1, 0)
  const gxiC = mitc4CovShearRow(coords, 0, 1, 0)
  const getaD = mitc4CovShearRow(coords, -1, 0, 1)
  const getaB = mitc4CovShearRow(coords, 1, 0, 1)

  const Ke = new Float64Array(144)
  const FeUnit = new Float64Array(12)
  const Bb0 = new Float64Array(12)
  const Bb1 = new Float64Array(12)
  const Bb2 = new Float64Array(12)
  const Bs0 = new Float64Array(12)
  const Bs1 = new Float64Array(12)

  for (const xi of GP2) {
    for (const eta of GP2) {
      const { N, dxi, deta } = q4Shape(xi, eta)
      const J = q4Jac(coords, dxi, deta)
      Bb0.fill(0); Bb1.fill(0); Bb2.fill(0)
      for (let i = 0; i < 4; i++) {
        const dNdx = J.inv00 * dxi[i] + J.inv01 * deta[i]
        const dNdy = J.inv10 * dxi[i] + J.inv11 * deta[i]
        Bb0[3 * i + 2] = dNdx
        Bb1[3 * i + 1] = -dNdy
        Bb2[3 * i + 1] = -dNdx
        Bb2[3 * i + 2] = dNdy
        FeUnit[3 * i] += qUnit * N[i] * J.det
      }
      const wA = 0.5 * (1 - eta), wC = 0.5 * (1 + eta)
      const wD = 0.5 * (1 - xi), wB = 0.5 * (1 + xi)
      for (let k = 0; k < 12; k++) {
        const bxi = wA * gxiA[k] + wC * gxiC[k]
        const beta = wD * getaD[k] + wB * getaB[k]
        Bs0[k] = J.inv00 * bxi + J.inv01 * beta
        Bs1[k] = J.inv10 * bxi + J.inv11 * beta
      }
      const wDet = J.det
      for (let a = 0; a < 12; a++) {
        const ba0 = Bb0[a], ba1 = Bb1[a], ba2 = Bb2[a]
        const db0 = d11 * ba0 + d12 * ba1
        const db1 = d12 * ba0 + d11 * ba1
        const db2 = d33 * ba2
        const sa0 = Ds * Bs0[a], sa1 = Ds * Bs1[a]
        for (let b = a; b < 12; b++) {
          const val = (db0 * Bb0[b] + db1 * Bb1[b] + db2 * Bb2[b] + sa0 * Bs0[b] + sa1 * Bs1[b]) * wDet
          Ke[a * 12 + b] += val
          if (b !== a) Ke[b * 12 + a] += val
        }
      }
    }
  }
  return { Ke, FeUnit }
}

export interface PlateForces { M11: number; M22: number; M12: number; V13: number; V23: number }

/** MITC4 internal forces at any natural point (xi, eta) — bending from B_b, shear from the tied (assumed) strain field */
export function mitc4ForcesAt(
  coords: Pt[],
  E: number,
  nu: number,
  t: number,
  ue: Float64Array,
  xi: number,
  eta: number,
): PlateForces {
  const D0 = (E * t * t * t) / (12 * (1 - nu * nu))
  const G = E / (2 * (1 + nu))
  const Ds = (5 / 6) * G * t

  const { dxi, deta } = q4Shape(xi, eta)
  const J = q4Jac(coords, dxi, deta)
  let kxx = 0, kyy = 0, kxy = 0
  for (let i = 0; i < 4; i++) {
    const dNdx = J.inv00 * dxi[i] + J.inv01 * deta[i]
    const dNdy = J.inv10 * dxi[i] + J.inv11 * deta[i]
    const tx = ue[3 * i + 1], ty = ue[3 * i + 2]
    kxx += dNdx * ty
    kyy += -dNdy * tx
    kxy += dNdy * ty - dNdx * tx
  }
  // Negate to ETABS sagging-positive convention
  const M11 = -D0 * (kxx + nu * kyy)
  const M22 = -D0 * (nu * kxx + kyy)
  const M12 = -D0 * 0.5 * (1 - nu) * kxy

  const gxiA = mitc4CovShearRow(coords, 0, -1, 0)
  const gxiC = mitc4CovShearRow(coords, 0, 1, 0)
  const getaD = mitc4CovShearRow(coords, -1, 0, 1)
  const getaB = mitc4CovShearRow(coords, 1, 0, 1)
  const wA = 0.5 * (1 - eta), wC = 0.5 * (1 + eta)
  const wD = 0.5 * (1 - xi), wB = 0.5 * (1 + xi)
  let gxi = 0, geta = 0
  for (let k = 0; k < 12; k++) {
    gxi += (wA * gxiA[k] + wC * gxiC[k]) * ue[k]
    geta += (wD * getaD[k] + wB * getaB[k]) * ue[k]
  }
  const V13 = Ds * (J.inv00 * gxi + J.inv01 * geta)
  const V23 = Ds * (J.inv10 * gxi + J.inv11 * geta)
  return { M11, M22, M12, V13, V23 }
}

export function mitc4CenterForces(coords: Pt[], E: number, nu: number, t: number, ue: Float64Array): PlateForces {
  return mitc4ForcesAt(coords, E, nu, t, ue, 0, 0)
}

/**
 * Nodal forces of a Q4 element: evaluate at the 2x2 Gauss points (super-convergent locations) and extrapolate
 * bilinearly to the four corners (element node order, CCW).
 */
export function mitc4NodalForces(coords: Pt[], E: number, nu: number, t: number, ue: Float64Array): PlateForces[] {
  const g = INV_SQRT3, s3 = Math.sqrt(3)
  const gp: [number, number][] = [[-g, -g], [g, -g], [g, g], [-g, g]]
  const f = gp.map(([xi, eta]) => mitc4ForcesAt(coords, E, nu, t, ue, xi, eta))
  const corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  return corners.map(([cx, cy]) => {
    const { N } = q4Shape(cx * s3, cy * s3)
    const out: PlateForces = { M11: 0, M22: 0, M12: 0, V13: 0, V23: 0 }
    for (let k = 0; k < 4; k++) {
      out.M11 += N[k] * f[k].M11; out.M22 += N[k] * f[k].M22; out.M12 += N[k] * f[k].M12
      out.V13 += N[k] * f[k].V13; out.V23 += N[k] * f[k].V23
    }
    return out
  })
}

/* ═══════════════════════════════════════════════════════════════
 * 2. DKT T3 Plate Bending Element (Batoz, Bathe & Ho, 1980)
 * ═══════════════════════════════════════════════════════════════ */

function dktBuildMatrices(coords: Pt[]) {
  const [x1, y1] = coords[0], [x2, y2] = coords[1], [x3, y3] = coords[2]
  const x31 = x3 - x1, x12 = x1 - x2
  const y31 = y3 - y1, y12 = y1 - y2
  const twoA = x31 * y12 - x12 * y31
  if (twoA <= 1e-12) throw new Error('عنصر بلاطة مثلثي مشوّه أو مساحته صفرية')

  const Mx = Array.from({ length: 6 }, () => new Float64Array(9))
  const My = Array.from({ length: 6 }, () => new Float64Array(9))
  for (let i = 0; i < 3; i++) {
    Mx[i][3 * i + 2] = -1
    My[i][3 * i + 1] = 1
  }
  const edges: [number, number, number][] = [[3, 1, 2], [4, 2, 0], [5, 0, 1]]
  for (const [m, i, j] of edges) {
    const dx = coords[j][0] - coords[i][0], dy = coords[j][1] - coords[i][1]
    const Lk = Math.hypot(dx, dy)
    const cx = dx / Lk, cy = dy / Lk
    const c2 = cx * cx, s2 = cy * cy, cs = cx * cy
    Mx[m][3 * i] = (-1.5 * cx) / Lk; Mx[m][3 * j] = (1.5 * cx) / Lk
    My[m][3 * i] = (-1.5 * cy) / Lk; My[m][3 * j] = (1.5 * cy) / Lk
    for (const nd of [i, j]) {
      Mx[m][3 * nd + 1] = -0.75 * cs
      Mx[m][3 * nd + 2] = 0.25 * c2 - 0.5 * s2
      My[m][3 * nd + 1] = 0.5 * c2 - 0.25 * s2
      My[m][3 * nd + 2] = 0.75 * cs
    }
  }

  const evalB = (xi: number, eta: number) => {
    const L1 = 1 - xi - eta, L2 = xi, L3 = eta
    const dxi = [-4 * L1 + 1, 4 * L2 - 1, 0, 4 * L3, -4 * L3, 4 * (L1 - L2)]
    const deta = [-4 * L1 + 1, 0, 4 * L3 - 1, 4 * L2, 4 * (L1 - L3), -4 * L2]
    const B0 = new Float64Array(9), B1 = new Float64Array(9), B2 = new Float64Array(9)
    for (let k = 0; k < 6; k++) {
      const dNdx = (y31 * dxi[k] + y12 * deta[k]) / twoA
      const dNdy = (-x31 * dxi[k] - x12 * deta[k]) / twoA
      const mxk = Mx[k], myk = My[k]
      for (let c = 0; c < 9; c++) {
        B0[c] -= dNdx * mxk[c]
        B1[c] -= dNdy * myk[c]
        B2[c] -= dNdy * mxk[c] + dNdx * myk[c]
      }
    }
    return { B0, B1, B2 }
  }
  return { A: 0.5 * twoA, evalB }
}

export function dktStiffnessAndLoad(
  coords: Pt[],
  E: number,
  nu: number,
  t: number,
  qUnit = 1,
): { Ke: Float64Array; FeUnit: Float64Array } {
  const { A, evalB } = dktBuildMatrices(coords)
  const D0 = (E * t * t * t) / (12 * (1 - nu * nu))
  const d11 = D0, d12 = D0 * nu, d33 = D0 * 0.5 * (1 - nu)
  const Ke = new Float64Array(81)
  const wG = A / 3
  for (const [xi, eta] of [[0.5, 0.5], [0.5, 0], [0, 0.5]] as [number, number][]) {
    const { B0, B1, B2 } = evalB(xi, eta)
    for (let a = 0; a < 9; a++) {
      const db0 = d11 * B0[a] + d12 * B1[a]
      const db1 = d12 * B0[a] + d11 * B1[a]
      const db2 = d33 * B2[a]
      for (let b = a; b < 9; b++) {
        const val = (db0 * B0[b] + db1 * B1[b] + db2 * B2[b]) * wG
        Ke[a * 9 + b] += val
        if (b !== a) Ke[b * 9 + a] += val
      }
    }
  }
  const FeUnit = new Float64Array(9)
  FeUnit[0] = FeUnit[3] = FeUnit[6] = (qUnit * A) / 3
  return { Ke, FeUnit }
}

export function dktCenterForces(
  coords: Pt[],
  E: number,
  nu: number,
  t: number,
  ue: Float64Array,
): { M11: number; M22: number; M12: number; V13: number; V23: number } {
  const { evalB } = dktBuildMatrices(coords)
  const D0 = (E * t * t * t) / (12 * (1 - nu * nu))
  const { B0, B1, B2 } = evalB(1 / 3, 1 / 3)
  let kxx = 0, kyy = 0, kxy = 0
  for (let i = 0; i < 9; i++) {
    kxx += B0[i] * ue[i]
    kyy += B1[i] * ue[i]
    kxy += B2[i] * ue[i]
  }
  const M11 = -D0 * (kxx + nu * kyy)
  const M22 = -D0 * (nu * kxx + kyy)
  const M12 = -D0 * 0.5 * (1 - nu) * kxy
  const eps = 1e-4
  const cX = evalB(1 / 3 + eps, 1 / 3), cY = evalB(1 / 3, 1 / 3 + eps)
  const [x1, y1] = coords[0], [x2, y2] = coords[1], [x3, y3] = coords[2]
  const twoA = (x3 - x1) * (y1 - y2) - (x1 - x2) * (y3 - y1)
  const momAt = (B: { B0: Float64Array; B1: Float64Array; B2: Float64Array }) => {
    let a = 0, b = 0, c = 0
    for (let i = 0; i < 9; i++) { a += B.B0[i] * ue[i]; b += B.B1[i] * ue[i]; c += B.B2[i] * ue[i] }
    return [D0 * (a + nu * b), D0 * (nu * a + b), D0 * 0.5 * (1 - nu) * c]
  }
  const m0 = [-M11, -M22, -M12], mXi = momAt(cX), mEta = momAt(cY)
  const dmDxi = mXi.map((v, i) => (v - m0[i]) / eps)
  const dmDeta = mEta.map((v, i) => (v - m0[i]) / eps)
  const dMxDx = ((y3 - y1) * dmDxi[0] + (y1 - y2) * dmDeta[0]) / twoA
  const dMxyDy = (-(x3 - x1) * dmDxi[2] - (x1 - x2) * dmDeta[2]) / twoA
  const dMyDy = (-(x3 - x1) * dmDxi[1] - (x1 - x2) * dmDeta[1]) / twoA
  const dMxyDx = ((y3 - y1) * dmDxi[2] + (y1 - y2) * dmDeta[2]) / twoA
  return { M11, M22, M12, V13: -(dMxDx + dMxyDy), V23: -(dMxyDx + dMyDy) }
}

/** DKT bending moments at the three vertices (curvature is linear inside the element) */
export function dktVertexMoments(
  coords: Pt[],
  E: number,
  nu: number,
  t: number,
  ue: Float64Array,
): { M11: number; M22: number; M12: number }[] {
  const { evalB } = dktBuildMatrices(coords)
  const D0 = (E * t * t * t) / (12 * (1 - nu * nu))
  return ([[0, 0], [1, 0], [0, 1]] as [number, number][]).map(([xi, eta]) => {
    const { B0, B1, B2 } = evalB(xi, eta)
    let kxx = 0, kyy = 0, kxy = 0
    for (let i = 0; i < 9; i++) { kxx += B0[i] * ue[i]; kyy += B1[i] * ue[i]; kxy += B2[i] * ue[i] }
    return { M11: -D0 * (kxx + nu * kyy), M22: -D0 * (nu * kxx + kyy), M12: -D0 * 0.5 * (1 - nu) * kxy }
  })
}

/* ═══════════════════════════════════════════════════════════════
 * 3. 2-Node 3D-in-Plan Grillage Beam Element (Bending + Torsion)
 * ═══════════════════════════════════════════════════════════════ */

export interface BeamElemMatrices {
  Ke: Float64Array
  FeUnit: Float64Array
  Kloc: Float64Array
  FlocUnit: Float64Array
  c: number
  s: number
  L: number
  EI: number
}

export function beamStiffnessAndLoad(
  p1: Pt,
  p2: Pt,
  E: number,
  nu: number,
  b: number,
  h: number,
): BeamElemMatrices {
  const dx = p2[0] - p1[0], dy = p2[1] - p1[1]
  const L = Math.hypot(dx, dy)
  const c = dx / L, s = dy / L
  const I = (b * h * h * h) / 12
  const G = E / (2 * (1 + nu))
  const J = rectTorsionJ(b, h)
  const EI = E * I, GJ = G * J
  const L2 = L * L, L3 = L2 * L

  const Kloc = new Float64Array(36)
  const k11 = (12 * EI) / L3, k12 = (-6 * EI) / L2, k22 = (4 * EI) / L, k24 = (2 * EI) / L
  const kt = GJ / L
  const setSym = (i: number, j: number, v: number) => { Kloc[i * 6 + j] = v; Kloc[j * 6 + i] = v }
  setSym(0, 0, k11); setSym(0, 2, k12); setSym(0, 3, -k11); setSym(0, 5, k12)
  setSym(2, 2, k22); setSym(2, 3, -k12); setSym(2, 5, k24)
  setSym(3, 3, k11); setSym(3, 5, -k12); setSym(5, 5, k22)
  setSym(1, 1, kt); setSym(1, 4, -kt); setSym(4, 4, kt)

  const FlocUnit = new Float64Array([L / 2, 0, -L2 / 12, L / 2, 0, L2 / 12])

  const T = new Float64Array(36)
  T[0] = 1; T[7] = c; T[8] = s; T[13] = -s; T[14] = c
  T[21] = 1; T[28] = c; T[29] = s; T[34] = -s; T[35] = c

  const tmp = new Float64Array(36)
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 6; j++) {
      let sum = 0
      for (let k = 0; k < 6; k++) sum += Kloc[i * 6 + k] * T[k * 6 + j]
      tmp[i * 6 + j] = sum
    }
  const Ke = new Float64Array(36)
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 6; j++) {
      let sum = 0
      for (let k = 0; k < 6; k++) sum += T[k * 6 + i] * tmp[k * 6 + j]
      Ke[i * 6 + j] = sum
    }
  const FeUnit = new Float64Array(6)
  for (let i = 0; i < 6; i++) {
    let sum = 0
    for (let k = 0; k < 6; k++) sum += T[k * 6 + i] * FlocUnit[k]
    FeUnit[i] = sum
  }
  return { Ke, FeUnit, Kloc, FlocUnit, c, s, L, EI }
}

export function beamSegmentForces(
  bm: BeamElemMatrices,
  qLine: number,
  uGlob: Float64Array,
  nStations = 5,
): { s: number; V2: number; M3: number; T: number; Uz: number }[] {
  const { Kloc, FlocUnit, c, s, L, EI } = bm
  const uLoc = new Float64Array([
    uGlob[0], c * uGlob[1] + s * uGlob[2], -s * uGlob[1] + c * uGlob[2],
    uGlob[3], c * uGlob[4] + s * uGlob[5], -s * uGlob[4] + c * uGlob[5],
  ])
  const fEnd = new Float64Array(6)
  for (let i = 0; i < 6; i++) {
    let sum = -FlocUnit[i] * qLine
    for (let j = 0; j < 6; j++) sum += Kloc[i * 6 + j] * uLoc[j]
    fEnd[i] = sum
  }
  const V1 = fEnd[0]
  const T = -fEnd[1]
  const M1 = fEnd[2]
  // Exact Euler-Bernoulli deflection: Hermite cubic (dw/ds = -ty) + uniform-load bubble
  const w1 = uLoc[0], th1 = -uLoc[2]
  const w2 = uLoc[3], th2 = -uLoc[5]
  const bubbleCoeff = EI > 1e-12 ? (qLine * L * L * L * L) / (24 * EI) : 0
  const out: { s: number; V2: number; M3: number; T: number; Uz: number }[] = []
  for (let k = 0; k < nStations; k++) {
    const xi = k / (nStations - 1)
    const pos = L * xi
    const xi2 = xi * xi, xi3 = xi2 * xi
    const h1 = 1 - 3 * xi2 + 2 * xi3
    const h2 = L * (xi - 2 * xi2 + xi3)
    const h3 = 3 * xi2 - 2 * xi3
    const h4 = L * (-xi2 + xi3)
    const wMeters = h1 * w1 + h2 * th1 + h3 * w2 + h4 * th2 + bubbleCoeff * xi2 * (1 - xi) * (1 - xi)
    out.push({
      s: pos,
      V2: V1 + qLine * pos,
      M3: M1 + V1 * pos + 0.5 * qLine * pos * pos,
      T,
      Uz: wMeters * 1000,
    })
  }
  return out
}
