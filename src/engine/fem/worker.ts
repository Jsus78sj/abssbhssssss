import { runAnalysis } from './solver'
import type { WorkerRequest, WorkerResponse } from './types'

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  if (e.data.type !== 'run') return
  try {
    const results = runAnalysis(e.data.project, e.data.meshSize, progress => {
      const msg: WorkerResponse = { type: 'progress', progress }
      self.postMessage(msg)
    })
    const done: WorkerResponse = { type: 'done', results }
    self.postMessage(done)
  } catch (err) {
    const msg: WorkerResponse = {
      type: 'error',
      message: err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء التحليل الإنشائي',
    }
    self.postMessage(msg)
  }
}
