import type { Project, Pt } from '../../types/model'

export interface FemNode {
  id: number
  x: number
  y: number
}

export interface ShellElem {
  id: number
  slabId: string
  section: string
  kind: 'Q4' | 'T3'
  nodes: number[] // 4 (Q4) or 3 (T3) CCW
  area: number
  cx: number
  cy: number
  t: number       // thickness in m
  sdl: number     // kN/m²
  live: number    // kN/m²
}

export interface BeamSeg {
  id: number
  beamId: string
  section: string
  n1: number
  n2: number
  s0: number      // start distance along parent beam (m)
  L: number       // segment length (m)
  b: number       // m
  h: number       // m
  lineLoad: number // kN/m (SuperDead)
}

export interface ColSupport {
  columnId: string
  section: string
  node: number
  b: number       // m
  h: number       // m
  height: number  // m
  support: 'Fixed' | 'Pinned'
}

export interface MeshData {
  meshSize: number
  nodes: FemNode[]
  shells: ShellElem[]
  beams: BeamSeg[]
  columns: ColSupport[]
}

export interface ShellForce {
  elemId: number
  slabId: string
  cx: number
  cy: number
  M11: number     // kN·m/m (+ sagging bottom tension)
  M22: number     // kN·m/m (+ sagging bottom tension)
  M12: number     // kN·m/m
  MMax: number    // kN·m/m
  MMin: number    // kN·m/m
  V13: number     // kN/m
  V23: number     // kN/m
  VMax: number    // kN/m
}

export interface BeamStation {
  s: number       // m from beam start
  V2: number      // kN
  M3: number      // kN·m (+ sagging)
  T: number       // kN·m
  Uz: number      // mm (+ up, gravity negative)
}

export interface BeamResult {
  beamId: string
  section: string
  length: number
  stations: BeamStation[]
  maxM3: number
  minM3: number
  maxV2: number
  maxT: number
}

export interface ColumnReaction {
  columnId: string
  section: string
  x: number
  y: number
  Fz: number      // kN (+ upward reaction)
  Mx: number      // kN·m
  My: number      // kN·m
}

export interface EquilibriumCheck {
  appliedKN: number
  reactionKN: number
  errorPercent: number
}

export interface CaseResult {
  name: string
  kind: 'pattern' | 'combo'
  nodalW: Float64Array      // mm (+ up, gravity negative)
  nodalM11: Float64Array    // kN·m/m (Gauss-point extrapolation + area-weighted nodal averaging / ZZ boundary)
  nodalM22: Float64Array    // kN·m/m
  nodalM12: Float64Array    // kN·m/m
  nodalV13: Float64Array    // kN/m
  nodalV23: Float64Array    // kN/m
  nodalVMax: Float64Array   // kN/m
  /**
   * Phase 4: DISCONTINUOUS corner values per element (index 4*elem + localNode; T3 uses 3 of 4 slots).
   * Recovery is done slab-by-slab, so values are NOT averaged across beam lines / slab edges (a cantilever
   * root keeps its own hogging value instead of being blended with the back-span).  Used for contours & probe.
   */
  cornerFields?: Record<'M11' | 'M22' | 'M12' | 'V13' | 'V23', Float64Array>
  shells: ShellForce[]
  beams: BeamResult[]
  columns: ColumnReaction[]
  equilibrium: EquilibriumCheck
  summary: {
    minUzMM: number
    maxUzMM: number
    maxM11: number
    minM11: number
    maxM22: number
    minM22: number
    maxVSlab: number
    maxBeamM3: number
    minBeamM3: number
    maxBeamV2: number
    maxColFz: number
  }
}

export interface AnalysisResults {
  timestamp: number
  solveMs: number
  mesh: MeshData
  stats: {
    nodes: number
    shellsQ4: number
    shellsT3: number
    beamSegs: number
    columns: number
    totalDofs: number
    freeDofs: number
    halfBandwidth: number
    skylineEntries: number
  }
  cases: Record<string, CaseResult>
  caseOrder: string[]
}

export interface AnalysisProgress {
  stage: 'mesh' | 'assemble' | 'factor' | 'solve' | 'post'
  label: string
  pct: number
}

export interface WorkerRequest {
  type: 'run'
  project: Project
  meshSize: number
}

export type WorkerResponse =
  | { type: 'progress'; progress: AnalysisProgress }
  | { type: 'done'; results: AnalysisResults }
  | { type: 'error'; message: string }

export type OverlayField =
  | 'none'
  | 'M11'
  | 'M22'
  | 'M12'
  | 'MxStar'
  | 'MyStar'
  | 'MMax'
  | 'MMin'
  | 'V13'
  | 'V23'
  | 'VMax'
  | 'Uz'
export type BeamOverlay = 'none' | 'M3' | 'V2' | 'T'
export type ViewMode = '2d' | '3d' | 'split'
export type Vec2 = Pt
