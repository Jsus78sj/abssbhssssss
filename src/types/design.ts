export type DesignStatus = 'PASS' | 'WARN' | 'FAIL'

export interface DesignSettings {
  slabDias: number[]        // Preferred slab bar diameters (mm), e.g. [10, 12, 16]
  slabSpacings: number[]    // Preferred slab spacings (mm), e.g. [100, 125, 150, 175, 200]
  beamDias: number[]        // Preferred beam main bar diameters (mm), e.g. [12, 16, 20, 25]
  beamCover: number         // Nominal beam cover (mm), default 30
  linkDia: number           // Preferred shear link diameter (mm), default 8
  linkFy: number            // Shear link yield strength fyv (MPa), default 460
  colRhoPct: number         // Assumed column steel ratio (%) for initial check, default 1.0
  longTermFactor: number    // Approximate multiplier from short-term SLS Uz to long-term cracked deflection
}

export const defaultDesignSettings = (): DesignSettings => ({
  slabDias: [10, 12, 16],
  slabSpacings: [100, 125, 150, 175, 200],
  beamDias: [12, 16, 20, 25],
  beamCover: 30,
  linkDia: 8,
  linkFy: 460,
  colRhoPct: 1.0,
  longTermFactor: 2.0,
})

export interface CalcStep {
  title: string
  formula: string
  substitution: string
  result: string
  status?: DesignStatus
}

export interface SlabLayerDesign {
  label: string             // e.g. 'B1 (سفلي X)'
  momentKNm: number         // Wood-Armer design moment magnitude (kN·m/m)
  dMM: number               // Effective depth (mm)
  K: number
  KPrime: number
  overReinforced: boolean   // true if K > 0.156 (O/S)
  zMM: number
  asCalcMM2: number         // Calculated bending As (mm²/m)
  asMinMM2: number          // Minimum As = 0.0013 b h (mm²/m)
  asReqMM2: number          // Governing As_req (mm²/m)
  barDia: number            // mm
  spacing: number           // mm
  sMaxMM: number            // BS 8110 max spacing min(3d, 750)
  asProvMM2: number         // Provided As (mm²/m)
  notation: string          // e.g. 'T10@150'
  status: DesignStatus
}

export interface SlabDesignResult {
  slabId: string
  section: string
  hMM: number
  coverMM: number
  lxM: number
  lyM: number
  spanM: number
  supportKind: 'Cantilever' | 'Continuous' | 'Simply Supported'
  outerAxis: 'X' | 'Y'
  botX: SlabLayerDesign
  botY: SlabLayerDesign
  topX: SlabLayerDesign
  topY: SlabLayerDesign
  // Shear check (BS 8110 Table 3.8)
  vEdKNm: number
  vMPa: number
  vcMPa: number
  vMaxMPa: number
  shearRatio: number
  shearPass: boolean
  // Deflection check (BS 8110 Table 3.9/3.10 + SLS L/250)
  basicLd: number
  fsMPa: number
  modFactor: number
  allowLd: number
  actualLd: number
  ldPass: boolean
  uzShortMM: number
  uzLongMM: number
  uzAllowMM: number
  uzPass: boolean
  status: DesignStatus
  warnings: string[]
  steps: CalcStep[]
}

export interface BeamFlexureZone {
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
  asGovMM2: number
  barCount: number
  barDia: number
  asProvMM2: number
  notation: string          // e.g. '3T16'
  overCapacity: boolean
  status: DesignStatus
}

export interface BeamDesignResult {
  beamId: string
  section: string
  lengthM: number
  bMM: number
  hMM: number
  coverMM: number
  dMM: number
  dPrimeMM: number
  bottom: BeamFlexureZone   // Positive sagging M3+
  top: BeamFlexureZone      // Negative hogging |M3-|
  // Shear links (BS 8110 Cl. 3.4.5)
  vEdKN: number
  tEdKNm: number
  vMPa: number
  vcMPa: number
  vMaxMPa: number
  asvSvReq: number          // mm²/mm
  linkLegs: number
  linkDia: number
  linkSpacing: number
  linkNotation: string      // e.g. 'T8@200'
  shearPass: boolean
  // Deflection check
  uzShortMM: number
  uzLongMM: number
  uzAllowMM: number
  deflectionPass: boolean
  status: DesignStatus
  warnings: string[]
  steps: CalcStep[]
}

export interface ColumnDesignResult {
  columnId: string
  section: string
  bMM: number
  hMM: number
  heightMM: number
  agMM2: number
  nEdKN: number             // Factored axial load Fz (ULS)
  mxKNm: number
  myKNm: number
  rhoAssumedPct: number
  barCount: number
  barDia: number
  ascProvMM2: number
  ascMinMM2: number
  ascReqMM2: number
  ascMaxMM2: number
  notation: string          // e.g. '6T16'
  nCapKN: number            // (0.4 fcu Ac + 0.75 fy Asc) / 1000
  utilization: number       // N / N_cap
  status: DesignStatus
  warnings: string[]
  steps: CalcStep[]
}

export interface DesignResults {
  timestamp: number
  ulsCase: string
  slsCase: string
  settings: DesignSettings
  slabs: SlabDesignResult[]
  beams: BeamDesignResult[]
  columns: ColumnDesignResult[]
  summary: {
    slabsPass: number
    slabsFail: number
    beamsPass: number
    beamsFail: number
    colsPass: number
    colsFail: number
    allPass: boolean
  }
}
