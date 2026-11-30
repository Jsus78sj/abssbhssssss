import { useProjectStore } from '../../store/useProjectStore'
import { useUiStore } from '../../store/useUiStore'
import { useAnalysisStore } from '../../store/useAnalysisStore'
import { Num } from '../Editors'
import { beamLength, slabAreas, polyArea } from '../../engine/geometry'

const r2 = (n: number) => +n.toFixed(2)
const KV = ({ k, children }: { k: string; children: React.ReactNode }) => <div className="kv"><span>{k}</span><span>{children}</span></div>

export default function PropertiesPanel() {
  const project = useProjectStore(s => s.project), update = useProjectStore(s => s.update)
  const { selection, select, setDialog } = useUiStore()
  const an = useAnalysisStore()
  const activeCase = an.results?.cases[an.activeCase]
  const design = an.design
  const e = project.elements, S = project.sections
  const cols = e.columns.filter(x => selection.includes(x.id)), beams = e.beams.filter(x => selection.includes(x.id))
  const slabs = e.slabs.filter(x => selection.includes(x.id)), ops = e.openings.filter(x => selection.includes(x.id))
  const n = cols.length + beams.length + slabs.length + ops.length

  const del = () => { if (an.locked) return useUiStore.getState().notify('النموذج مقفل بعد التحليل'); update(p => { const k = new Set(selection), q = p.elements; q.columns = q.columns.filter(x => !k.has(x.id)); q.beams = q.beams.filter(x => !k.has(x.id)); q.slabs = q.slabs.filter(x => !k.has(x.id)); q.openings = q.openings.filter(x => !k.has(x.id)) }); select([]) }

  if (!n) {
    const net = e.slabs.reduce((s, x) => s + slabAreas(x, e.openings).net, 0)
    const dl = e.slabs.reduce((s, x) => s + slabAreas(x, e.openings).net * x.sdl, 0), ll = e.slabs.reduce((s, x) => s + slabAreas(x, e.openings).net * x.live, 0)
    return (
      <div>
        <h3>ملخص النموذج</h3>
        <KV k="أعمدة">{e.columns.length}</KV><KV k="كمرات">{e.beams.length}</KV><KV k="بلاطات">{e.slabs.length}</KV><KV k="فتحات">{e.openings.length}</KV>
        <KV k="مساحة البلاطات الصافية">{r2(net)} m²</KV>
        <KV k="ΣSDL (بدون وزن ذاتي)">{r2(dl)} kN</KV><KV k="ΣLive">{r2(ll)} kN</KV>
        {design && (
          <>
            <h3>ملخص التصميم (BS 8110)</h3>
            <KV k="البلاطات">{design.summary.slabsPass} PASS · {design.summary.slabsFail} FAIL</KV>
            <KV k="الكمرات">{design.summary.beamsPass} PASS · {design.summary.beamsFail} FAIL</KV>
            <KV k="الأعمدة">{design.summary.colsPass} PASS · {design.summary.colsFail} FAIL</KV>
          </>
        )}
        <p className="mut">حدّد عنصراً لعرض خصائصه وأحماله وخطوات تصميمه.</p>
      </div>
    )
  }
  const sectionSel = (kind: 'columns' | 'beams' | 'slabs', cur: string, on: (v: string) => void) => (
    <select value={cur} disabled={an.locked} onChange={ev => on(ev.target.value)}>{!S[kind].some(s => s.name === cur) && <option>{cur}</option>}{S[kind].map(s => <option key={s.name}>{s.name}</option>)}</select>
  )
  const one = n === 1
  return (
    <div>
      <h3>{one ? selection[0] : `${n} عناصر محددة`}</h3>
      {!one && <p className="mut">{[cols.length && `أعمدة ${cols.length}`, beams.length && `كمرات ${beams.length}`, slabs.length && `بلاطات ${slabs.length}`, ops.length && `فتحات ${ops.length}`].filter(Boolean).join(' · ')}</p>}

      {one && cols[0] && (() => { const c = cols[0], i = e.columns.indexOf(c); const cd = design?.columns.find(x => x.columnId === c.id); return <>
        <KV k="النوع">عمود</KV>
        {activeCase && (() => { const cr = activeCase.columns.find(x => x.columnId === c.id); return cr ? <><h3>نتائج التحليل ({activeCase.name})</h3><KV k="رد الفعل Fz"><b>{r2(cr.Fz)} kN</b></KV><KV k="العزم Mx / My">{r2(cr.Mx)} / {r2(cr.My)} kN·m</KV></> : null })()}
        {cd && (
          <>
            <h3>فحص العمود (BS 8110)</h3>
            <KV k="الحالة"><b style={{ color: cd.status === 'FAIL' ? 'var(--bad)' : 'var(--ac)' }}>{cd.status} ({(cd.utilization * 100).toFixed(1)}%)</b></KV>
            <KV k="المقاومة Ncap">{r2(cd.nCapKN)} kN</KV>
            <KV k="التسليح المقترح"><b>{cd.notation}</b></KV>
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn p sm" onClick={() => an.inspectDesign({ kind: 'column', id: c.id })}>📝 خطوات الحساب (Step-by-Step)</button>
            </div>
          </>
        )}
        <div className="f"><label>القطاع</label>{sectionSel('columns', c.section, v => update(p => { p.elements.columns[i].section = v }))}</div>
        <div className="f"><label>X (m)</label><Num v={c.x} dis={an.locked} on={v => update(p => { p.elements.columns[i].x = v }, 'cx' + c.id)} /></div>
        <div className="f"><label>Y (m)</label><Num v={c.y} dis={an.locked} on={v => update(p => { p.elements.columns[i].y = v }, 'cy' + c.id)} /></div>
      </> })()}

      {one && beams[0] && (() => { const b = beams[0], i = e.beams.indexOf(b); const bd = design?.beams.find(x => x.beamId === b.id); return <>
        <KV k="النوع">كمرة</KV><KV k="الطول">{r2(beamLength(b))} m</KV>
        <div className="f"><label>القطاع</label>{sectionSel('beams', b.section, v => update(p => { p.elements.beams[i].section = v }))}</div>
        <div className="f"><label>Offset (m)</label><Num v={b.offset} dis={an.locked} on={v => update(p => { p.elements.beams[i].offset = v }, 'bo' + b.id)} /></div>
        <div className="f"><label>حمل خطي (kN/m)</label><Num v={b.lineLoad} dis={an.locked} on={v => update(p => { p.elements.beams[i].lineLoad = v }, 'bl' + b.id)} /></div>
        <KV k="من">({b.p1[0]}, {b.p1[1]})</KV><KV k="إلى">({b.p2[0]}, {b.p2[1]})</KV>
        {activeCase && (() => { const br = activeCase.beams.find(x => x.beamId === b.id); return br ? <><h3>نتائج الكمرة ({activeCase.name})</h3><KV k="M3 (+ / −)"><b>{r2(br.maxM3)} / {r2(br.minM3)} kN·m</b></KV><KV k="أقصى قص V2"><b>{r2(br.maxV2)} kN</b></KV><KV k="أقصى التواء T">{r2(br.maxT)} kN·m</KV><div className="row" style={{ marginTop: 6 }}><button className="btn sm" onClick={() => an.inspectBeam(b.id)}>📊 مخططات M3 / V2 / Uz</button></div></> : null })()}
        {bd && (
          <>
            <h3>تصميم الكمرة (BS 8110)</h3>
            <KV k="الحالة"><b style={{ color: bd.status === 'FAIL' ? 'var(--bad)' : 'var(--ac)' }}>{bd.status}</b></KV>
            <KV k="تسليح علوي (Top)"><b>{bd.top.notation}</b></KV>
            <KV k="تسليح سفلي (Bot)"><b>{bd.bottom.notation}</b></KV>
            <KV k="كانات القص"><b>{bd.linkNotation}</b></KV>
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn p sm" onClick={() => an.inspectDesign({ kind: 'beam', id: b.id })}>📝 خطوات الحساب (Step-by-Step)</button>
            </div>
          </>
        )}
      </> })()}

      {one && slabs[0] && (() => { const s = slabs[0], i = e.slabs.indexOf(s), a = slabAreas(s, e.openings); const sd = design?.slabs.find(x => x.slabId === s.id); return <>
        <KV k="النوع">بلاطة</KV>
        <div className="f"><label>القطاع</label>{sectionSel('slabs', s.section, v => update(p => { p.elements.slabs[i].section = v }))}</div>
        <div className="f"><label>SDL (kN/m²)</label><Num v={s.sdl} dis={an.locked} on={v => update(p => { p.elements.slabs[i].sdl = v }, 'ss' + s.id)} /></div>
        <div className="f"><label>Live (kN/m²)</label><Num v={s.live} dis={an.locked} on={v => update(p => { p.elements.slabs[i].live = v }, 'sl' + s.id)} /></div>
        <KV k="المساحة الكلية">{r2(a.gross)} m²</KV>
        {a.holes > 0 && <KV k="فتحات مستثناة">{r2(a.holes)} m²</KV>}
        <KV k="المساحة الصافية">{r2(a.net)} m²</KV>
        <KV k="الحمل الكلي SDL / LL">{r2(a.net * s.sdl)} / {r2(a.net * s.live)} kN</KV>
        {activeCase && (() => { const shs = activeCase.shells.filter(x => x.slabId === s.id); if (!shs.length) return null; const m1p = Math.max(...shs.map(x => x.M11)), m1n = Math.min(...shs.map(x => x.M11)), m2p = Math.max(...shs.map(x => x.M22)), m2n = Math.min(...shs.map(x => x.M22)), vm = Math.max(...shs.map(x => x.VMax)); return <><h3>نتائج البلاطة ({activeCase.name})</h3><KV k="M11 (+ / −)"><b>{r2(m1p)} / {r2(m1n)} kN·m/m</b></KV><KV k="M22 (+ / −)"><b>{r2(m2p)} / {r2(m2n)} kN·m/m</b></KV><KV k="أقصى قص VMax">{r2(vm)} kN/m</KV></> })()}
        {sd && (
          <>
            <h3>تصميم البلاطة (BS 8110)</h3>
            <KV k="الحالة"><b style={{ color: sd.status === 'FAIL' ? 'var(--bad)' : 'var(--ac)' }}>{sd.status} ({sd.supportKind})</b></KV>
            <KV k="سفلي B1 / B2"><b>{sd.botX.notation} / {sd.botY.notation}</b></KV>
            <KV k="علوي T1 / T2"><b>{sd.topX.notation} / {sd.topY.notation}</b></KV>
            <KV k="القص v / vc">{sd.vMPa.toFixed(2)} / {sd.vcMPa.toFixed(2)} MPa ({sd.shearPass ? 'PASS' : 'FAIL'})</KV>
            <KV k="النحافة L/d">{sd.actualLd.toFixed(1)} / {sd.allowLd.toFixed(1)} ({sd.ldPass ? 'PASS' : 'FAIL'})</KV>
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn p sm" onClick={() => an.inspectDesign({ kind: 'slab', id: s.id })}>📝 خطوات الحساب (Step-by-Step)</button>
            </div>
          </>
        )}
      </> })()}

      {one && ops[0] && <><KV k="النوع">فتحة / منور</KV><KV k="المساحة">{r2(polyArea(ops[0].pts))} m²</KV><p className="mut">تُستثنى من مساحة البلاطة وأحمالها تلقائياً.</p></>}

      {!one && slabs.length > 0 && !an.locked && <>
        <div className="f"><label>قطاع البلاطات</label><select value="" onChange={ev => ev.target.value && update(p => { p.elements.slabs.forEach(s => { if (selection.includes(s.id)) s.section = ev.target.value }) })}><option value="">—</option>{S.slabs.map(s => <option key={s.name}>{s.name}</option>)}</select></div>
      </>}
      {!one && beams.length > 0 && !an.locked && <>
        <div className="f"><label>قطاع الكمرات</label><select value="" onChange={ev => ev.target.value && update(p => { p.elements.beams.forEach(s => { if (selection.includes(s.id)) s.section = ev.target.value }) })}><option value="">—</option>{S.beams.map(s => <option key={s.name}>{s.name}</option>)}</select></div>
        <div className="f"><label>Offset (m)</label><Num v={0} on={v => update(p => { p.elements.beams.forEach(s => { if (selection.includes(s.id)) s.offset = v }) }, 'mbo')} /></div>
      </>}

      {!an.locked && (
        <div className="row">
          {slabs.length > 0 && <button className="btn p" onClick={() => setDialog('shellLoad')}>إسناد حمل بلاطة</button>}
          {beams.length > 0 && <button className="btn p" onClick={() => setDialog('beamLoad')}>إسناد حمل كمرة</button>}
          <button className="btn" onClick={del}>حذف</button>
        </div>
      )}
    </div>
  )
}
