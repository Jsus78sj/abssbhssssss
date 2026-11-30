import { useProjectStore } from '../store/useProjectStore'
import { useAnalysisStore } from '../store/useAnalysisStore'
import { useUiStore } from '../store/useUiStore'
import { exportResultsToXlsx } from '../engine/export/xlsxExport'
import type { BeamOverlay, OverlayField } from '../engine/fem/types'

const r2 = (n: number) => Number(n.toFixed(2))
const r3 = (n: number) => Number(n.toFixed(3))

const SLAB_MOMENT_BTNS: [OverlayField, string][] = [
  ['M11', 'M11'],
  ['M22', 'M22'],
  ['M12', 'M12'],
  ['MxStar', 'Mx*'],
  ['MyStar', 'My*'],
  ['MMax', 'Mmax'],
  ['MMin', 'Mmin'],
]

const SLAB_SHEAR_BTNS: [OverlayField, string][] = [
  ['V13', 'V13'],
  ['V23', 'V23'],
  ['VMax', 'Vmax'],
]

const BEAM_BTNS: [BeamOverlay, string][] = [
  ['M3', 'M3-3'],
  ['V2', 'V2-2'],
  ['T', 'Torsion'],
]

export default function AnalysisPanel() {
  const project = useProjectStore(s => s.project)
  const st = useAnalysisStore()
  const notify = useUiStore(s => s.notify)
  const active = st.results?.cases[st.activeCase]

  return (
    <div>
      <h3>إعدادات شبكة التحليل (FEM)</h3>
      <div className="f">
        <label>مقاس العنصر (m)</label>
        <select
          value={st.meshSize}
          disabled={st.status === 'running' || st.locked}
          onChange={e => st.setMeshSize(parseFloat(e.target.value))}
        >
          <option value={0.25}>0.25 m (دقة عالية)</option>
          <option value={0.5}>0.50 m (قياسي BS 8110)</option>
          <option value={0.75}>0.75 m (سريع)</option>
          <option value={1.0}>1.00 m (مبدئي)</option>
        </select>
      </div>

      <div className="row" style={{ marginTop: 6 }}>
        {!st.locked ? (
          <button className="btn p" disabled={st.status === 'running'} onClick={() => st.run()}>
            {st.status === 'running' ? (st.progress?.label ?? 'جاري التحليل...') : '▶ تشغيل التحليل (F5)'}
          </button>
        ) : (
          <button className="btn" onClick={() => st.unlock()}>🔓 فك القفل للتعديل</button>
        )}
        {st.status === 'running' && <button className="btn" onClick={() => st.cancel()}>إلغاء</button>}
      </div>

      {st.status === 'running' && st.progress && (
        <div className="prog-wrap"><div className="prog-bar" style={{ width: `${st.progress.pct}%` }} /></div>
      )}

      {st.error && <p style={{ color: 'var(--bad)', marginTop: 8 }}>{st.error}</p>}

      {st.results && active && (
        <>
          <h3>لوحة اختيار النتائج (المرحلة 4)</h3>
          <div className="f">
            <label>الحالة / التركيب</label>
            <select value={st.activeCase} onChange={e => st.setActiveCase(e.target.value)}>
              {st.results.caseOrder.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>

          <div className="quick-grp">
            <span className="mut">عزوم البلاطة (ULS افتراضياً — kN·m/m):</span>
            <div className="row" style={{ marginTop: 4 }}>
              {SLAB_MOMENT_BTNS.map(([k, lbl]) => (
                <button
                  key={k}
                  className={'btn sm' + (st.overlay === k ? ' p' : '')}
                  onClick={() => st.setOverlay(st.overlay === k ? 'none' : k)}
                  title={k === 'MxStar' ? 'Wood-Armer Mx* = M11 ± |M12|' : k === 'MyStar' ? 'Wood-Armer My* = M22 ± |M12|' : lbl}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="quick-grp">
            <span className="mut">قص البلاطة (kN/m) والترخيم (SLS افتراضياً — mm):</span>
            <div className="row" style={{ marginTop: 4 }}>
              {SLAB_SHEAR_BTNS.map(([k, lbl]) => (
                <button
                  key={k}
                  className={'btn sm' + (st.overlay === k ? ' p' : '')}
                  onClick={() => st.setOverlay(st.overlay === k ? 'none' : k)}
                >
                  {lbl}
                </button>
              ))}
              <button
                className={'btn sm' + (st.overlay === 'Uz' ? ' p' : '')}
                onClick={() => st.setOverlay(st.overlay === 'Uz' ? 'none' : 'Uz')}
                title="الترخيم الرأسي Uz بالمليمتر (يفعّل تركيب SLS تلقائياً)"
              >
                Uz (mm)
              </button>
            </div>
          </div>

          <div className="quick-grp">
            <span className="mut">قوى الكمرات وردود أفعال الأعمدة:</span>
            <div className="row" style={{ marginTop: 4 }}>
              {BEAM_BTNS.map(([k, lbl]) => (
                <button
                  key={k}
                  className={'btn sm' + (st.beamOverlay === k ? ' p' : '')}
                  onClick={() => {
                    st.setBeamOverlay(st.beamOverlay === k ? 'none' : k)
                    if (st.viewMode === '3d') st.setViewMode('2d')
                  }}
                >
                  {lbl}
                </button>
              ))}
              <button
                className={'btn sm' + (st.showReactions ? ' p' : '')}
                onClick={() => st.toggleReactions()}
                title="إظهار ردود الأفعال الرأسية Fz عند الأعمدة"
              >
                Fz (kN)
              </button>
            </div>
          </div>

          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn sm p" onClick={() => { st.setOverlay('Uz'); st.setViewMode('3d') }} title="F6">🧊 تشوّه 3D (F6)</button>
            <button className="btn sm" onClick={() => st.setTablesOpen(true)} title="Ctrl+T">📋 الجداول (Ctrl+T)</button>
            <button
              className="btn sm p"
              onClick={() => {
                exportResultsToXlsx(project, st.results!, st.activeCase)
                notify('تم تصدير ملف Excel (.xlsx) متعدد الأوراق بنجاح')
              }}
            >
              ⬇ Excel
            </button>
          </div>

          <h3>التحقق من الاتزان ({active.name})</h3>
          <div className="kv"><span>مجموع الأحمال المطبّقة</span><b>{r2(active.equilibrium.appliedKN)} kN</b></div>
          <div className="kv"><span>مجموع ردود الأفعال ΣRz</span><b>{r2(active.equilibrium.reactionKN)} kN</b></div>
          <div className="kv">
            <span>خطأ الاتزان</span>
            <b style={{ color: active.equilibrium.errorPercent < 0.1 ? 'var(--ac)' : 'var(--bad)' }}>
              {r3(active.equilibrium.errorPercent)} %
            </b>
          </div>

          <h3>القيم القصوى ({active.name})</h3>
          <div className="kv"><span>أقصى هبوط Uz</span><b>{r2(active.summary.minUzMM)} mm</b></div>
          <div className="kv"><span>M11 (+ / −)</span><span>{r2(active.summary.maxM11)} / {r2(active.summary.minM11)} kN·m/m</span></div>
          <div className="kv"><span>M22 (+ / −)</span><span>{r2(active.summary.maxM22)} / {r2(active.summary.minM22)} kN·m/m</span></div>
          <div className="kv"><span>أقصى قص بلاطة VMax</span><span>{r2(active.summary.maxVSlab)} kN/m</span></div>
          <div className="kv"><span>كمرات M3 (+ / −)</span><span>{r2(active.summary.maxBeamM3)} / {r2(active.summary.minBeamM3)} kN·m</span></div>
          <div className="kv"><span>أقصى قص كمرات V2</span><span>{r2(active.summary.maxBeamV2)} kN</span></div>
          <div className="kv"><span>أقصى رد فعل عمود Fz</span><b>{r2(active.summary.maxColFz)} kN</b></div>

          <h3>مخططات الكمرات (انقر للفحص)</h3>
          <div style={{ maxHeight: 160, overflow: 'auto' }}>
            <table>
              <thead><tr><th>الكمرة</th><th>M3+/−</th><th>V2</th><th /></tr></thead>
              <tbody>
                {active.beams.slice(0, 40).map(b => (
                  <tr key={b.beamId}>
                    <td><b>{b.beamId}</b></td>
                    <td>{r2(b.maxM3)} / {r2(b.minM3)}</td>
                    <td>{r2(b.maxV2)}</td>
                    <td><button className="btn sm" onClick={() => st.inspectBeam(b.beamId)} title="فتح مخططات العزم والقص والترخيم">📊</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3>إحصائيات الشبكة والحلّال</h3>
          <div className="kv"><span>الزمن</span><b>{st.results.solveMs} ms</b></div>
          <div className="kv"><span>العقد / درجات الحرية</span><span>{st.results.stats.nodes} / {st.results.stats.freeDofs}</span></div>
          <div className="kv"><span>بلاطات Q4 / T3</span><span>{st.results.stats.shellsQ4} / {st.results.stats.shellsT3}</span></div>
          <div className="kv"><span>نصف النطاق (RCM)</span><span>{st.results.stats.halfBandwidth}</span></div>
        </>
      )}
    </div>
  )
}
