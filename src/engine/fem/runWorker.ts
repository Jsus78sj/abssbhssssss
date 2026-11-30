import type { Project } from '../../types/model'
import { runAnalysis } from './solver'
import type { AnalysisProgress, AnalysisResults, WorkerResponse } from './types'

let activeWorker: Worker | null = null

export function cancelAnalysisWorker(): void {
  if (activeWorker) {
    activeWorker.terminate()
    activeWorker = null
  }
}

export function runAnalysisAsync(
  project: Project,
  meshSize: number,
  onProgress?: (p: AnalysisProgress) => void,
): Promise<AnalysisResults> {
  cancelAnalysisWorker()
  return new Promise((resolve, reject) => {
    try {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      activeWorker = w
      w.onmessage = (e: MessageEvent<WorkerResponse>) => {
        const d = e.data
        if (d.type === 'progress') onProgress?.(d.progress)
        else if (d.type === 'done') {
          activeWorker = null
          w.terminate()
          resolve(d.results)
        } else if (d.type === 'error') {
          activeWorker = null
          w.terminate()
          reject(new Error(d.message))
        }
      }
      w.onerror = () => {
        activeWorker = null
        w.terminate()
        try {
          resolve(runAnalysis(project, meshSize, onProgress))
        } catch (err) {
          reject(err)
        }
      }
      w.postMessage({ type: 'run', project, meshSize })
    } catch {
      try {
        resolve(runAnalysis(project, meshSize, onProgress))
      } catch (err) {
        reject(err)
      }
    }
  })
}
