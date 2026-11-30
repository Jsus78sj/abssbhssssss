/** Reverse Cuthill-McKee (RCM) node ordering for minimum Skyline bandwidth */
export function rcmOrder(nNodes: number, adj: number[][]): Int32Array {
  const visited = new Uint8Array(nNodes)
  const deg = new Int32Array(nNodes)
  for (let i = 0; i < nNodes; i++) deg[i] = adj[i].length
  const sortedNodes = Array.from({ length: nNodes }, (_, i) => i).sort((a, b) => deg[a] - deg[b])
  const order = new Int32Array(nNodes)
  let outPos = 0

  for (const start of sortedNodes) {
    if (visited[start]) continue
    const seen = new Uint8Array(nNodes)
    let level = [start]
    seen[start] = 1
    let last = level
    while (level.length) {
      last = level
      const next: number[] = []
      for (const u of level) {
        for (const v of adj[u]) {
          if (!seen[v] && !visited[v]) { seen[v] = 1; next.push(v) }
        }
      }
      level = next
    }
    let root = last[0]
    for (const u of last) if (deg[u] < deg[root]) root = u

    const comp: number[] = []
    const q: number[] = [root]
    visited[root] = 1
    for (let head = 0; head < q.length; head++) {
      const u = q[head]
      comp.push(u)
      const nbrs = adj[u].filter(v => !visited[v]).sort((a, b) => deg[a] - deg[b])
      for (const v of nbrs) { visited[v] = 1; q.push(v) }
    }
    for (let i = comp.length - 1; i >= 0; i--) order[outPos++] = comp[i]
  }
  return order
}

/**
 * Variable-height Skyline LDL^T direct solver for symmetric positive-definite matrices.
 */
export class SkylineLDLT {
  readonly n: number
  readonly diagIdx: Int32Array
  readonly A: Float64Array
  readonly maxHalfBandwidth: number

  constructor(n: number, colHeights: Int32Array) {
    this.n = n
    this.diagIdx = new Int32Array(n + 1)
    let maxH = 0
    for (let j = 0; j < n; j++) {
      if (colHeights[j] > maxH) maxH = colHeights[j]
      this.diagIdx[j + 1] = this.diagIdx[j] + colHeights[j] + 1
    }
    this.maxHalfBandwidth = maxH
    this.A = new Float64Array(this.diagIdx[n])
  }

  get totalEntries(): number {
    return this.A.length
  }

  add(i: number, j: number, val: number): void {
    if (val === 0) return
    if (i > j) { const tmp = i; i = j; j = tmp }
    const pos = this.diagIdx[j + 1] - 1 - (j - i)
    this.A[pos] += val
  }

  factorize(): void {
    const { n, A, diagIdx } = this
    let maxDiag = 0
    for (let j = 0; j < n; j++) {
      const d = A[diagIdx[j + 1] - 1]
      if (d > maxDiag) maxDiag = d
    }
    const tol = Math.max(maxDiag * 1e-13, 1e-18)

    for (let j = 0; j < n; j++) {
      const dj = diagIdx[j + 1] - 1
      const hj = dj - diagIdx[j]
      const topJ = j - hj

      for (let i = topJ; i < j; i++) {
        const di = diagIdx[i + 1] - 1
        const hi = di - diagIdx[i]
        const topI = i - hi
        const kStart = topI > topJ ? topI : topJ
        if (kStart < i) {
          let pI = di - (i - kStart)
          let pJ = dj - (j - kStart)
          const endI = di
          let sum = 0
          while (pI < endI) { sum += A[pI++] * A[pJ++] }
          A[dj - (j - i)] -= sum
        }
      }

      let dVal = A[dj]
      for (let i = topJ; i < j; i++) {
        const pIJ = dj - (j - i)
        const uIJ = A[pIJ]
        const dII = A[diagIdx[i + 1] - 1]
        const lIJ = uIJ / dII
        A[pIJ] = lIJ
        dVal -= lIJ * uIJ
      }
      if (!Number.isFinite(dVal) || dVal <= tol) {
        throw new Error(
          `المصفوفة غير مستقرة (آلية حركة أو عنصر غير مسنود) عند الدرجة ${j}. تأكد من وجود أعمدة كافية وترابط البلاطات والكمرات.`,
        )
      }
      A[dj] = dVal
    }
  }

  solve(rhs: Float64Array): Float64Array {
    const { n, A, diagIdx } = this
    const x = new Float64Array(rhs)
    for (let j = 0; j < n; j++) {
      const dj = diagIdx[j + 1] - 1
      const hj = dj - diagIdx[j]
      const topJ = j - hj
      let sum = x[j]
      let p = dj - hj
      for (let i = topJ; i < j; i++) sum -= A[p++] * x[i]
      x[j] = sum
    }
    for (let j = 0; j < n; j++) x[j] /= A[diagIdx[j + 1] - 1]
    for (let j = n - 1; j >= 0; j--) {
      const xj = x[j]
      if (xj === 0) continue
      const dj = diagIdx[j + 1] - 1
      const hj = dj - diagIdx[j]
      const topJ = j - hj
      let p = dj - hj
      for (let i = topJ; i < j; i++) x[i] -= A[p++] * xj
    }
    return x
  }
}
