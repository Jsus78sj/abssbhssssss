import type { Project } from '../../types/model'
import type { AnalysisResults } from '../fem/types'
import { defaultDesignSettings, type DesignResults, type DesignSettings } from '../../types/design'
import { designAllSlabs } from './bs8110Slab'
import { designAllBeams } from './bs8110Beam'
import { designAllColumns } from './bs8110Column'

export * from './bs8110Common'
export * from './bs8110Slab'
export * from './bs8110Beam'
export * from './bs8110Column'

/** Run full BS 8110-97 concrete design for slabs, beams, and columns */
export function runBS8110Design(
  project: Project,
  results: AnalysisResults,
  settings: DesignSettings = defaultDesignSettings(),
): DesignResults {
  const ulsName = results.cases['ULS'] ? 'ULS' : results.caseOrder[0]
  const slsName = results.cases['SLS'] ? 'SLS' : ulsName
  const ulsCase = results.cases[ulsName]
  const slsCase = results.cases[slsName]

  const slabs = designAllSlabs(project, results, ulsCase, slsCase, settings)
  const beams = designAllBeams(project, results, ulsCase, slsCase, settings)
  const columns = designAllColumns(project, ulsCase, settings)

  const slabsFail = slabs.filter(s => s.status === 'FAIL').length
  const beamsFail = beams.filter(b => b.status === 'FAIL').length
  const colsFail = columns.filter(c => c.status === 'FAIL').length

  return {
    timestamp: Date.now(),
    ulsCase: ulsName,
    slsCase: slsName,
    settings,
    slabs,
    beams,
    columns,
    summary: {
      slabsPass: slabs.length - slabsFail,
      slabsFail,
      beamsPass: beams.length - beamsFail,
      beamsFail,
      colsPass: columns.length - colsFail,
      colsFail,
      allPass: slabsFail === 0 && beamsFail === 0 && colsFail === 0,
    },
  }
}
