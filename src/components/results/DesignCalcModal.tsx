import { useAnalysisStore } from '../../store/useAnalysisStore'
import type { CalcStep, DesignStatus } from '../../types/design'

const badgeClass = (s?: DesignStatus) => (s === 'FAIL' ? 'bdg bad' : s === 'WARN' ? 'bdg warn' : 'bdg ok')
const badgeText = (s?: DesignStatus) => (s === 'FAIL' ? 'FAIL / O/S' : s === 'WARN' ? 'WARN' : 'PASS')

function StepList({ steps, warnings }: { steps: CalcStep[]; warnings: string[] }) {
  return (
    <>
      {warnings.length > 0 && (
        <div className="warn-box">
          <b>⚠ تنبيهات التصميم (BS 8110-97):</b>
          <ul>
            {warnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </div>
      )}
      <div className="calc-steps">
        {steps.map((st, idx) => (
          <div key={idx} className={'calc-card' + (st.status === 'FAIL' ? ' bad' : st.status === 'WARN' ? ' warn' : '')}>
            <div className="calc-hd">
              <b>{st.title}</b>
              {st.status && <span className={badgeClass(st.status)}>{badgeText(st.status)}</span>}
            </div>
            <div className="calc-eq">{st.formula}</div>
            <div className="calc-sub">{st.substitution}</div>
            <div className="calc-res">➔ {st.result}</div>
          </div>
        ))}
      </div>
    </>
  )
}

export default function DesignCalcModal() {
  const an = useAnalysisStore()
  const target = an.inspectedDesign
  const design = an.design
  if (!target || !design) return null

  const slab = target.kind === 'slab' ? design.slabs.find(s => s.slabId === target.id) : null
  const beam = target.kind === 'beam' ? design.beams.find(b => b.beamId === target.id) : null
  const col = target.kind === 'column' ? design.columns.find(c => c.columnId === target.id) : null
  if (!slab && !beam && !col) return null

  const title = slab
    ? `📝 خطوات تصميم البلاطة ${slab.slabId} (${slab.section} · h=${slab.hMM} mm · ${slab.supportKind})`
    : beam
      ? `📝 خطوات تصميم الكمرة ${beam.beamId} (${beam.section} · ${beam.bMM}×${beam.hMM} mm)`
      : `📝 خطوات فحص العمود ${col!.columnId} (${col!.section} · ${col!.bMM}×${col!.hMM} mm)`

  const status: DesignStatus = slab ? slab.status : beam ? beam.status : col!.status

  return (
    <div className="modal" onClick={() => an.inspectDesign(null)}>
      <div className="sheet sheet-lg" role="dialog" aria-label={title} onClick={e => e.stopPropagation()}>
        <div className="wh">
          <span>{title}</span>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <span className={badgeClass(status)}>{badgeText(status)}</span>
            <button className="btn" onClick={() => an.inspectDesign(null)} aria-label="إغلاق">×</button>
          </span>
        </div>

        <div className="bar" style={{ marginBottom: 8 }}>
          <label className="db">
            <span>تغيير العنصر</span>
            <select
              value={target.id}
              onChange={e => an.inspectDesign({ kind: target.kind, id: e.target.value })}
            >
              {target.kind === 'slab' && design.slabs.map(s => <option key={s.slabId} value={s.slabId}>{s.slabId} ({s.status})</option>)}
              {target.kind === 'beam' && design.beams.map(b => <option key={b.beamId} value={b.beamId}>{b.beamId} ({b.status})</option>)}
              {target.kind === 'column' && design.columns.map(c => <option key={c.columnId} value={c.columnId}>{c.columnId} ({c.status})</option>)}
            </select>
          </label>
          <span className="mut" style={{ marginInlineStart: 'auto' }}>
            الكود: <b>BS 8110-97</b> · تراكيب: <b>{design.ulsCase} / {design.slsCase}</b>
          </span>
        </div>

        {slab && (
          <>
            <table>
              <thead>
                <tr><th>الطبقة</th><th>M* kN·m/m</th><th>d mm</th><th>K</th><th>z mm</th><th>As,req mm²/m</th><th>التسليح المقترح</th><th>As,prov</th></tr>
              </thead>
              <tbody>
                {[slab.botX, slab.botY, slab.topX, slab.topY].map(ly => (
                  <tr key={ly.label}>
                    <td><b>{ly.label}</b></td>
                    <td>{ly.momentKNm.toFixed(2)}</td>
                    <td>{ly.dMM.toFixed(1)}</td>
                    <td style={{ color: ly.overReinforced ? 'var(--bad)' : undefined, fontWeight: ly.overReinforced ? 700 : 400 }}>{ly.K.toFixed(4)}</td>
                    <td>{ly.zMM.toFixed(1)}</td>
                    <td>{ly.asReqMM2.toFixed(0)}</td>
                    <td><b>{ly.notation}</b></td>
                    <td>{ly.asProvMM2.toFixed(0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <StepList steps={slab.steps} warnings={slab.warnings} />
          </>
        )}

        {beam && (
          <>
            <table>
              <thead>
                <tr><th>المنطقة</th><th>M kN·m</th><th>K</th><th>النوع</th><th>As,req mm²</th><th>As' mm²</th><th>التسليح المقترح</th><th>As,prov</th></tr>
              </thead>
              <tbody>
                {[beam.bottom, beam.top].map(z => (
                  <tr key={z.label}>
                    <td><b>{z.label}</b></td>
                    <td>{z.momentKNm.toFixed(2)}</td>
                    <td>{z.K.toFixed(4)}</td>
                    <td>{z.doubly ? 'مزدوج' : 'مفرد'}</td>
                    <td>{z.asGovMM2.toFixed(0)}</td>
                    <td>{z.asCompReqMM2.toFixed(0)}</td>
                    <td><b>{z.notation}</b></td>
                    <td>{z.asProvMM2.toFixed(0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="kv"><span>كانات القص (V = {beam.vEdKN.toFixed(1)} kN)</span><b>{beam.linkNotation} (v = {beam.vMPa.toFixed(2)} / vc = {beam.vcMPa.toFixed(2)} MPa)</b></div>
            <StepList steps={beam.steps} warnings={beam.warnings} />
          </>
        )}

        {col && (
          <>
            <div className="kv"><span>الحمل المحوري المصعّد N (ULS)</span><b>{col.nEdKN.toFixed(2)} kN</b></div>
            <div className="kv"><span>مقاومة القطاع Ncap</span><b>{col.nCapKN.toFixed(2)} kN</b></div>
            <div className="kv"><span>نسبة الاستغلال (Utilization Ratio)</span><b style={{ color: col.status === 'FAIL' ? 'var(--bad)' : 'var(--ac)' }}>{(col.utilization * 100).toFixed(1)} %</b></div>
            <div className="kv"><span>التسليح المقترح</span><b>{col.notation} ({col.ascProvMM2.toFixed(0)} mm²)</b></div>
            <StepList steps={col.steps} warnings={col.warnings} />
          </>
        )}
      </div>
    </div>
  )
}
