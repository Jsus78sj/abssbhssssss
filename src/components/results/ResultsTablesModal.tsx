import { useMemo, useState } from 'react'
import { useProjectStore } from '../../store/useProjectStore'
import { useUiStore } from '../../store/useUiStore'
import { useAnalysisStore } from '../../store/useAnalysisStore'
import { buildSlabSummaryRows, exportResultsToXlsx, exportTableToCsv, type CellVal } from '../../engine/export/xlsxExport'
import { woodArmerSigned } from '../../engine/fem/fieldUtils'
import { exportCalculationReportPdf } from '../../engine/export/pdfExport'

type TableKind = 'slabSum' | 'shells' | 'beams' | 'columns' | 'disp' | 'slabDes' | 'beamDes' | 'colDes'
const r2 = (n: number) => Number(n.toFixed(2))
const r3 = (n: number) => Number(n.toFixed(3))

export default function ResultsTablesModal() {
  const project = useProjectStore(s => s.project)
  const { selection, notify } = useUiStore()
  const an = useAnalysisStore()
  const [kind, setKind] = useState<TableKind>('slabSum')
  const [selectionOnly, setSelectionOnly] = useState(false)
  const [query, setQuery] = useState('')
  const [sortCol, setSortCol] = useState<number>(0)
  const [sortAsc, setSortAsc] = useState<boolean>(true)

  const activeCase = an.results?.cases[an.activeCase]
  const design = an.design
  const selSet = useMemo(() => new Set(selection), [selection])

  const { headers, rawRows } = useMemo((): { headers: string[]; rawRows: CellVal[][] } => {
    if (!an.results || !activeCase) return { headers: [], rawRows: [] }
    const filterSel = selectionOnly
    if (kind === 'slabSum') {
      const list = buildSlabSummaryRows(an.results, activeCase).filter(s => !filterSel || selSet.has(s.slabId))
      return {
        headers: ['البلاطة', 'القطاع', 'المساحة m²', 'M11+', 'M11−', 'M22+', 'M22−', 'VMax kN/m', 'Min Uz mm'],
        rawRows: list.map(s => [s.slabId, s.section, r2(s.area), r2(s.maxM11), r2(s.minM11), r2(s.maxM22), r2(s.minM22), r2(s.maxV), r2(s.minUz)]),
      }
    }
    if (kind === 'shells') {
      const list = activeCase.shells.filter(s => !filterSel || selSet.has(s.slabId))
      return {
        headers: ['عنصر', 'البلاطة', 'X', 'Y', 'M11', 'M22', 'M12', 'Mx*', 'My*', 'MMax', 'MMin', 'V13', 'V23', 'VMax'],
        rawRows: list.map(s => [s.elemId, s.slabId, r2(s.cx), r2(s.cy), r2(s.M11), r2(s.M22), r2(s.M12), r2(woodArmerSigned(s.M11, s.M12)), r2(woodArmerSigned(s.M22, s.M12)), r2(s.MMax), r2(s.MMin), r2(s.V13), r2(s.V23), r2(s.VMax)]),
      }
    }
    if (kind === 'beams') {
      const list = activeCase.beams.filter(b => !filterSel || selSet.has(b.beamId))
      return {
        headers: ['الكمرة', 'القطاع', 'الطول m', 'Max M3+ kN·m', 'Min M3− kN·m', 'Max |V2| kN', 'Max |T| kN·m'],
        rawRows: list.map(b => [b.beamId, b.section, r2(b.length), r2(b.maxM3), r2(b.minM3), r2(b.maxV2), r2(b.maxT)]),
      }
    }
    if (kind === 'columns') {
      const list = activeCase.columns.filter(c => !filterSel || selSet.has(c.columnId))
      return {
        headers: ['العمود', 'القطاع', 'X', 'Y', 'Fz (kN)', 'Mx (kN·m)', 'My (kN·m)'],
        rawRows: list.map(c => [c.columnId, c.section, r2(c.x), r2(c.y), r2(c.Fz), r2(c.Mx), r2(c.My)]),
      }
    }
    if (kind === 'slabDes' && design) {
      const list = design.slabs.filter(s => !filterSel || selSet.has(s.slabId))
      return {
        headers: ['البلاطة', 'h mm', 'النوع', 'سفلي B1 (X)', 'سفلي B2 (Y)', 'علوي T1 (X)', 'علوي T2 (Y)', 'قص v/vc', 'L/d فعلي/مسموح', 'الحالة'],
        rawRows: list.map(s => [
          s.slabId, s.hMM, s.supportKind, s.botX.notation, s.botY.notation, s.topX.notation, s.topY.notation,
          `${r2(s.vMPa)}/${r2(s.vcMPa)}`, `${r2(s.actualLd)}/${r2(s.allowLd)}`, s.status,
        ]),
      }
    }
    if (kind === 'beamDes' && design) {
      const list = design.beams.filter(b => !filterSel || selSet.has(b.beamId))
      return {
        headers: ['الكمرة', 'القطاع', 'M3+ kN·m', 'سفلي Bot', 'M3− kN·m', 'علوي Top', 'V2 kN', 'كانات القص', 'الحالة'],
        rawRows: list.map(b => [
          b.beamId, b.section, r2(b.bottom.momentKNm), b.bottom.notation, r2(b.top.momentKNm), b.top.notation,
          r2(b.vEdKN), b.linkNotation, b.status,
        ]),
      }
    }
    if (kind === 'colDes' && design) {
      const list = design.columns.filter(c => !filterSel || selSet.has(c.columnId))
      return {
        headers: ['العمود', 'القطاع', 'N (ULS) kN', 'Ncap kN', 'الاستغلال %', 'التسليح المقترح', 'Asc,prov mm²', 'الحالة'],
        rawRows: list.map(c => [
          c.columnId, c.section, r2(c.nEdKN), r2(c.nCapKN), r2(c.utilization * 100), c.notation, Math.round(c.ascProvMM2), c.status,
        ]),
      }
    }
    return {
      headers: ['العقدة', 'X (m)', 'Y (m)', 'Uz (mm)'],
      rawRows: an.results.mesh.nodes.map(nd => [nd.id, r2(nd.x), r2(nd.y), r3(activeCase.nodalW[nd.id])]),
    }
  }, [an.results, activeCase, design, kind, selectionOnly, selSet])

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = q ? rawRows.filter(r => r.some(v => String(v ?? '').toLowerCase().includes(q))) : [...rawRows]
    base.sort((a, b) => {
      const va = a[sortCol], vb = b[sortCol]
      const cmp =
        typeof va === 'number' && typeof vb === 'number'
          ? va - vb
          : String(va ?? '').localeCompare(String(vb ?? ''), undefined, { numeric: true })
      return sortAsc ? cmp : -cmp
    })
    return base
  }, [rawRows, query, sortCol, sortAsc])

  if (!an.tablesOpen || !an.results || !activeCase) return null

  const onHeaderClick = (idx: number) => {
    if (sortCol === idx) setSortAsc(a => !a)
    else { setSortCol(idx); setSortAsc(true) }
  }

  const totalFz = kind === 'columns' ? filteredRows.reduce((s, r) => s + (Number(r[4]) || 0), 0) : 0
  const isDesTab = kind === 'slabDes' || kind === 'beamDes' || kind === 'colDes'

  return (
    <div className="modal" onClick={() => an.setTablesOpen(false)}>
      <div className="sheet sheet-xl" role="dialog" aria-label="جداول نتائج التحليل والتصميم" onClick={e => e.stopPropagation()}>
        <div className="wh">
          <span>📋 جداول النتائج وتصميم BS 8110 (Ctrl+T) — {activeCase.name}</span>
          <button className="btn" onClick={() => an.setTablesOpen(false)} aria-label="إغلاق">×</button>
        </div>

        <div className="tabs">
          {([
            ['slabSum', 'ملخص البلاطات'],
            ['slabDes', 'تسليح البلاطات'],
            ['beamDes', 'تسليح الكمرات'],
            ['colDes', 'فحص الأعمدة'],
            ['beams', 'قوى الكمرات'],
            ['columns', 'ردود الأفعال'],
            ['shells', 'عناصر البلاطات'],
            ['disp', 'الترخيم (Uz)'],
          ] as [TableKind, string][]).map(([k, lbl]) => (
            <button key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setSortCol(0); setSortAsc(true) }}>{lbl}</button>
          ))}
        </div>

        <div className="bar" style={{ marginBottom: 8 }}>
          {!isDesTab && (
            <select style={{ width: 'auto' }} value={an.activeCase} onChange={e => an.setActiveCase(e.target.value)} aria-label="حالة التحميل">
              {an.results.caseOrder.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          )}
          <input
            style={{ width: 170 }}
            placeholder="بحث (مثلاً S15, B1, C3)..."
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              style={{ width: 'auto' }}
              checked={selectionOnly}
              onChange={e => setSelectionOnly(e.target.checked)}
            />
            <span>Selection Only ({selection.length} محدد)</span>
          </label>
          <span style={{ marginInlineStart: 'auto', display: 'flex', gap: 6 }}>
            <button
              className="btn sm"
              onClick={() => {
                exportTableToCsv(`${project.name || 'etabs'}_${activeCase.name}_${kind}.csv`, headers, filteredRows)
                notify('تم تصدير الجدول الحالي بصيغة CSV')
              }}
            >
              تصدير CSV
            </button>
            <button
              className="btn p sm"
              onClick={() => {
                exportResultsToXlsx(project, an.results!, an.activeCase, selectionOnly ? selSet : undefined, design)
                notify('تم تصدير جميع جداول التحليل والتصميم إلى Excel (.xlsx)')
              }}
            >
              ⬇ تصدير Excel (.xlsx)
            </button>
            <button
              className="btn sm"
              onClick={() => {
                exportCalculationReportPdf(project, an.results!, design, an.activeCase)
                notify('تم توليد التقرير الحسابي PDF')
              }}
            >
              📄 تقرير PDF
            </button>
          </span>
        </div>

        {selectionOnly && !selection.length && (
          <p style={{ color: 'var(--bad)', margin: '4px 0 8px', fontSize: 12.5 }}>
            خيار Selection Only مفعّل ولا يوجد أي عنصر محدد حالياً — أزل علامة الصح لعرض جميع النتائج.
          </p>
        )}

        <div className="tbl-box">
          <table>
            <thead>
              <tr>
                {headers.map((h, i) => (
                  <th key={h} style={{ cursor: 'pointer', userSelect: 'none' }} onClick={() => onHeaderClick(i)}>
                    {h} {sortCol === i ? (sortAsc ? '▲' : '▼') : ''}
                  </th>
                ))}
                {(kind === 'beams' || isDesTab) && <th>تفاصيل</th>}
              </tr>
            </thead>
            <tbody>
              {filteredRows.slice(0, 600).map((row, ri) => (
                <tr key={ri}>
                  {row.map((v, ci) => <td key={ci}>{ci === 0 ? <b>{v}</b> : v}</td>)}
                  {kind === 'beams' && (
                    <td>
                      <button className="btn sm" onClick={() => { an.setTablesOpen(false); an.inspectBeam(String(row[0])) }}>
                        📊 M3/V2
                      </button>
                    </td>
                  )}
                  {isDesTab && (
                    <td>
                      <button
                        className="btn sm"
                        onClick={() => {
                          an.setTablesOpen(false)
                          an.inspectDesign({
                            kind: kind === 'slabDes' ? 'slab' : kind === 'beamDes' ? 'beam' : 'column',
                            id: String(row[0]),
                          })
                        }}
                      >
                        📝 خطوات
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {!filteredRows.length && (
                <tr><td colSpan={headers.length + (kind === 'beams' || isDesTab ? 1 : 0)} className="mut" style={{ textAlign: 'center', padding: 14 }}>لا توجد صفوف مطابقة.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="status" style={{ justifyContent: 'space-between', marginTop: 6 }}>
          <span className="mut">
            عدد الصفوف: <b>{filteredRows.length}</b>{filteredRows.length > 600 && ' (تُعرض أول 600 صف في المعاينة، ويُصدَّر الكل في Excel/CSV)'}
          </span>
          {kind === 'columns' && (
            <span>
              ΣFz = <b>{r2(totalFz)} kN</b> · ΣP = <b>{r2(activeCase.equilibrium.appliedKN)} kN</b> · الخطأ: <b>{r3(activeCase.equilibrium.errorPercent)}%</b>
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
