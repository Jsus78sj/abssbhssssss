import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../store/useProjectStore'
import { useUiStore } from '../store/useUiStore'
import { useAnalysisStore } from '../store/useAnalysisStore'
import { buildBenchmark } from '../engine/benchmark'
import { downloadE2kFile, importProjectFromE2k } from '../utils/e2kParser'
import {
  AUTOSAVE_ID,
  deleteProjectFromDb,
  listSavedProjects,
  saveProjectToDb,
  type SavedProjectRecord,
} from '../utils/projectDb'

export default function SavedProjectsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { project, replace } = useProjectStore()
  const { select, fit, notify } = useUiStore()
  const analysis = useAnalysisStore()
  const [items, setItems] = useState<SavedProjectRecord[]>([])
  const [saveName, setSaveName] = useState('')
  const e2kInput = useRef<HTMLInputElement>(null)

  const refresh = async () => {
    const list = await listSavedProjects()
    setItems(list)
  }

  useEffect(() => {
    if (!open) return
    setSaveName(project.name || 'مشروع جديد')
    void refresh()
  }, [open, project.name])

  if (!open) return null

  const applyProject = (p: typeof project, msg: string) => {
    if (analysis.locked) analysis.unlock()
    replace(p)
    select([])
    setTimeout(fit, 50)
    notify(msg)
    onClose()
  }

  const onSaveCurrent = async () => {
    const name = saveName.trim() || project.name || 'مشروع محفوظ'
    await saveProjectToDb({ ...project, name }, undefined, name)
    await refresh()
    notify(`تم حفظ "${name}" محلياً في IndexedDB (أوفلاين)`)
  }

  const onDelete = async (id: string) => {
    await deleteProjectFromDb(id)
    await refresh()
    notify('تم حذف المشروع المحفوظ')
  }

  const onImportE2k = async (file?: File) => {
    if (!file) return
    try {
      const txt = await file.text()
      const rep = importProjectFromE2k(txt)
      applyProject(
        rep.project,
        `تم استيراد .e2k بنجاح (${rep.counts.slabs} بلاطة · ${rep.counts.beams} كمرة · ${rep.counts.columns} عمود · ${rep.counts.openings} فتحة)`,
      )
      if (rep.warnings.length) notify(rep.warnings[0])
    } catch {
      alert('تعذّر قراءة ملف .e2k — تأكد أنه ملف نصي مُصدَّر من ETABS.')
    }
  }

  return (
    <div className="modal" onClick={onClose}>
      <div className="sheet sheet-lg" role="dialog" aria-label="مشاريعي المحفوظة وتبادل ETABS" onClick={e => e.stopPropagation()}>
        <div className="wh">
          <span>💾 مشاريعي المحفوظة (IndexedDB Offline) وتبادل ETABS (.e2k)</span>
          <button className="btn" onClick={onClose} aria-label="إغلاق">×</button>
        </div>

        <div className="bar" style={{ marginBottom: 10 }}>
          <input
            style={{ flex: 1, minWidth: 160 }}
            value={saveName}
            onChange={e => setSaveName(e.target.value)}
            placeholder="اسم الحفظ..."
            aria-label="اسم المشروع للحفظ"
          />
          <button className="btn p" onClick={onSaveCurrent}>حفظ نسخة في مشاريعي</button>
        </div>

        <div className="bar" style={{ marginBottom: 12 }}>
          <button className="btn sm" onClick={() => { downloadE2kFile(project); notify('تم تصدير ملف ETABS (.e2k) بنجاح') }}>
            ⬇ تصدير إلى ETABS (.e2k)
          </button>
          <button className="btn sm" onClick={() => e2kInput.current?.click()}>
            ⬆ استيراد من ETABS (.e2k)
          </button>
          <button
            className="btn sm"
            onClick={() => applyProject({ ...project, ...buildBenchmark(2, 2) }, 'تم تحميل المشروع المعياري 16.9×19 m')}
          >
            📐 قالب المشروع المعياري (16.9×19 m)
          </button>
          <input
            ref={e2kInput}
            type="file"
            accept=".e2k,.txt"
            hidden
            onChange={e => { void onImportE2k(e.target.files?.[0]); e.target.value = '' }}
          />
        </div>

        <div className="tbl-box" style={{ maxHeight: '46vh' }}>
          <table>
            <thead>
              <tr>
                <th>المشروع</th>
                <th>العناصر</th>
                <th>آخر تحديث</th>
                <th>إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {items.map(rec => (
                <tr key={rec.id}>
                  <td>
                    <b>{rec.name}</b>
                    {rec.id === AUTOSAVE_ID && <span className="bdg ok" style={{ marginInlineStart: 6 }}>تلقائي</span>}
                  </td>
                  <td style={{ fontSize: 12 }}>{rec.slabs} بلاطة · {rec.beams} كمرة · {rec.columns} عمود</td>
                  <td style={{ fontSize: 11.5 }} className="mut">{new Date(rec.updatedAt).toLocaleString('ar-EG')}</td>
                  <td>
                    <span style={{ display: 'flex', gap: 4 }}>
                      <button className="btn sm p" onClick={() => applyProject(rec.project, `تم فتح "${rec.name}"`)}>فتح</button>
                      {rec.id !== AUTOSAVE_ID && (
                        <button className="btn sm" onClick={() => void onDelete(rec.id)} title="حذف">🗑</button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
              {!items.length && (
                <tr>
                  <td colSpan={4} className="mut" style={{ textAlign: 'center', padding: 14 }}>
                    لا توجد مشاريع محفوظة بعد — اضغط "حفظ نسخة في مشاريعي" لحفظ المشروع محلياً بدون إنترنت.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="mut" style={{ margin: '8px 0 0', fontSize: 12 }}>
          يتم الحفظ التلقائي للمشروع الحالي في IndexedDB بعد كل تعديل، ويعمل التطبيق بالكامل بدون اتصال بالإنترنت (PWA Offline-First).
        </p>
      </div>
    </div>
  )
}
