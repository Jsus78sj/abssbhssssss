import { create } from 'zustand'
import { produce } from 'immer'
import { Project, defaultProject } from '../types/model'
import { scheduleAutosave } from '../utils/projectDb'

const KEY = 'ebw-project'
const init = (): Project => {
  try { const t = localStorage.getItem(KEY); if (t) return { ...defaultProject(), ...JSON.parse(t) } } catch { /* ignore */ }
  return defaultProject()
}

interface State {
  project: Project
  past: Project[]
  future: Project[]
  last: { key: string; t: number } | null
  /** key: edits with the same key within 800 ms share one undo step; null = do not record */
  update: (fn: (d: Project) => void, key?: string | null) => void
  undo: () => void
  redo: () => void
  replace: (p: Project) => void
}

export const useProjectStore = create<State>((set, get) => ({
  project: init(), past: [], future: [], last: null,
  update: (fn, key = '') => set(s => {
    const next = produce(s.project, fn)
    if (key === null) return { project: next }
    const now = Date.now()
    const merge = key !== '' && s.last?.key === key && now - s.last.t < 800
    return { project: next, past: merge ? s.past : [...s.past.slice(-59), s.project], future: [], last: { key, t: now } }
  }),
  undo: () => set(s => s.past.length
    ? { project: s.past[s.past.length - 1], past: s.past.slice(0, -1), future: [s.project, ...s.future], last: null } : s),
  redo: () => set(s => s.future.length
    ? { project: s.future[0], past: [...s.past, s.project], future: s.future.slice(1), last: null } : s),
  replace: p => get().update(d => { Object.assign(d, p) }),
}))

useProjectStore.subscribe(s => {
  try { localStorage.setItem(KEY, JSON.stringify(s.project)) } catch { /* ignore */ }
  scheduleAutosave(s.project)
})
