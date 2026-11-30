import { create } from 'zustand'
import { useProjectStore } from './useProjectStore'
import { useUiStore } from './useUiStore'
import { cancelAnalysisWorker, runAnalysisAsync } from '../engine/fem/runWorker'
import { runBS8110Design } from '../engine/design'
import { defaultDesignSettings, type DesignResults, type DesignSettings } from '../types/design'
import type { AnalysisProgress, AnalysisResults, BeamOverlay, OverlayField, ViewMode } from '../engine/fem/types'

export type DesignInspectTarget = { kind: 'slab' | 'beam' | 'column'; id: string } | null
export type DesignFaceMode = 'both' | 'bot' | 'top'

interface AnalysisState {
  status: 'idle' | 'running' | 'done' | 'error'
  progress: AnalysisProgress | null
  error: string | null
  meshSize: number
  locked: boolean
  showMesh: boolean
  overlay: OverlayField
  beamOverlay: BeamOverlay
  showBeamValues: boolean
  showReactions: boolean
  viewMode: ViewMode
  deformScale: number
  wireShadow: boolean
  extrude3d: boolean
  animate3d: boolean
  tablesOpen: boolean
  inspectedBeamId: string | null
  activeCase: string
  results: AnalysisResults | null

  // Phase 5: BS 8110-97 Concrete Design
  designSettings: DesignSettings
  design: DesignResults | null
  showDesign: boolean
  designFace: DesignFaceMode
  inspectedDesign: DesignInspectTarget

  setMeshSize: (v: number) => void
  setShowMesh: (v: boolean) => void
  toggleMesh: () => void
  setOverlay: (o: OverlayField) => void
  setBeamOverlay: (b: BeamOverlay) => void
  toggleBeamValues: () => void
  toggleReactions: () => void
  setViewMode: (m: ViewMode) => void
  setDeformScale: (s: number) => void
  toggleWireShadow: () => void
  toggleExtrude3d: () => void
  toggleAnimate3d: () => void
  setTablesOpen: (v: boolean) => void
  inspectBeam: (id: string | null) => void
  setActiveCase: (name: string) => void

  setShowDesign: (v: boolean) => void
  toggleDesign: () => void
  setDesignFace: (f: DesignFaceMode) => void
  updateDesignSettings: (patch: Partial<DesignSettings>) => void
  runDesign: () => void
  inspectDesign: (target: DesignInspectTarget) => void

  run: () => Promise<void>
  cancel: () => void
  unlock: () => void
}

export const useAnalysisStore = create<AnalysisState>((set, get) => ({
  status: 'idle',
  progress: null,
  error: null,
  meshSize: 0.5,
  locked: false,
  showMesh: false,
  overlay: 'none',
  beamOverlay: 'none',
  showBeamValues: true,
  showReactions: false,
  viewMode: '2d',
  deformScale: 120,
  wireShadow: true,
  extrude3d: true,
  animate3d: false,
  tablesOpen: false,
  inspectedBeamId: null,
  activeCase: 'ULS',
  results: null,

  designSettings: defaultDesignSettings(),
  design: null,
  showDesign: false,
  designFace: 'both',
  inspectedDesign: null,

  setMeshSize: meshSize => set({ meshSize: Math.max(0.2, Math.min(2.0, meshSize)) }),
  setShowMesh: showMesh => set({ showMesh }),
  toggleMesh: () => set(s => ({ showMesh: !s.showMesh })),
  setOverlay: overlay => set(s => {
    if (!s.results || overlay === 'none') return { overlay }
    let activeCase = s.activeCase
    if (overlay === 'Uz' && s.results.cases['SLS'] && (activeCase === 'ULS' || s.overlay !== 'Uz')) {
      activeCase = 'SLS'
    } else if (overlay !== 'Uz' && s.overlay === 'Uz' && s.results.cases['ULS'] && activeCase === 'SLS') {
      activeCase = 'ULS'
    }
    return { overlay, activeCase, showDesign: false }
  }),
  setBeamOverlay: beamOverlay => set(s => {
    if (!s.results || beamOverlay === 'none') return { beamOverlay }
    const activeCase = s.activeCase === 'SLS' && s.results.cases['ULS'] && s.overlay !== 'Uz' ? 'ULS' : s.activeCase
    return { beamOverlay, activeCase }
  }),
  toggleBeamValues: () => set(s => ({ showBeamValues: !s.showBeamValues })),
  toggleReactions: () => set(s => ({ showReactions: !s.showReactions })),
  setViewMode: viewMode => set({ viewMode }),
  setDeformScale: deformScale => set({ deformScale: Math.max(0, Math.min(1000, deformScale)) }),
  toggleWireShadow: () => set(s => ({ wireShadow: !s.wireShadow })),
  toggleExtrude3d: () => set(s => ({ extrude3d: !s.extrude3d })),
  toggleAnimate3d: () => set(s => ({ animate3d: !s.animate3d })),
  setTablesOpen: tablesOpen => set({ tablesOpen }),
  inspectBeam: inspectedBeamId => set({ inspectedBeamId }),
  setActiveCase: activeCase => set({ activeCase }),

  setShowDesign: showDesign => set(s => ({
    showDesign,
    ...(showDesign ? { viewMode: s.viewMode === '3d' ? '2d' : s.viewMode } : {}),
  })),
  toggleDesign: () => {
    const s = get()
    if (!s.results) return
    const next = !s.showDesign
    const design = s.design ?? runBS8110Design(useProjectStore.getState().project, s.results, s.designSettings)
    set({
      design,
      showDesign: next,
      ...(next && s.viewMode === '3d' ? { viewMode: '2d' as ViewMode } : {}),
    })
  },
  setDesignFace: designFace => set({ designFace }),
  updateDesignSettings: patch => set(s => {
    const nextSettings = { ...s.designSettings, ...patch }
    const design = s.results
      ? runBS8110Design(useProjectStore.getState().project, s.results, nextSettings)
      : s.design
    return { designSettings: nextSettings, design }
  }),
  runDesign: () => {
    const s = get()
    if (!s.results) {
      useUiStore.getState().notify('شغّل التحليل الإنشائي (Run Analysis) أولاً قبل التصميم')
      return
    }
    const design = runBS8110Design(useProjectStore.getState().project, s.results, s.designSettings)
    set({ design, showDesign: true, viewMode: s.viewMode === '3d' ? '2d' : s.viewMode })
    const { slabsFail, beamsFail, colsFail } = design.summary
    const totalFail = slabsFail + beamsFail + colsFail
    useUiStore.getState().notify(
      totalFail === 0
        ? `اكتمل تصميم BS 8110-97 — جميع العناصر آمنة (${design.slabs.length} بلاطة · ${design.beams.length} كمرة · ${design.columns.length} عمود)`
        : `اكتمل التصميم مع ${totalFail} تحذير/فشل (${slabsFail} بلاطة · ${beamsFail} كمرة · ${colsFail} عمود) — راجع العناصر الحمراء`,
    )
  },
  inspectDesign: inspectedDesign => set({ inspectedDesign }),

  run: async () => {
    const project = useProjectStore.getState().project
    const { meshSize, designSettings } = get()
    set({ status: 'running', error: null, progress: { stage: 'mesh', label: 'بدء التحليل...', pct: 5 } })
    try {
      const results = await runAnalysisAsync(project, meshSize, progress => set({ progress }))
      const defaultCase = results.cases['ULS'] ? 'ULS' : results.caseOrder[0] ?? 'Dead'
      const slsOrDef = results.cases['SLS'] ?? results.cases[defaultCase]
      const maxAbsW = Math.max(Math.abs(slsOrDef.summary.minUzMM), 0.1)
      const autoScale = Math.max(10, Math.min(500, Math.round(900 / maxAbsW)))
      const design = runBS8110Design(project, results, designSettings)
      set({
        status: 'done',
        progress: null,
        results,
        design,
        locked: true,
        showMesh: true,
        overlay: 'M11',
        activeCase: defaultCase,
        deformScale: autoScale,
      })
      useUiStore.getState().notify(
        `اكتمل التحليل والتصميم في ${results.solveMs} ms (${results.stats.nodes} عقدة · خطأ الاتزان ${results.cases[defaultCase].equilibrium.errorPercent.toFixed(3)}%)`,
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'فشل التحليل'
      set({ status: 'error', progress: null, error: msg })
      useUiStore.getState().notify(msg)
    }
  },

  cancel: () => {
    cancelAnalysisWorker()
    set({ status: 'idle', progress: null })
  },

  unlock: () => {
    cancelAnalysisWorker()
    set({
      status: 'idle',
      locked: false,
      results: null,
      design: null,
      showDesign: false,
      inspectedDesign: null,
      overlay: 'none',
      beamOverlay: 'none',
      showReactions: false,
      animate3d: false,
      tablesOpen: false,
      inspectedBeamId: null,
      progress: null,
      error: null,
    })
    useUiStore.getState().notify('تم فك قفل النموذج — يمكنك التعديل الآن')
  },
}))

useProjectStore.subscribe(() => {
  const st = useAnalysisStore.getState()
  if (st.results && !st.locked) {
    useAnalysisStore.setState({ status: 'idle', results: null, design: null, showDesign: false, overlay: 'none', beamOverlay: 'none' })
  }
})
