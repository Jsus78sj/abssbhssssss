import type { Pt } from '../../types/model'
import type { CaseResult, OverlayField, ShellElem } from './types'

/** Signed Wood-Armer design moment: preserves sagging (+) / hogging (-) sign while adding |M12| */
export const woodArmerSigned = (m: number, m12: number): number =>
  m >= 0 ? m + Math.abs(m12) : m - Math.abs(m12)

export const woodArmerBot = (m: number, m12: number): number => Math.max(0, m + Math.abs(m12))
export const woodArmerTop = (m: number, m12: number): number => Math.min(0, m - Math.abs(m12))

export function fieldUnit(field: OverlayField): string {
  if (field === 'Uz') return 'mm'
  if (field === 'V13' || field === 'V23' || field === 'VMax') return 'kN/m'
  return 'kN·m/m'
}

export function fieldLabel(field: OverlayField): string {
  if (field === 'MxStar') return 'Mx* (Wood-Armer)'
  if (field === 'MyStar') return 'My* (Wood-Armer)'
  return field
}

/** Build nodal scalar array for any supported Phase 4 contour field */
export function buildNodalField(c: CaseResult, field: OverlayField): Float64Array {
  const n = c.nodalW.length
  if (field === 'Uz') return c.nodalW
  if (field === 'M11') return c.nodalM11
  if (field === 'M22') return c.nodalM22
  if (field === 'M12') return c.nodalM12
  if (field === 'V13') return c.nodalV13
  if (field === 'V23') return c.nodalV23
  if (field === 'VMax') return c.nodalVMax
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const m11 = c.nodalM11[i]
    const m22 = c.nodalM22[i]
    const m12 = c.nodalM12[i]
    if (field === 'MxStar') {
      out[i] = woodArmerSigned(m11, m12)
    } else if (field === 'MyStar') {
      out[i] = woodArmerSigned(m22, m12)
    } else {
      const avg = 0.5 * (m11 + m22)
      const rad = Math.hypot(0.5 * (m11 - m22), m12)
      out[i] = field === 'MMax' ? avg + rad : avg - rad
    }
  }
  return out
}

/** Smoothly interpolate a nodal scalar field at world point (x, y) inside a Q4 or T3 element */
export function evalInElement(
  x: number,
  y: number,
  pts: Pt[],
  nodeIds: number[],
  arr: Float64Array,
): number {
  if (nodeIds.length === 3) {
    const [x0, y0] = pts[0], [x1, y1] = pts[1], [x2, y2] = pts[2]
    const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
    if (Math.abs(den) < 1e-12) {
      return (arr[nodeIds[0]] + arr[nodeIds[1]] + arr[nodeIds[2]]) / 3
    }
    const l0 = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / den
    const l1 = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / den
    const l2 = 1 - l0 - l1
    return l0 * arr[nodeIds[0]] + l1 * arr[nodeIds[1]] + l2 * arr[nodeIds[2]]
  }
  // Inverse bilinear Newton iteration for general convex Q4
  let u = 0.5, v = 0.5
  const [p0, p1, p2, p3] = pts
  for (let it = 0; it < 4; it++) {
    const n0 = (1 - u) * (1 - v), n1 = u * (1 - v), n2 = u * v, n3 = (1 - u) * v
    const rx = n0 * p0[0] + n1 * p1[0] + n2 * p2[0] + n3 * p3[0] - x
    const ry = n0 * p0[1] + n1 * p1[1] + n2 * p2[1] + n3 * p3[1] - y
    const j00 = -(1 - v) * p0[0] + (1 - v) * p1[0] + v * p2[0] - v * p3[0]
    const j01 = -(1 - u) * p0[0] - u * p1[0] + u * p2[0] + (1 - u) * p3[0]
    const j10 = -(1 - v) * p0[1] + (1 - v) * p1[1] + v * p2[1] - v * p3[1]
    const j11 = -(1 - u) * p0[1] - u * p1[1] + u * p2[1] + (1 - u) * p3[1]
    const det = j00 * j11 - j01 * j10
    if (Math.abs(det) < 1e-12) break
    u = Math.max(0, Math.min(1, u - (j11 * rx - j01 * ry) / det))
    v = Math.max(0, Math.min(1, v - (-j10 * rx + j00 * ry) / det))
  }
  return (
    (1 - u) * (1 - v) * arr[nodeIds[0]] +
    u * (1 - v) * arr[nodeIds[1]] +
    u * v * arr[nodeIds[2]] +
    (1 - u) * v * arr[nodeIds[3]]
  )
}

/**
 * Per-element corner values (index 4*elem + k) of any contour field.  Uses the slab-wise DISCONTINUOUS recovery
 * (cornerFields) for M/V fields so contours are not smeared across beam lines; Uz is continuous and read from nodes.
 */
export function buildCornerField(c: CaseResult, field: OverlayField, shells: ShellElem[]): Float64Array {
  const out = new Float64Array(shells.length * 4)
  const cf = c.cornerFields
  const get = (key: 'M11' | 'M22' | 'M12' | 'V13' | 'V23', i: number, k: number, nd: number) =>
    cf ? cf[key][4 * i + k] : (key === 'M11' ? c.nodalM11 : key === 'M22' ? c.nodalM22 : key === 'M12' ? c.nodalM12 : key === 'V13' ? c.nodalV13 : c.nodalV23)[nd]
  for (let i = 0; i < shells.length; i++) {
    const nds = shells[i].nodes
    for (let k = 0; k < nds.length; k++) {
      const nd = nds[k]
      let v = 0
      if (field === 'Uz') v = c.nodalW[nd]
      else if (field === 'M11' || field === 'M22' || field === 'M12' || field === 'V13' || field === 'V23') v = get(field, i, k, nd)
      else if (field === 'VMax') v = Math.hypot(get('V13', i, k, nd), get('V23', i, k, nd))
      else {
        const m11 = get('M11', i, k, nd), m22 = get('M22', i, k, nd), m12 = get('M12', i, k, nd)
        if (field === 'MxStar') v = woodArmerSigned(m11, m12)
        else if (field === 'MyStar') v = woodArmerSigned(m22, m12)
        else {
          const avg = 0.5 * (m11 + m22), rad = Math.hypot(0.5 * (m11 - m22), m12)
          v = field === 'MMax' ? avg + rad : avg - rad
        }
      }
      out[4 * i + k] = v
    }
  }
  return out
}

/** Evaluate one element's corner values at (x, y) — see buildCornerField */
export function evalCorner(x: number, y: number, pts: Pt[], corner: Float64Array, elem: number, nNodes: number): number {
  return evalInElement(x, y, pts, nNodes === 3 ? [0, 1, 2] : [0, 1, 2, 3], corner.subarray(4 * elem, 4 * elem + 4))
}
