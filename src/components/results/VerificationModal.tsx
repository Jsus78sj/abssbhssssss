import { useEffect, useState } from 'react'
import { runVerificationSuite, type VerificationReport } from '../../engine/verification'
import { useProjectStore } from '../../store/useProjectStore'
import { useUiStore } from '../../store/useUiStore'
import { useAnalysisStore } from '../../store/useAnalysisStore'
import { buildBenchmark } from '../../engine/benchmark'

const ETABS_CHECKLIST = [
  'توازن الأحمال الكلي: مجموع ردود أفعال الأعمدة ΣFz يطابق مجموع الأحمال المطبّقة ΣP بهامش فرق < 1%.',
  'عزوم البروزين (S15 وS16): قارن تكامل/متوسط العزم السالب على كامل خط الجذر عند المحور 2 بالقيمة الاستاتيكية Σ wL²·W/2 وبنتيجة ETABS (< 5%). لا تقارن ذروة نقطية: كمرة الجذر مرنة (عمودان طرفيان فقط) فتتركز الذروة عند الأعمدة وتنخفض في المنتصف. استخدم شبكة 0.25 m للمقارنة النهائية (الشبكة 0.5 m تُقلّل التكامل ≈6%، و0.25 m ≈1.4%).',
  'عزوم أكبر باكية (S2 أو S13): تطابق قيم M11 وM22 في المنتصف وفوق الكمرات الداخلية مع ETABS (< 5%).',
  'عزوم وقص الكمرات الرئيسية: تطابق قيم Moment 3-3 وShear 2-2 لأكبر كمرة داخلية على المحور C أو D.',
  'مساحة حديد التسليح (BS 8110-97): تطابق قيمة As المحسوبة مع التصميم اليدوي بالكامل (0% فرق حسابي).',
]

export default function VerificationModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [report, setReport] = useState<VerificationReport | null>(null)
  const [running, setRunning] = useState(false)
  const [checked, setChecked] = useState<boolean[]>(() => ETABS_CHECKLIST.map(() => false))
  const { project, replace } = useProjectStore()
  const { select, fit, notify } = useUiStore()
  const analysis = useAnalysisStore()

  const runSuite = () => {
    setRunning(true)
    setTimeout(() => {
      const rep = runVerificationSuite()
      setReport(rep)
      setRunning(false)
    }, 30)
  }

  useEffect(() => {
    if (open && !report) runSuite()
  }, [open, report])

  if (!open) return null

  const loadAndRunBenchmark = () => {
    if (analysis.locked) analysis.unlock()
    replace({ ...project, ...buildBenchmark(2, 2) })
    select([])
    setTimeout(() => {
      fit()
      void useAnalysisStore.getState().run()
    }, 60)
    notify('تم تحميل وتشغيل المشروع المعياري (16.9 × 19 m) للمعايرة')
    onClose()
  }

  return (
    <div className="modal" onClick={onClose}>
      <div className="sheet sheet-xl" role="dialog" aria-label="شاشة المعايرة والاختبار القياسي" onClick={e => e.stopPropagation()}>
        <div className="wh">
          <span>✓ شاشة المعايرة والاختبار القياسي (Verification & Benchmark Suite)</span>
          <button className="btn" onClick={onClose} aria-label="إغلاق">×</button>
        </div>

        <div className="bar" style={{ marginBottom: 10 }}>
          <button className="btn p sm" disabled={running} onClick={runSuite}>
            {running ? 'جاري تشغيل الاختبارات...' : '▶ إعادة تشغيل الاختبارات القياسية'}
          </button>
          <button className="btn sm" onClick={loadAndRunBenchmark}>
            📐 تحميل وتشغيل المشروع المعياري (16.9×19 m)
          </button>
          {report && (
            <span style={{ marginInlineStart: 'auto', fontSize: 13 }}>
              النتيجة:{' '}
              <b style={{ color: report.failed === 0 ? 'var(--ac)' : 'var(--bad)' }}>
                {report.passed} / {report.checks.length} PASS
              </b>{' '}
              <span className="mut">({report.runMs} ms)</span>
            </span>
          )}
        </div>

        {report && (
          <div className="tbl-box" style={{ maxHeight: '42vh' }}>
            <table>
              <thead>
                <tr>
                  <th>الحالة القياسية</th>
                  <th>المعيار</th>
                  <th>المرجع النظري</th>
                  <th>نتيجة المحرك</th>
                  <th>نسبة الفرق</th>
                  <th>الحالة</th>
                </tr>
              </thead>
              <tbody>
                {report.checks.map(ch => (
                  <tr key={ch.id}>
                    <td><b>{ch.group}</b></td>
                    <td>{ch.title}</td>
                    <td style={{ direction: 'ltr' }}>{ch.expected}</td>
                    <td style={{ direction: 'ltr' }}><b>{ch.actual}</b></td>
                    <td style={{ direction: 'ltr' }}>{ch.errorPct !== null ? `${ch.errorPct.toFixed(3)} %` : '—'}</td>
                    <td>
                      <span className={ch.pass ? 'bdg ok' : 'bdg bad'}>{ch.pass ? 'PASS' : 'FAIL'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <h3 style={{ marginTop: 12 }}>قائمة التحقق للمقارنة المباشرة مع ETABS (مشروع 16.9 × 19 m)</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {ETABS_CHECKLIST.map((item, i) => (
            <label key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                style={{ width: 'auto', marginTop: 3 }}
                checked={checked[i]}
                onChange={e => setChecked(prev => prev.map((v, idx) => (idx === i ? e.target.checked : v)))}
              />
              <span>{item}</span>
            </label>
          ))}
        </div>
      </div>
    </div>
  )
}
