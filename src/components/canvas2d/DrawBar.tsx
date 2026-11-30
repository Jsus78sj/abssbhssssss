import { useEffect } from 'react'
import { useProjectStore } from '../../store/useProjectStore'
import { useUiStore } from '../../store/useUiStore'
import { useAnalysisStore, type DesignFaceMode } from '../../store/useAnalysisStore'
import type { BeamOverlay, OverlayField, ViewMode } from '../../engine/fem/types'
import { Num } from '../Editors'

/** Draw defaults + display toggles + Phase 4/5 2D/3D/Wood-Armer/Design Overlay controls */
export default function DrawBar() {
  const S = useProjectStore(s => s.project.sections)
  const { defaults: d, setDefaults, snap, showLoads, showFill, toggle, tool } = useUiStore()
  const an = useAnalysisStore()
  useEffect(() => {
    const fix: Partial<typeof d> = {}
    if (!S.slabs.some(s => s.name === d.slab)) fix.slab = S.slabs[0]?.name ?? ''
    if (!S.beams.some(s => s.name === d.beam)) fix.beam = S.beams[0]?.name ?? ''
    if (!S.columns.some(s => s.name === d.column)) fix.column = S.columns[0]?.name ?? ''
    if (Object.keys(fix).length) setDefaults(fix)
  }, [S]) // eslint-disable-line react-hooks/exhaustive-deps
  const sel = (label: string, k: 'slab' | 'beam' | 'column', list: { name: string }[]) => (
    <label className="db"><span>{label}</span><select value={d[k]} disabled={an.locked} onChange={e => setDefaults({ [k]: e.target.value })}>{list.map(s => <option key={s.name}>{s.name}</option>)}</select></label>
  )
  const showBeam = tool === 'beam' || tool === 'beamQuick'
  return (
    <div className="drawbar">
      {!an.locked && (
        <>
          {sel('عمود', 'column', S.columns)}{sel('كمرة', 'beam', S.beams)}{sel('بلاطة', 'slab', S.slabs)}
          <label className={'db' + (showBeam ? ' hl' : '')} title="Plan Offset: موجب = يسار اتجاه الرسم"><span>Offset (m)</span><Num v={d.offset} on={n => setDefaults({ offset: n })} /></label>
          <label className="db"><span>SDL</span><Num v={d.sdl} on={n => setDefaults({ sdl: n })} /></label>
          <label className="db"><span>Live</span><Num v={d.live} on={n => setDefaults({ live: n })} /></label>
        </>
      )}

      <span className="sw" style={{ marginInlineStart: 0 }}>
        {([['2d', '2D'], ['3d', '3D'], ['split', '2D+3D']] as [ViewMode, string][]).map(([m, lbl]) => (
          <button key={m} className={'btn sm' + (an.viewMode === m ? ' p' : '')} onClick={() => an.setViewMode(m)}>{lbl}</button>
        ))}
      </span>

      <span className="sw">
        {!an.locked && <button className={'btn sm' + (snap ? ' p' : '')} onClick={() => toggle('snap')}>Snap</button>}
        <button className={'btn sm' + (showFill ? ' p' : '')} onClick={() => toggle('showFill')}>Fill</button>
        <button className={'btn sm' + (showLoads ? ' p' : '')} onClick={() => toggle('showLoads')}>الأحمال</button>
        {an.results && (
          <>
            <button
              className={'btn sm' + (an.showDesign ? ' p' : '')}
              onClick={() => an.toggleDesign()}
              title="إظهار شبكة التسليح وحالة الأمان BS 8110 على المسقط (F9)"
            >
              🧱 التسليح
            </button>
            {an.showDesign && (
              <select
                style={{ width: 'auto', padding: '2px 6px', fontSize: 12 }}
                value={an.designFace}
                onChange={e => an.setDesignFace(e.target.value as DesignFaceMode)}
                aria-label="وجه التسليح"
              >
                <option value="both">علوي + سفلي</option>
                <option value="bot">سفلي B1/B2</option>
                <option value="top">علوي T1/T2</option>
              </select>
            )}
            <button className={'btn sm' + (an.showMesh ? ' p' : '')} onClick={() => an.toggleMesh()}>Mesh</button>
            <select
              style={{ width: 'auto', padding: '2px 6px', fontSize: 12 }}
              value={an.showDesign ? 'none' : an.overlay}
              onChange={e => an.setOverlay(e.target.value as OverlayField)}
              aria-label="خريطة البلاطات"
              title="خريطة نتائج البلاطات"
            >
              <option value="none">بلاطة: إخفاء</option>
              <option value="M11">M11 (عزم X)</option>
              <option value="M22">M22 (عزم Y)</option>
              <option value="M12">M12 (التواء)</option>
              <option value="MxStar">Mx* (Wood-Armer)</option>
              <option value="MyStar">My* (Wood-Armer)</option>
              <option value="MMax">MMax</option>
              <option value="MMin">MMin</option>
              <option value="V13">V13 (قص X)</option>
              <option value="V23">V23 (قص Y)</option>
              <option value="VMax">VMax (قص كلي)</option>
              <option value="Uz">Uz (ترخيم mm)</option>
            </select>
            <select
              style={{ width: 'auto', padding: '2px 6px', fontSize: 12 }}
              value={an.beamOverlay}
              onChange={e => an.setBeamOverlay(e.target.value as BeamOverlay)}
              aria-label="مخطط الكمرات"
              title="مخطط القوى على الكمرات (F8)"
            >
              <option value="none">كمرات: إخفاء</option>
              <option value="M3">M3-3 (عزم)</option>
              <option value="V2">V2-2 (قص)</option>
              <option value="T">T (التواء)</option>
            </select>
            {an.beamOverlay !== 'none' && (
              <button className={'btn sm' + (an.showBeamValues ? ' p' : '')} onClick={() => an.toggleBeamValues()} title="إظهار قيم الكمرات">قيم</button>
            )}
            <button className={'btn sm' + (an.showReactions ? ' p' : '')} onClick={() => an.toggleReactions()} title="إظهار ردود أفعال الأعمدة Fz">Fz</button>
            <select
              style={{ width: 'auto', padding: '2px 6px', fontSize: 12 }}
              value={an.activeCase}
              onChange={e => an.setActiveCase(e.target.value)}
              aria-label="حالة التحميل"
            >
              {an.results.caseOrder.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <button className="btn sm p" onClick={() => an.setTablesOpen(true)} title="جداول النتائج والتسليح (Ctrl+T)">جداول</button>
          </>
        )}
      </span>
    </div>
  )
}
