import { create } from 'zustand'

export type Tool = 'select' | 'pan' | 'column' | 'beam' | 'beamQuick' | 'slabBay' | 'slabRect' | 'slabPoly' | 'opening' | 'divide' | 'delbay'
export type Dialog = 'shellLoad' | 'beamLoad' | null

export interface Defaults { slab: string; beam: string; column: string; offset: number; sdl: number; live: number }

interface Ui {
  tool: Tool; setTool: (t: Tool) => void
  selection: string[]; select: (ids: string[]) => void
  snap: boolean; showLoads: boolean; showFill: boolean
  toggle: (k: 'snap' | 'showLoads' | 'showFill') => void
  defaults: Defaults; setDefaults: (d: Partial<Defaults>) => void
  dialog: Dialog; setDialog: (d: Dialog) => void
  fitTick: number; fit: () => void
  zoomTick: { f: number; n: number }; zoomBy: (f: number) => void
  toast: { msg: string; n: number } | null; notify: (msg: string) => void
}

export const useUiStore = create<Ui>(set => ({
  tool: 'select', setTool: tool => set({ tool }),
  selection: [], select: selection => set({ selection }),
  snap: true, showLoads: true, showFill: true,
  toggle: k => set(s => ({ [k]: !s[k] } as any)),
  defaults: { slab: '', beam: '', column: '', offset: 0, sdl: 2, live: 2 },
  setDefaults: d => set(s => ({ defaults: { ...s.defaults, ...d } })),
  dialog: null, setDialog: dialog => set({ dialog }),
  fitTick: 0, fit: () => set(s => ({ fitTick: s.fitTick + 1 })),
  zoomTick: { f: 1, n: 0 }, zoomBy: f => set(s => ({ zoomTick: { f, n: s.zoomTick.n + 1 } })),
  toast: null, notify: msg => set(s => ({ toast: { msg, n: (s.toast?.n ?? 0) + 1 } })),
}))
