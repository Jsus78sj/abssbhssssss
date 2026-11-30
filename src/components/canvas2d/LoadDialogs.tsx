import { useState } from 'react'
import { useProjectStore } from '../../store/useProjectStore'
import { useUiStore } from '../../store/useUiStore'
import { Num } from '../Editors'

type Op = 'replace' | 'add' | 'delete'
const apply = (cur: number, v: number, op: Op) => (op === 'replace' ? v : op === 'add' ? Math.round((cur + v) * 1e6) / 1e6 : 0)
const OPS: [Op, string][] = [['replace', 'استبدال (Replace)'], ['add', 'إضافة (Add)'], ['delete', 'حذف (Delete)']]

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="modal" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={e => e.stopPropagation()}>
        <div className="wh"><span>{title}</span><button className="btn" onClick={onClose} aria-label="إغلاق">×</button></div>
        <div className="sb">{children}</div>
      </div>
    </div>
  )
}

export default function LoadDialogs() {
  const { dialog, setDialog, selection, select, notify } = useUiStore()
  const project = useProjectStore(s => s.project), update = useProjectStore(s => s.update)
  const [op, setOp] = useState<Op>('replace')
  const [sdl, setSdl] = useState(2), [live, setLive] = useState(2), [useS, setUseS] = useState(true), [useL, setUseL] = useState(true), [wl, setWl] = useState(10)
  if (!dialog) return null
  const close = () => setDialog(null)
  const sl = project.elements.slabs.filter(s => selection.includes(s.id)), bm = project.elements.beams.filter(b => selection.includes(b.id))
  const opSel = <div className="f"><label>العملية</label><select value={op} onChange={e => setOp(e.target.value as Op)}>{OPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>

  if (dialog === 'shellLoad') {
    const run = () => {
      update(p => p.elements.slabs.forEach(s => { if (!selection.includes(s.id)) return; if (useS) s.sdl = apply(s.sdl, sdl, op); if (useL) s.live = apply(s.live, live, op) }))
      notify(`أُسند الحمل إلى ${sl.length} بلاطة`); close()
    }
    return (
      <Sheet title="Assign Shell Uniform Load (kN/m²)" onClose={close}>
        <p className="mut">البلاطات المحددة: <b>{sl.length}</b> {sl.length === 0 && '— حدّد بلاطة أولاً، أو '}{sl.length === 0 && <button className="btn sm" onClick={() => select(project.elements.slabs.map(s => s.id))}>تحديد كل البلاطات</button>}</p>
        <div className="f"><label><input type="checkbox" checked={useS} onChange={e => setUseS(e.target.checked)} style={{ width: 'auto' }} /> SuperDead (SDL)</label><Num v={sdl} on={setSdl} dis={!useS} /></div>
        <div className="f"><label><input type="checkbox" checked={useL} onChange={e => setUseL(e.target.checked)} style={{ width: 'auto' }} /> Live</label><Num v={live} on={setLive} dis={!useL} /></div>
        {opSel}
        <p className="mut">الاتجاه: لأسفل (Gravity) — الوزن الذاتي يُحسب تلقائياً في حالة Dead ولا يُدخل هنا. الفتحات تُستثنى تلقائياً.</p>
        <div className="row"><button className="btn p" disabled={!sl.length || (!useS && !useL)} onClick={run}>تطبيق</button><button className="btn" onClick={close}>إلغاء</button></div>
      </Sheet>
    )
  }
  const run = () => { update(p => p.elements.beams.forEach(b => { if (selection.includes(b.id)) b.lineLoad = apply(b.lineLoad, wl, op) })); notify(`أُسند الحمل إلى ${bm.length} كمرة`); close() }
  return (
    <Sheet title="Assign Beam Line Load (kN/m)" onClose={close}>
      <p className="mut">الكمرات المحددة: <b>{bm.length}</b> {bm.length === 0 && '— حدّد كمرة أولاً'}</p>
      <div className="f"><label>الحمل الموزع w (kN/m)</label><Num v={wl} on={setWl} /></div>
      {opSel}
      <p className="mut">لأحمال الحوائط أو الدرج على امتداد الكمرة (حمل منتظم بالاتجاه الرأسي لأسفل).</p>
      <div className="row"><button className="btn p" disabled={!bm.length} onClick={run}>تطبيق</button><button className="btn" onClick={close}>إلغاء</button></div>
    </Sheet>
  )
}
