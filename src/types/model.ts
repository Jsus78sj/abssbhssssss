export interface Axis { name: string; v: number }               // v = ordinate (m)
export interface GridSystem { mode: 'spacing' | 'ordinates'; x: Axis[]; y: Axis[] }
export interface Materials { fcu: number; fy: number; gamma: number; nu: number } // MPa, MPa, kN/m3, -
export interface SlabSection { name: string; type: 'Shell-Thin'; t: number; cover: number }   // mm
export interface BeamSection { name: string; b: number; h: number }                              // mm
export interface ColumnSection { name: string; b: number; h: number; height: number; support: 'Fixed' | 'Pinned' } // mm
export interface LoadPattern { name: string; type: 'Dead' | 'SuperDead' | 'Live'; selfWeight: number }
export interface LoadCombination { name: string; factors: Record<string, number> }
export type Pt = [number, number]
export interface Column { id: string; x: number; y: number; section: string }
export interface Beam { id: string; p1: Pt; p2: Pt; offset: number; section: string; lineLoad: number }
export interface Slab { id: string; pts: Pt[]; section: string; sdl: number; live: number }
export interface Opening { id: string; pts: Pt[] }
export interface Project {
  name: string
  grid: GridSystem
  materials: Materials
  sections: { slabs: SlabSection[]; beams: BeamSection[]; columns: ColumnSection[] }
  patterns: LoadPattern[]
  combos: LoadCombination[]
  elements: { columns: Column[]; beams: Beam[]; slabs: Slab[]; openings: Opening[] }
}

/** BS 8110 mean short-term modulus, GPa */
export const ecGPa = (fcu: number) => 20 + 0.2 * fcu

export const benchmarkGrid = (): Pick<GridSystem, 'x' | 'y'> => ({
  x: [['A', 0], ['B', 4], ['C', 7.2], ['D', 12.4], ['E', 16.9]].map(([name, v]) => ({ name: name as string, v: v as number })),
  y: [['7', 0], ['6', 1.5], ['5', 6], ['4', 10], ['3', 13], ['2', 17.5], ['1', 19]].map(([name, v]) => ({ name: name as string, v: v as number })),
})

export const defaultProject = (): Project => ({
  name: 'مشروع جديد',
  grid: {
    mode: 'spacing',
    x: [{ name: 'A', v: 0 }, { name: 'B', v: 5 }, { name: 'C', v: 10 }],
    y: [{ name: '3', v: 0 }, { name: '2', v: 5 }, { name: '1', v: 10 }],
  },
  materials: { fcu: 30, fy: 460, gamma: 25, nu: 0.2 },
  sections: {
    slabs: [{ name: 'S200', type: 'Shell-Thin', t: 200, cover: 25 }],
    beams: [{ name: 'B300x600', b: 300, h: 600 }],
    columns: [{ name: 'C300x600', b: 300, h: 600, height: 3000, support: 'Fixed' }],
  },
  patterns: [
    { name: 'Dead', type: 'Dead', selfWeight: 1 },
    { name: 'SuperDead', type: 'SuperDead', selfWeight: 0 },
    { name: 'Live', type: 'Live', selfWeight: 0 },
  ],
  combos: [
    { name: 'ULS', factors: { Dead: 1.4, SuperDead: 1.4, Live: 1.6 } },
    { name: 'SLS', factors: { Dead: 1, SuperDead: 1, Live: 1 } },
  ],
  elements: { columns: [], beams: [], slabs: [], openings: [] },
})
