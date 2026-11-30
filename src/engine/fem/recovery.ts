/**
 * Nodal recovery of plate forces (M11, M22, M12, V13, V23) from element results.
 *
 *  - INTERIOR node : area-weighted average of the element values extrapolated from the 2x2 Gauss points to the
 *                    element corners (Q4) / evaluated at the vertices (T3)  — the classic "extrapolate + nodal averaging".
 *  - BOUNDARY node (free edge, support edge, opening edge): that average would be one half-element away from the true
 *                    boundary value, because a Q4 gives (almost) element-wise constant curvature along the gradient
 *                    direction (a 1.5 m cantilever root reads ~15 % low with a 0.25 m mesh).  We therefore use the
 *                    Zienkiewicz–Zhu boundary rule (SPR, 1992): fit a plane a + b·dx + c·dy through the element-CENTRE
 *                    values (the Barlow point of a bilinear element) of the patch around the nearest INTERIOR neighbour
 *                    node and evaluate it at the boundary node.
 *  - fall-back (patch degenerate / no interior neighbour): the area-weighted corner average.
 */
export interface CentreSample { x: number; y: number; v: number[] }

export function recoverNodalFields(
  nodes: { x: number; y: number }[],
  elemNodes: number[][],
  areas: number[],
  cornerValues: number[][][],   // [element][local node][field]
  centres: CentreSample[],       // [element]
  nf: number,
): Float64Array[] {
  const nN = nodes.length
  const out = Array.from({ length: nf }, () => new Float64Array(nN))

  const nodeElems: { e: number; k: number }[][] = Array.from({ length: nN }, () => [])
  const edgeCount = new Map<string, number>()
  elemNodes.forEach((en, e) => {
    for (let i = 0; i < en.length; i++) {
      nodeElems[en[i]].push({ e, k: i })
      const a = en[i], b = en[(i + 1) % en.length]
      const key = a < b ? `${a}_${b}` : `${b}_${a}`
      edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1)
    }
  })
  const boundary = new Uint8Array(nN)
  for (const [key, cnt] of edgeCount) {
    if (cnt === 1) { const [a, b] = key.split('_').map(Number); boundary[a] = 1; boundary[b] = 1 }
  }

  /** least-squares plane through the element-centre values of the patch around node n, expressed about node n */
  const fitPatch = (n: number): Float64Array[] | null => {
    const xn = nodes[n].x, yn = nodes[n].y
    const M = new Array<number>(9).fill(0)
    const R = Array.from({ length: nf }, () => [0, 0, 0])
    if (nodeElems[n].length < 3) return null
    for (const { e } of nodeElems[n]) {
      const c = centres[e], p = [1, c.x - xn, c.y - yn]
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) M[3 * i + j] += p[i] * p[j]
        for (let f = 0; f < nf; f++) R[f][i] += p[i] * c.v[f]
      }
    }
    for (let c = 0; c < 3; c++) {            // Gaussian elimination, partial pivoting (3x3 normal matrix shared by all fields)
      let piv = c
      for (let r = c + 1; r < 3; r++) if (Math.abs(M[3 * r + c]) > Math.abs(M[3 * piv + c])) piv = r
      if (Math.abs(M[3 * piv + c]) < 1e-9) return null
      if (piv !== c) {
        for (let k = 0; k < 3; k++) { const t = M[3 * c + k]; M[3 * c + k] = M[3 * piv + k]; M[3 * piv + k] = t }
        for (const r of R) { const t = r[c]; r[c] = r[piv]; r[piv] = t }
      }
      for (let r = c + 1; r < 3; r++) {
        const fac = M[3 * r + c] / M[3 * c + c]
        for (let k = c; k < 3; k++) M[3 * r + k] -= fac * M[3 * c + k]
        for (const rr of R) rr[r] -= fac * rr[c]
      }
    }
    return R.map(r => {
      const x = new Float64Array(3)
      for (let i = 2; i >= 0; i--) {
        let sum = r[i]
        for (let k = i + 1; k < 3; k++) sum -= M[3 * i + k] * x[k]
        x[i] = sum / M[3 * i + i]
      }
      return x
    })
  }
  const cache = new Map<number, Float64Array[] | null>()
  const patch = (n: number) => { if (!cache.has(n)) cache.set(n, fitPatch(n)); return cache.get(n)! }

  for (let n = 0; n < nN; n++) {
    if (!nodeElems[n].length) continue
    if (boundary[n]) {
      let best = -1, bd = Infinity
      for (const { e } of nodeElems[n]) for (const m of elemNodes[e]) {
        if (m === n || boundary[m]) continue
        const d = Math.hypot(nodes[m].x - nodes[n].x, nodes[m].y - nodes[n].y)
        if (d < bd) { bd = d; best = m }
      }
      const coef = best >= 0 ? patch(best) : null
      if (coef) {
        const dx = nodes[n].x - nodes[best].x, dy = nodes[n].y - nodes[best].y
        for (let f = 0; f < nf; f++) out[f][n] = coef[f][0] + coef[f][1] * dx + coef[f][2] * dy
        continue
      }
    }
    let wSum = 0
    for (const { e, k } of nodeElems[n]) {
      wSum += areas[e]
      for (let f = 0; f < nf; f++) out[f][n] += cornerValues[e][k][f] * areas[e]
    }
    if (wSum > 0) for (let f = 0; f < nf; f++) out[f][n] /= wSum
  }
  return out
}
