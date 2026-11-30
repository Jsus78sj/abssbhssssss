import { useMemo, useState } from 'react'
import { useAnalysisStore } from '../../store/useAnalysisStore'
import { exportTableToCsv } from '../../engine/export/xlsxExport'
import type { BeamStation } from '../../engine/fem/types'

const r2 = (n: number) => Number(n.toFixed(2))
const r3 = (n: number) => Number(n.toFixed(3))

function interpolateStation(stations: BeamStation[], s: number): BeamStation {
  if (!stations.length) return { s: 0, V2: 0, M3: 0, T: 0, Uz: 0 }
  if (s <= stations[0].s) return stations[0]
  const last = stations[stations.length - 1]
  if (s >= last.s) return last
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i], b = stations[i + 1]
    if (s >= a.s && s <= b.s) {
      const span = b.s - a.s
      const t = span > 1e-9 ? (s - a.s) / span : 0
      return {
        s,
        V2: a.V2 + t * (b.V2 - a.V2),
        M3: a.M3 + t * (b.M3 - a.M3),
        T: a.T + t * (b.T - a.T),
        Uz: a.Uz + t * (b.Uz - a.Uz),
      }
    }
  }
  return last
}

function DiagramSvg({
  title,
  unit,
  stations,
  length,
  getter,
  cursorS,
  flipY,
  colorPos,
  colorNeg,
}: {
  title: string
  unit: string
  stations: BeamStation[]
  length: number
  getter: (st: BeamStation) => number
  cursorS: number
  flipY?: boolean
  colorPos: string
  colorNeg: string
}) {
  const W = 580, H = 122, padL = 54, padR = 16, padT = 20, padB = 18
  const plotW = W - padL - padR, plotH = H - padT - padB
  const vals = stations.map(getter)
  const maxAbs = Math.max(1e-3, ...vals.map(Math.abs))
  const vMax = Math.max(...vals), vMin = Math.min(...vals)
  const yZero = padT + plotH * 0.5
  const sx = (s: number) => padL + (s / Math.max(length, 1e-6)) * plotW
  const sy = (v: number) => yZero + ((flipY ? 1 : -1) * (v / maxAbs) * (plotH * 0.42))

  const linePts = stations.map(st => `${sx(st.s).toFixed(1)},${sy(getter(st)).toFixed(1)}`).join(' ')
  const areaPath =
    stations.length > 1
      ? `M ${sx(stations[0].s).toFixed(1)},${yZero.toFixed(1)} ` +
        stations.map(st => `L ${sx(st.s).toFixed(1)},${sy(getter(st)).toFixed(1)}`).join(' ') +
        ` L ${sx(stations[stations.length - 1].s).toFixed(1)},${yZero.toFixed(1)} Z`
      : ''

  const cur = interpolateStation(stations, cursorS)
  const curV = getter(cur)
  const cx = sx(cursorS), cy = sy(curV)

  return (
    <div className="diag-card">
      <div className="diag-hd">
        <b>{title} ({unit})</b>
        <span className="mut">
          Max: <b style={{ color: colorPos }}>{r2(vMax)}</b> · Min: <b style={{ color: colorNeg }}>{r2(vMin)}</b>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block' }}>
        <line x1={padL} y1={yZero} x2={W - padR} y2={yZero} stroke="var(--mut)" strokeWidth="1" strokeDasharray="4 3" />
        <line x1={padL} y1={padT} x2={padL} y2={H - padB} stroke="var(--ln)" strokeWidth="1" />
        <line x1={W - padR} y1={padT} x2={W - padR} y2={H - padB} stroke="var(--ln)" strokeWidth="1" />
        {areaPath && <path d={areaPath} fill={curV >= 0 ? colorPos : colorNeg} fillOpacity="0.2" />}
        <polyline fill="none" stroke={colorPos} strokeWidth="2.2" points={linePts} />
        <line x1={cx} y1={padT} x2={cx} y2={H - padB} stroke="var(--ink)" strokeWidth="1" strokeDasharray="3 2" />
        <circle cx={cx} cy={cy} r="4" fill="var(--bad)" stroke="var(--pn)" strokeWidth="1.5" />
        <text x={padL - 6} y={yZero + 4} textAnchor="end" fontSize="10" fill="var(--mut)">0</text>
        <text x={padL - 6} y={padT + 8} textAnchor="end" fontSize="10" fill="var(--mut)">
          {flipY ? (-maxAbs).toFixed(1) : maxAbs.toFixed(1)}
        </text>
        <text x={padL - 6} y={H - padB} textAnchor="end" fontSize="10" fill="var(--mut)">
          {flipY ? maxAbs.toFixed(1) : (-maxAbs).toFixed(1)}
        </text>
        <text x={cx > W - 125 ? cx - 8 : cx + 8} y={padT + 11} textAnchor={cx > W - 125 ? 'end' : 'start'} fontSize="11" fontWeight="600" fill="var(--ink)">
          {r2(curV)} {unit}
        </text>
      </svg>
    </div>
  )
}

export default function BeamDiagramModal() {
  const an = useAnalysisStore()
  const activeCase = an.results?.cases[an.activeCase]
  const beam = useMemo(
    () => activeCase?.beams.find(b => b.beamId === an.inspectedBeamId) ?? null,
    [activeCase, an.inspectedBeamId],
  )
  const [frac, setFrac] = useState(0.5)

  if (!an.inspectedBeamId || !an.results || !activeCase || !beam) return null

  const cursorS = frac * beam.length
  const cur = interpolateStation(beam.stations, cursorS)

  return (
    <div className="modal" onClick={() => an.inspectBeam(null)}>
      <div className="sheet sheet-lg" role="dialog" aria-label={`مخططات الكمرة ${beam.beamId}`} onClick={e => e.stopPropagation()}>
        <div className="wh">
          <span>📊 مخططات القوى والترخيم — الكمرة {beam.beamId} ({beam.section} · L = {r2(beam.length)} m)</span>
          <button className="btn" onClick={() => an.inspectBeam(null)} aria-label="إغلاق">×</button>
        </div>

        <div className="bar" style={{ marginBottom: 10 }}>
          <label className="db">
            <span>الكمرة</span>
            <select value={beam.beamId} onChange={e => { an.inspectBeam(e.target.value); setFrac(0.5) }}>
              {activeCase.beams.map(b => <option key={b.beamId} value={b.beamId}>{b.beamId} ({b.section})</option>)}
            </select>
          </label>
          <label className="db">
            <span>حالة التحميل</span>
            <select value={an.activeCase} onChange={e => an.setActiveCase(e.target.value)}>
              {an.results.caseOrder.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <button
            className="btn sm"
            style={{ marginInlineStart: 'auto' }}
            onClick={() => exportTableToCsv(
              `${beam.beamId}_${an.activeCase}_stations.csv`,
              ['s (m)', 'M3 (kN.m)', 'V2 (kN)', 'T (kN.m)', 'Uz (mm)'],
              beam.stations.map(st => [r2(st.s), r2(st.M3), r2(st.V2), r2(st.T), r3(st.Uz)]),
            )}
          >
            تصدير محطات CSV
          </button>
        </div>

        <DiagramSvg
          title="عزم الانحناء Moment 3-3 (موجب سفلي = شد سفلي)"
          unit="kN·m"
          stations={beam.stations}
          length={beam.length}
          getter={st => st.M3}
          cursorS={cursorS}
          flipY
          colorPos="#0b6e72"
          colorNeg="#b3261e"
        />
        <DiagramSvg
          title="قوة القص Shear 2-2"
          unit="kN"
          stations={beam.stations}
          length={beam.length}
          getter={st => st.V2}
          cursorS={cursorS}
          colorPos="#1565c0"
          colorNeg="#d84315"
        />
        <DiagramSvg
          title="الترخيم الرأسي Deflection Uz (لأسفل سالب)"
          unit="mm"
          stations={beam.stations}
          length={beam.length}
          getter={st => st.Uz}
          cursorS={cursorS}
          colorPos="#2e7d32"
          colorNeg="#b3261e"
        />
        <DiagramSvg
          title="عزم الالتواء Torsion T"
          unit="kN·m"
          stations={beam.stations}
          length={beam.length}
          getter={st => st.T}
          cursorS={cursorS}
          colorPos="#6a1b9a"
          colorNeg="#6a1b9a"
        />

        <div className="scrubber">
          <div className="kv">
            <span>موضع القياس على طول الكمرة (s)</span>
            <b>s = {r2(cursorS)} m / {r2(beam.length)} m</b>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.005}
            value={frac}
            onChange={e => setFrac(parseFloat(e.target.value))}
          />
          <div className="row" style={{ marginTop: 4, justifyContent: 'space-between' }}>
            <span>M3 = <b>{r2(cur.M3)} kN·m</b></span>
            <span>V2 = <b>{r2(cur.V2)} kN</b></span>
            <span>Uz = <b>{r2(cur.Uz)} mm</b></span>
            <span>T = <b>{r2(cur.T)} kN·m</b></span>
          </div>
        </div>
      </div>
    </div>
  )
}
