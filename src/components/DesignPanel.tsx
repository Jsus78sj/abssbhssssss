import { useState } from 'react'
import { useAnalysisStore } from '../store/useAnalysisStore'
import type { DesignStatus } from '../types/design'
import { Num } from './Editors'

const badgeClass = (s: DesignStatus) => (s === 'FAIL' ? 'bdg bad' : s === 'WARN' ? 'bdg warn' : 'bdg ok')
const badgeText = (s: DesignStatus) => (s === 'FAIL' ? 'FAIL / O/S' : s === 'WARN' ? 'WARN' : 'PASS')

export default function DesignPanel() {
  const st = useAnalysisStore()
  const [sub, setSub] = useState<'slabs' | 'beams' | 'columns'>('slabs')
  const ds = st.designSettings
  const design = st.design

  const toggleSlabDia = (dia: number) => {
    const has = ds.slabDias.includes(dia)
    const next = has ? ds.slabDias.filter(d => d !== dia) : [...ds.slabDias, dia].sort((a, b) => a - b)
    if (next.length) st.updateDesignSettings({ slabDias: next })
  }

  return (
    <div>
      <h3>إعدادات تصميم BS 8110-97</h3>
      <div className="quick-grp">
        <span className="mut">أقطار تسليح البلاطات المفضلة (mm):</span>
        <div className="row" style={{ marginTop: 4 }}>
          {[8, 10, 12, 16, 20].map(d => (
            <button
              key={d}
              className={'btn sm' + (ds.slabDias.includes(d) ? ' p' : '')}
              onClick={() => toggleSlabDia(d)}
            >
              T{d}
            </button>
          ))}
        </div>
      </div>

      <div className="f" style={{ marginTop: 8 }}>
        <label>غطاء الكمرات (mm)</label>
        <Num v={ds.beamCover} on={v => st.updateDesignSettings({ beamCover: Math.max(15, Math.min(75, v)) })} />
      </div>
      <div className="f">
        <label>قطر الكانات</label>
        <select value={ds.linkDia} onChange={e => st.updateDesignSettings({ linkDia: parseInt(e.target.value, 10) })}>
          <option value={8}>T8 (fyv = 460 MPa)</option>
          <option value={10}>T10 (fyv = 460 MPa)</option>
        </select>
      </div>
      <div className="f">
        <label>تسليح العمود المبدئي %</label>
        <Num v={ds.colRhoPct} on={v => st.updateDesignSettings({ colRhoPct: Math.max(0.4, Math.min(6, v)) })} />
      </div>
      <div className="f">
        <label>معامل الترخيم الطويل αcr</label>
        <Num v={ds.longTermFactor} on={v => st.updateDesignSettings({ longTermFactor: Math.max(1, Math.min(4, v)) })} />
      </div>

      {!st.results ? (
        <p className="mut" style={{ marginTop: 10 }}>
          شغّل التحليل الإنشائي (<b>Run Analysis</b>) أولاً لتوليد تسليح البلاطات والكمرات وفحص الأعمدة تلقائياً.
        </p>
      ) : (
        <>
          <div className="row" style={{ marginTop: 8 }}>
            <button
              className={'btn p sm'}
              onClick={() => st.runDesign()}
              title="إعادة حساب التصميم وإظهار طبقة التسليح على المسقط"
            >
              🧱 عرض التسليح على المسقط
            </button>
            <button
              className={'btn sm' + (st.showDesign ? ' p' : '')}
              onClick={() => st.toggleDesign()}
            >
              {st.showDesign ? 'إخفاء طبقة التسليح' : 'تفعيل طبقة التسليح'}
            </button>
          </div>

          {st.showDesign && (
            <div className="row" style={{ marginTop: 6 }}>
              {([['both', 'علوي + سفلي'], ['bot', 'سفلي B1/B2'], ['top', 'علوي T1/T2']] as const).map(([m, lbl]) => (
                <button key={m} className={'btn sm' + (st.designFace === m ? ' p' : '')} onClick={() => st.setDesignFace(m)}>
                  {lbl}
                </button>
              ))}
            </div>
          )}

          {design && (
            <>
              <h3>ملخص الأمان ({design.ulsCase} / {design.slsCase})</h3>
              <div className="kv">
                <span>البلاطات</span>
                <span>
                  <b style={{ color: 'var(--ac)' }}>{design.summary.slabsPass} PASS</b>
                  {design.summary.slabsFail > 0 && <> · <b style={{ color: 'var(--bad)' }}>{design.summary.slabsFail} FAIL</b></>}
                </span>
              </div>
              <div className="kv">
                <span>الكمرات</span>
                <span>
                  <b style={{ color: 'var(--ac)' }}>{design.summary.beamsPass} PASS</b>
                  {design.summary.beamsFail > 0 && <> · <b style={{ color: 'var(--bad)' }}>{design.summary.beamsFail} FAIL</b></>}
                </span>
              </div>
              <div className="kv">
                <span>الأعمدة</span>
                <span>
                  <b style={{ color: 'var(--ac)' }}>{design.summary.colsPass} PASS</b>
                  {design.summary.colsFail > 0 && <> · <b style={{ color: 'var(--bad)' }}>{design.summary.colsFail} FAIL</b></>}
                </span>
              </div>

              <div className="tabs" style={{ marginTop: 10 }}>
                <button className={sub === 'slabs' ? 'on' : ''} onClick={() => setSub('slabs')}>بلاطات ({design.slabs.length})</button>
                <button className={sub === 'beams' ? 'on' : ''} onClick={() => setSub('beams')}>كمرات ({design.beams.length})</button>
                <button className={sub === 'columns' ? 'on' : ''} onClick={() => setSub('columns')}>أعمدة ({design.columns.length})</button>
              </div>

              <div style={{ maxHeight: 280, overflow: 'auto' }}>
                {sub === 'slabs' && (
                  <table>
                    <thead><tr><th>البلاطة</th><th>B1 / B2</th><th>T1 / T2</th><th>الحالة</th><th /></tr></thead>
                    <tbody>
                      {design.slabs.map(s => (
                        <tr key={s.slabId}>
                          <td><b>{s.slabId}</b></td>
                          <td style={{ fontSize: 11.5 }}>{s.botX.notation} / {s.botY.notation}</td>
                          <td style={{ fontSize: 11.5 }}>{s.topX.notation} / {s.topY.notation}</td>
                          <td><span className={badgeClass(s.status)}>{badgeText(s.status)}</span></td>
                          <td>
                            <button className="btn sm" onClick={() => st.inspectDesign({ kind: 'slab', id: s.slabId })} title="خطوات الحساب التفصيلية">
                              📝
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {sub === 'beams' && (
                  <table>
                    <thead><tr><th>الكمرة</th><th>علوي / سفلي</th><th>كانات</th><th>الحالة</th><th /></tr></thead>
                    <tbody>
                      {design.beams.map(b => (
                        <tr key={b.beamId}>
                          <td><b>{b.beamId}</b></td>
                          <td style={{ fontSize: 11.5 }}>{b.top.notation} / {b.bottom.notation}</td>
                          <td style={{ fontSize: 11.5 }}>{b.linkNotation}</td>
                          <td><span className={badgeClass(b.status)}>{badgeText(b.status)}</span></td>
                          <td>
                            <button className="btn sm" onClick={() => st.inspectDesign({ kind: 'beam', id: b.beamId })} title="خطوات الحساب التفصيلية">
                              📝
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {sub === 'columns' && (
                  <table>
                    <thead><tr><th>العمود</th><th>Fz kN</th><th>الاستغلال</th><th>التسليح</th><th /></tr></thead>
                    <tbody>
                      {design.columns.map(c => (
                        <tr key={c.columnId}>
                          <td><b>{c.columnId}</b></td>
                          <td>{c.nEdKN.toFixed(0)}</td>
                          <td><span className={badgeClass(c.status)}>{(c.utilization * 100).toFixed(0)}%</span></td>
                          <td style={{ fontSize: 11.5 }}>{c.notation}</td>
                          <td>
                            <button className="btn sm" onClick={() => st.inspectDesign({ kind: 'column', id: c.columnId })} title="خطوات الحساب التفصيلية">
                              📝
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}
