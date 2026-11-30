import type { Project } from '../types/model'

export interface SavedProjectRecord {
  id: string
  name: string
  updatedAt: number
  slabs: number
  beams: number
  columns: number
  project: Project
}

const DB_NAME = 'etabs-web-bs8110-db'
const STORE_NAME = 'projects'
const DB_VERSION = 1
const LS_FALLBACK_KEY = 'ebw-saved-projects-v1'
export const AUTOSAVE_ID = '__autosave__'

function openDb(): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    if (typeof indexedDB === 'undefined') return resolve(null)
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

function readFallback(): SavedProjectRecord[] {
  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY)
    return raw ? (JSON.parse(raw) as SavedProjectRecord[]) : []
  } catch {
    return []
  }
}

function writeFallback(list: SavedProjectRecord[]): void {
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(list))
  } catch {
    /* ignore quota errors */
  }
}

function makeRecord(id: string, project: Project, customName?: string): SavedProjectRecord {
  return {
    id,
    name: customName || project.name || 'مشروع بدون اسم',
    updatedAt: Date.now(),
    slabs: project.elements.slabs.length,
    beams: project.elements.beams.length,
    columns: project.elements.columns.length,
    project: structuredClone(project),
  }
}

export async function listSavedProjects(): Promise<SavedProjectRecord[]> {
  const db = await openDb()
  if (!db) {
    return readFallback().sort((a, b) => b.updatedAt - a.updatedAt)
  }
  return new Promise(resolve => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const req = tx.objectStore(STORE_NAME).getAll()
    req.onsuccess = () => {
      const items = (req.result as SavedProjectRecord[]) ?? []
      items.sort((a, b) => b.updatedAt - a.updatedAt)
      resolve(items)
    }
    req.onerror = () => resolve(readFallback())
  })
}

export async function saveProjectToDb(project: Project, id?: string, customName?: string): Promise<SavedProjectRecord> {
  const recId = id || `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  const rec = makeRecord(recId, project, customName)
  const db = await openDb()
  if (!db) {
    const list = readFallback().filter(x => x.id !== recId)
    list.unshift(rec)
    writeFallback(list)
    return rec
  }
  return new Promise(resolve => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(rec)
    tx.oncomplete = () => resolve(rec)
    tx.onerror = () => resolve(rec)
  })
}

export async function deleteProjectFromDb(id: string): Promise<void> {
  const db = await openDb()
  if (!db) {
    writeFallback(readFallback().filter(x => x.id !== id))
    return
  }
  return new Promise(resolve => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).delete(id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => resolve()
  })
}

let autoTimer: ReturnType<typeof setTimeout> | null = null
export function scheduleAutosave(project: Project): void {
  if (autoTimer) clearTimeout(autoTimer)
  autoTimer = setTimeout(() => {
    void saveProjectToDb(project, AUTOSAVE_ID, `${project.name || 'المشروع الحالي'} (حفظ تلقائي)`)
  }, 900)
}
