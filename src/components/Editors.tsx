import { useEffect, useState } from 'react'
import { useProjectStore } from '../store/useProjectStore'
import { Axis, ecGPa } from '../types/model'
import { buildBenchmark } from '../engine/benchmark'
import { useUiStore } from '../store/useUiStore'

const r4 = (n: number) => +n.toFixed(4)
const span = (a: Axis[]) => (a.length ? Math.max(...a.map(o => o.v)) - Math.min(...a.map(o => o.v)) : 0)

export function Num({ v, on, dis }: { v: number; on: (n: number) => void; dis?: boolean }) {
  const [s, setS] = useState(String(v))
  useEffect(() => { if (parseFloat(s) !== v) setS(String(v)) }, [v]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input type="number" inputMode="decimal" step="any" value={s} disabled={dis}
      onChange={e => { setS(e.target.value); const n = parseFloat(e.target.value); if (!isNaN(n)) on(n) }} />
  )
}

export function GridEditor() {
  const g = useProjectStore(s => s.project.grid)
  const update = useProjectStore(s => s.update)
  const sp = g.mode === 'spacing'

  const setV = (k: 'x' | 'y', i: number, val: number) => update(d => {
    const a = d.grid[k]
    if (!sp) { a[i].v = val; return }
    if (i === 0) return
    const delta = val - (a[i].v - a[i - 1].v)
    for (let j = i; j < a.length; j++) a[j].v = r4(a[j].v + delta)
  }, `g${k}${i}`)

  const list = (k: 'x' | 'y') => (
    <div onBlur={() => update(d => { d.grid[k].sort((a, b) => a.v - b.v) }, null)}>
      <h3>محاور {k.toUpperCase()} — {sp ? 'المسافة' : 'الإحداثي'} (m)</h3>
      {g[k].map((a, i) => (
        <div className="ax" key={i}>
          <input value={a.name} onChange={e => update(d => { d.grid[k][i].name = e.target.value }, `n${k}${i}`)} />
          <Num v={sp ? (i ? r4(a.v - g[k][i - 1].v) : r4(a.v)) : r4(a.v)} dis={sp && i === 0} on={n => setV(k, i, n)} />
          <button className="btn" disabled={g[k].length <= 2} onClick={() => update(d => { d.grid[k].splice(i, 1) })}>×</button>
        </div>
      ))}
      <button className="btn" onClick={() => update(d => {
        const a = d.grid[k], l = a[a.length - 1], st = a.length > 1 ? l.v - a[a.length - 2].v : 5
        a.push({ name: k === 'x' ? String.fromCharCode(65 + a.length) : String(a.length + 1), v: r4(l.v + (st > 0 ? st : 5)) })
      })}>+ محور {k.toUpperCase()}</button>
      <div className="mut">الطول الكلي: <b>{r4(span(g[k]))}</b> m</div>
    </div>
  )

  return (
    <>
      <div className="tabs">
        {(['spacing', 'ordinates'] as const).map(m => (
          <button key={m} className={g.mode === m ? 'on' : ''} onClick={() => update(d => { d.grid.mode = m })}>{m === 'spacing' ? 'Spacing' : 'Ordinates'}</button>
        ))}
      </div>
      {list('x')}{list('y')}
      <p><button className="btn p" onClick={() => {
        const e = useProjectStore.getState().project.elements
        if ((e.slabs.length || e.beams.length || e.columns.length) && !confirm('سيُستبدل النموذج الحالي بالمشروع المعياري. متابعة؟')) return
        update(d => { Object.assign(d, buildBenchmark(2, 2)) }); useUiStore.getState().select([]); setTimeout(() => useUiStore.getState().fit(), 50)
      }}>
        تحميل المشروع المعياري (16.9m x 19m)</button></p>
    </>
  )
}

export function MaterialsEditor() {
  const m = useProjectStore(s => s.project.materials)
  const update = useProjectStore(s => s.update)
  const f = (label: string, k: keyof typeof m) => (
    <div className="f"><label>{label}</label><Num v={m[k]} on={n => update(d => { d.materials[k] = n }, 'mat' + k)} /></div>
  )
  return (
    <>
      {f('fcu (MPa)', 'fcu')}{f('fy (MPa)', 'fy')}{f('الوزن الحجمي (kN/m³)', 'gamma')}{f('نسبة بواسون ν', 'nu')}
      <div className="f"><label>Ec (GPa)</label><b>{ecGPa(m.fcu).toFixed(1)}</b></div>
      <p className="mut">Ec = 20 + 0.2·fcu وفق BS 8110.</p>
    </>
  )
}

type Kind = 'slabs' | 'beams' | 'columns'
const CFG: Record<Kind, { title: string; fields: [string, string][]; add: object }> = {
  slabs: { title: 'بلاطات (Shell-Thin)', fields: [['t', 'السماكة mm'], ['cover', 'الغطاء mm']], add: { name: 'S200', type: 'Shell-Thin', t: 200, cover: 25 } },
  beams: { title: 'كمرات', fields: [['b', 'b mm'], ['h', 'h mm']], add: { name: 'B300x600', b: 300, h: 600 } },
  columns: { title: 'أعمدة', fields: [['b', 'b mm'], ['h', 'h mm'], ['height', 'الارتفاع mm']], add: { name: 'C300x600', b: 300, h: 600, height: 3000, support: 'Fixed' } },
}

export function SectionsEditor() {
  const sections = useProjectStore(s => s.project.sections)
  const update = useProjectStore(s => s.update)
  return (
    <>
      {(Object.keys(CFG) as Kind[]).map(kind => (
        <div key={kind}>
          <h3>{CFG[kind].title}</h3>
          <table>
            <thead><tr><th>الاسم</th>{CFG[kind].fields.map(([, l]) => <th key={l}>{l}</th>)}{kind === 'columns' && <th>الركيزة</th>}<th /></tr></thead>
            <tbody>
              {sections[kind].map((s, i) => (
                <tr key={i}>
                  <td><input value={s.name} onChange={e => update(d => { d.sections[kind][i].name = e.target.value }, `sn${kind}${i}`)} /></td>
                  {CFG[kind].fields.map(([f]) => (
                    <td key={f}><Num v={(s as any)[f]} on={n => update(d => { (d.sections[kind][i] as any)[f] = n }, `s${kind}${i}${f}`)} /></td>
                  ))}
                  {kind === 'columns' && (
                    <td><select value={(s as any).support} onChange={e => update(d => { (d.sections.columns[i] as any).support = e.target.value })}>
                      <option>Fixed</option><option>Pinned</option></select></td>
                  )}
                  <td><button className="btn" disabled={sections[kind].length <= 1} onClick={() => update(d => { d.sections[kind].splice(i, 1) })}>×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="btn" onClick={() => update(d => {
            const o = { ...(CFG[kind].add as any) }; o.name += '-' + (d.sections[kind].length + 1); (d.sections[kind] as any[]).push(o)
          })}>+ إضافة</button>
        </div>
      ))}
    </>
  )
}

export function LoadsEditor() {
  const patterns = useProjectStore(s => s.project.patterns)
  const update = useProjectStore(s => s.update)
  return (
    <>
      <table>
        <thead><tr><th>النمط</th><th>النوع</th><th>معامل الوزن الذاتي</th></tr></thead>
        <tbody>{patterns.map((p, i) => (
          <tr key={p.name}><td><b>{p.name}</b></td><td>{p.type}</td>
            <td><Num v={p.selfWeight} on={n => update(d => { d.patterns[i].selfWeight = n }, 'sw' + i)} /></td></tr>
        ))}</tbody>
      </table>
      <p className="mut">Dead بوزن ذاتي 1، وSuperDead بوزن ذاتي 0. تُسند أحمال SDL وLive في المرحلة 2.</p>
    </>
  )
}

export function CombosEditor() {
  const { patterns, combos } = useProjectStore(s => s.project)
  const update = useProjectStore(s => s.update)
  return (
    <>
      <table>
        <thead><tr><th>التركيب</th>{patterns.map(p => <th key={p.name}>{p.name}</th>)}<th /></tr></thead>
        <tbody>{combos.map((c, i) => (
          <tr key={i}>
            <td>{i > 1 ? <input value={c.name} onChange={e => update(d => { d.combos[i].name = e.target.value }, 'cn' + i)} /> : <b>{c.name}</b>}</td>
            {patterns.map(p => <td key={p.name}><Num v={c.factors[p.name] ?? 0} on={n => update(d => { d.combos[i].factors[p.name] = n }, `c${i}${p.name}`)} /></td>)}
            <td>{i > 1 && <button className="btn" onClick={() => update(d => { d.combos.splice(i, 1) })}>×</button>}</td>
          </tr>
        ))}</tbody>
      </table>
      <button className="btn" onClick={() => update(d => {
        d.combos.push({ name: 'COMB' + (d.combos.length - 1), factors: Object.fromEntries(d.patterns.map(p => [p.name, 1])) })
      })}>+ تركيب</button>
      <p className="mut">ULS = 1.4DL + 1.4SDL + 1.6LL وSLS = 1.0DL + 1.0SDL + 1.0LL (تلقائياً).</p>
    </>
  )
}
