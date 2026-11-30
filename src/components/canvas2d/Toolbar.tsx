import { useUiStore, Tool } from '../../store/useUiStore'

const I = (d: string) => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: d }} />
export const TOOLS: { id: Tool; label: string; icon: JSX.Element }[] = [
  { id: 'select', label: 'تحديد', icon: I('<path d="M5 3l14 8-6 2-2 6z"/>') },
  { id: 'pan', label: 'تحريك (Pan)', icon: I('<path d="M8 12V6a1.5 1.5 0 013 0v5m0-6a1.5 1.5 0 013 0v6m0-4a1.5 1.5 0 013 0v7a6 6 0 01-6 6h-1a6 6 0 01-5-3l-2-4a1.5 1.5 0 012.5-1.5L8 14"/>') },
  { id: 'column', label: 'عمود', icon: I('<rect x="8" y="8" width="8" height="8" fill="currentColor"/><path d="M4 4h4M4 4v4M20 20h-4M20 20v-4"/>') },
  { id: 'beam', label: 'كمرة (نقطتان)', icon: I('<path d="M4 18L20 6"/><circle cx="4" cy="18" r="2" fill="currentColor"/><circle cx="20" cy="6" r="2" fill="currentColor"/>') },
  { id: 'beamQuick', label: 'كمرة سريعة على محور', icon: I('<path d="M3 12h18M7 7v10M17 7v10" stroke-dasharray="2 2"/><path d="M7 12h10" stroke-width="4"/>') },
  { id: 'slabBay', label: 'بلاطة سريعة (باكية)', icon: I('<rect x="4" y="4" width="16" height="16" fill="currentColor" fill-opacity=".25"/><path d="M12 4v16M4 12h16" stroke-dasharray="2 2"/>') },
  { id: 'slabRect', label: 'بلاطة مستطيلة', icon: I('<rect x="4" y="6" width="16" height="12"/>') },
  { id: 'slabPoly', label: 'بلاطة مضلّعة', icon: I('<path d="M5 17l2-11 9-2 4 9-6 6z"/>') },
  { id: 'opening', label: 'فتحة / منور', icon: I('<rect x="4" y="4" width="16" height="16"/><path d="M9 9h6v6H9zM9 15L15 9" />') },
  { id: 'divide', label: 'تقسيم بلاطة عند المحاور', icon: I('<rect x="4" y="4" width="16" height="16"/><path d="M12 2v20M2 12h20" stroke-dasharray="3 2"/>') },
  { id: 'delbay', label: 'حذف باكية', icon: I('<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>') },
]

export default function Toolbar() {
  const { tool, setTool } = useUiStore()
  return (
    <div id="tools" role="toolbar" aria-label="أدوات الرسم">
      {TOOLS.map(t => (
        <button key={t.id} className={tool === t.id ? 'on' : ''} title={t.label} aria-label={t.label} aria-pressed={tool === t.id} onClick={() => setTool(t.id)}>{t.icon}</button>
      ))}
    </div>
  )
}
