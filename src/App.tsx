import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from './store/useProjectStore'
import { useUiStore } from './store/useUiStore'
import { useAnalysisStore } from './store/useAnalysisStore'
import { defaultProject, ecGPa } from './types/model'
import { exportResultsToXlsx } from './engine/export/xlsxExport'
import { exportCalculationReportPdf, openArabicPrintReport } from './engine/export/pdfExport'
import { downloadE2kFile, importProjectFromE2k } from './utils/e2kParser'
import type { BeforeInstallPromptEvent } from './utils/pwa'
import PlanCanvas from './components/canvas2d/PlanCanvas'
import Model3DViewer from './components/viewer3d/Model3DViewer'
import Toolbar from './components/canvas2d/Toolbar'
import DrawBar from './components/canvas2d/DrawBar'
import PropertiesPanel from './components/canvas2d/PropertiesPanel'
import LoadDialogs from './components/canvas2d/LoadDialogs'
import AnalysisPanel from './components/AnalysisPanel'
import DesignPanel from './components/DesignPanel'
import SavedProjectsModal from './components/SavedProjectsModal'
import ResultsTablesModal from './components/results/ResultsTablesModal'
import BeamDiagramModal from './components/results/BeamDiagramModal'
import DesignCalcModal from './components/results/DesignCalcModal'
import VerificationModal from './components/results/VerificationModal'
import { GridEditor, MaterialsEditor, SectionsEditor, LoadsEditor, CombosEditor } from './components/Editors'

const TABS = {
  grid: ['المحاور', GridEditor],
  mat: ['المواد', MaterialsEditor],
  sec: ['القطاعات', SectionsEditor],
  load: ['الأحمال', LoadsEditor],
  combo: ['التراكيب', CombosEditor],
  analysis: ['التحليل', AnalysisPanel],
  design: ['التصميم', DesignPanel],
} as const
type Tab = keyof typeof TABS

function Toast() {
  const t = useUiStore(s => s.toast), [show, setShow] = useState(false)
  useEffect(() => { if (!t) return; setShow(true); const id = setTimeout(() => setShow(false), 3200); return () => clearTimeout(id) }, [t])
  return show && t ? <div className="toast" role="status">{t.msg}</div> : null
}

export default function App() {
  const { project, past, future, undo, redo, update, replace } = useProjectStore()
  const { setDialog, select, fit, notify } = useUiStore()
  const analysis = useAnalysisStore()
  const [tab, setTab] = useState<Tab>('grid')
  const [savedOpen, setSavedOpen] = useState(false)
  const [verifyOpen, setVerifyOpen] = useState(false)
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const e2kFile = useRef<HTMLInputElement>(null)
  const Panel = TABS[tab][1]
  const g = project.grid
  const span = (a: { v: number }[]) => Math.max(...a.map(o => o.v)) - Math.min(...a.map(o => o.v))

  useEffect(() => {
    const onOnline = () => setOnline(true)
    const onOffline = () => setOnline(false)
    const onBip = (e: Event) => {
      e.preventDefault()
      setInstallPrompt(e as BeforeInstallPromptEvent)
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    window.addEventListener('beforeinstallprompt', onBip)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('beforeinstallprompt', onBip)
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable)) return
      const st = useAnalysisStore.getState()
      if (e.key === 'F5') {
        e.preventDefault()
        if (st.status !== 'running') { setTab('analysis'); st.run() }
      } else if (e.key === 'F6' && st.results) {
        e.preventDefault()
        st.setOverlay('Uz')
        st.setViewMode('3d')
        notify('عرض الشكل المشوّه ثلاثي الأبعاد (F6)')
      } else if (e.key === 'F8' && st.results) {
        e.preventDefault()
        st.setShowDesign(false)
        st.setBeamOverlay(st.beamOverlay === 'M3' ? 'V2' : 'M3')
        st.setViewMode('2d')
        notify(st.beamOverlay === 'M3' ? 'عرض قص الكمرات Shear 2-2 (F8)' : 'عرض عزوم الكمرات Moment 3-3 (F8)')
      } else if (e.key === 'F9' && st.results) {
        e.preventDefault()
        setTab('design')
        st.runDesign()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 't' && st.results) {
        e.preventDefault()
        st.setTablesOpen(!st.tablesOpen)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [notify])

  const save = () => {
    const b = new Blob([JSON.stringify({ app: 'etabs-web-bs8110', v: 6, project }, null, 1)], { type: 'application/json' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = (project.name || 'project') + '.json'; a.click()
    URL.revokeObjectURL(a.href)
  }
  const open = async (f?: File) => {
    if (!f) return
    try {
      const o = JSON.parse(await f.text()); const p = o.project ?? o
      if (!p.grid || !p.materials) throw new Error('bad')
      const d = defaultProject()
      if (useAnalysisStore.getState().locked) useAnalysisStore.getState().unlock()
      replace({ ...d, ...p, elements: { ...d.elements, ...(p.elements ?? {}) } }); select([]); setTimeout(fit, 50)
    } catch { alert('ملف JSON غير صالح') }
  }
  const openE2k = async (f?: File) => {
    if (!f) return
    try {
      const rep = importProjectFromE2k(await f.text())
      if (useAnalysisStore.getState().locked) useAnalysisStore.getState().unlock()
      replace(rep.project); select([]); setTimeout(fit, 50)
      notify(`تم استيراد .e2k (${rep.counts.slabs} بلاطة · ${rep.counts.beams} كمرة · ${rep.counts.columns} عمود)`)
    } catch { alert('ملف .e2k غير صالح') }
  }

  const guardLock = (fn: () => void) => {
    if (analysis.locked) return notify('النموذج مقفل بعد التحليل — اضغط "فك القفل" للتعديل')
    fn()
  }

  const triggerInstall = async () => {
    if (!installPrompt) return
    await installPrompt.prompt()
    const choice = await installPrompt.userChoice
    if (choice.outcome === 'accepted') notify('تم تثبيت التطبيق على جهازك للعمل أوفلاين')
    setInstallPrompt(null)
  }

  return (
    <>
      <header>
        <b>ETABS Web · BS 8110</b>
        <button onClick={() => {
          if (!project.elements.slabs.length && !project.elements.beams.length || confirm('سيُستبدل المشروع الحالي. متابعة؟')) {
            if (analysis.locked) analysis.unlock()
            replace(defaultProject()); select([]); setTimeout(fit, 50)
          }
        }}>مشروع جديد</button>
        <button onClick={() => setSavedOpen(true)} title="مشاريعي المحفوظة محلياً (IndexedDB)">💾 مشاريعي</button>
        <button onClick={save}>JSON ⬇</button>
        <button onClick={() => file.current?.click()}>JSON ⬆</button>
        <button onClick={() => { downloadE2kFile(project); notify('تم تصدير ملف ETABS (.e2k)') }} title="تصدير المشروع إلى ملف ETABS .e2k">.e2k ⬇</button>
        <button onClick={() => e2kFile.current?.click()} title="استيراد نموذج من ملف ETABS .e2k">.e2k ⬆</button>
        <button onClick={() => guardLock(undo)} disabled={!past.length || analysis.locked} aria-label="تراجع" title="Ctrl+Z">↶</button>
        <button onClick={() => guardLock(redo)} disabled={!future.length || analysis.locked} aria-label="إعادة" title="Ctrl+Y">↷</button>
        <button onClick={() => guardLock(() => setDialog('shellLoad'))} disabled={analysis.locked}>حمل بلاطة</button>
        <button onClick={() => guardLock(() => setDialog('beamLoad'))} disabled={analysis.locked}>حمل كمرة</button>
        <button
          className="run"
          disabled={analysis.status === 'running'}
          onClick={() => { setTab('analysis'); analysis.run() }}
          title="تشغيل التحليل الإنشائي (F5)"
        >
          {analysis.status === 'running' ? `جاري الحل ${analysis.progress?.pct ?? 0}%` : '▶ Run Analysis'}
        </button>
        {analysis.locked && (
          <button onClick={() => analysis.unlock()} title="فك قفل النموذج للتعديل">🔒 فك القفل</button>
        )}
        {analysis.results && (
          <>
            <button
              className={analysis.showDesign ? 'run' : ''}
              onClick={() => { setTab('design'); analysis.runDesign() }}
              title="تصميم الخرسانة المسلحة وفق BS 8110-97 (F9)"
            >
              🧱 تصميم BS 8110
            </button>
            <button onClick={() => analysis.setTablesOpen(true)} title="عرض جداول النتائج والتسليح (Ctrl+T)">📋 جداول</button>
            <button
              onClick={() => {
                exportResultsToXlsx(project, analysis.results!, analysis.activeCase, undefined, analysis.design)
                notify('تم تصدير ملف Excel (.xlsx) شامل جداول التحليل والتصميم')
              }}
              title="تصدير جميع الجداول إلى Excel (.xlsx)"
            >
              ⬇ Excel
            </button>
            <button
              onClick={() => {
                exportCalculationReportPdf(project, analysis.results!, analysis.design, analysis.activeCase)
                notify('تم توليد وتحميل التقرير الحسابي PDF بنجاح')
              }}
              title="توليد تقرير حسابي هندسي PDF"
            >
              📄 PDF
            </button>
            <button
              onClick={() => openArabicPrintReport(project, analysis.results!, analysis.design, analysis.activeCase)}
              title="فتح تقرير عربي منسّق للطباعة أو الحفظ كـ PDF"
            >
              🖨 طباعة عربي
            </button>
          </>
        )}
        <button onClick={() => setVerifyOpen(true)} title="شاشة المعايرة والاختبار القياسي (Benchmark Suite)">✓ معايرة</button>
        {installPrompt && (
          <button className="run" onClick={() => void triggerInstall()} title="تثبيت كتطبيق أوفلاين (PWA)">📲 تثبيت</button>
        )}
        {!online && <span className="bdg ok" title="يعمل التطبيق بالكامل بدون إنترنت">أوفلاين ✓</span>}
        <input ref={file} type="file" accept=".json" hidden onChange={e => { void open(e.target.files?.[0]); e.target.value = '' }} />
        <input ref={e2kFile} type="file" accept=".e2k,.txt" hidden onChange={e => { void openE2k(e.target.files?.[0]); e.target.value = '' }} />
      </header>
      <main>
        <section id="ws" className="pn">
          <p className="mut" style={{ margin: '0 0 6px' }}>
            المسقط: {span(g.x).toFixed(2)} × {span(g.y).toFixed(2)} m · Ec = {ecGPa(project.materials.fcu).toFixed(1)} GPa · {project.elements.slabs.length} بلاطة · {project.elements.beams.length} كمرة · {project.elements.columns.length} عمود
            {analysis.locked && analysis.results && ` · 🔒 مقفل (${analysis.results.stats.nodes} عقدة · F6 ثلاثي الأبعاد · F8 كمرات · F9 تصميم · Ctrl+T جداول)`}
          </p>
          <DrawBar />
          {analysis.viewMode === '2d' && <PlanCanvas />}
          {analysis.viewMode === '3d' && <Model3DViewer />}
          {analysis.viewMode === 'split' && (
            <div className="ws-split">
              <PlanCanvas />
              <Model3DViewer />
            </div>
          )}
        </section>
        <Toolbar />
        <aside id="exp" className="pn">
          <input value={project.name} disabled={analysis.locked} onChange={e => update(d => { d.name = e.target.value }, 'name')} aria-label="اسم المشروع" />
          <div className="tabs" style={{ marginTop: 10 }}>
            {(Object.keys(TABS) as Tab[]).map(k => (
              <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{TABS[k][0]}</button>
            ))}
          </div>
          <Panel />
        </aside>
        <aside id="prp" className="pn"><PropertiesPanel /></aside>
      </main>
      <LoadDialogs />
      <SavedProjectsModal open={savedOpen} onClose={() => setSavedOpen(false)} />
      <ResultsTablesModal />
      <BeamDiagramModal />
      <DesignCalcModal />
      <VerificationModal open={verifyOpen} onClose={() => setVerifyOpen(false)} />
      <Toast />
    </>
  )
}
