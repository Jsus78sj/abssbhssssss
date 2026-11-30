import { useCallback, useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../../store/useProjectStore'
import { useUiStore, Tool } from '../../store/useUiStore'
import { useAnalysisStore } from '../../store/useAnalysisStore'
import { downloadCanvasPng } from '../../engine/export/xlsxExport'
import { buildCornerField, evalCorner, evalInElement, fieldLabel, fieldUnit, woodArmerSigned } from '../../engine/fem/fieldUtils'
import type { Project, Pt } from '../../types/model'
import * as G from '../../engine/geometry'

/* ───────────── helpers ───────────── */
interface View { s: number; ox: number; oy: number }
interface Hit { kind: 'column' | 'beam' | 'slab' | 'opening'; id: string }
interface HoverTip {
  sx: number
  sy: number
  x: number
  y: number
  slabId: string
  caseName: string
  m11: number
  m22: number
  m12: number
  mxS: number
  myS: number
  v13: number
  v23: number
  vmax: number
  uz: number
}

const col = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#888'
const nextId = (pre: string, ids: string[]) => pre + (Math.max(0, ...ids.filter(i => i.startsWith(pre)).map(i => parseInt(i.slice(pre.length)) || 0)) + 1)
const axesOf = (p: Project) => ({ xs: p.grid.x.map(a => a.v), ys: p.grid.y.map(a => a.v) })
const snapCtx = (p: Project): G.SnapCtx => ({ ...axesOf(p), ...p.elements })

export const HINTS: Record<Tool, string> = {
  select: 'انقر لتحديد عنصر، اسحب لتحديد عدة عناصر — انقر بالزر الأيمن أو نقراً مزدوجاً على كمرة لمخططاتها',
  pan: 'اسحب لتحريك المسقط',
  column: 'انقر على تقاطع محاور أو أي نقطة لإضافة عمود',
  beam: 'انقر نقطة البداية ثم نقطة النهاية',
  beamQuick: 'انقر على قطعة محور بين تقاطعين لرسم كمرة عليها',
  slabBay: 'انقر داخل أي باكية بين المحاور لإنشاء بلاطة',
  slabRect: 'انقر زاويتين متقابلتين للبلاطة المستطيلة',
  slabPoly: 'انقر الرؤوس، وأغلق بالنقر على أول نقطة أو Enter / نقر مزدوج',
  opening: 'انقر زاويتين متقابلتين لفتحة داخل بلاطة',
  divide: 'انقر بلاطة لتقسيمها عند المحاور المارة بها',
  delbay: 'انقر بلاطة (باكية) لحذفها',
}

/* ───────────── component ───────────── */
export default function PlanCanvas() {
  const project = useProjectStore(s => s.project)
  const update = useProjectStore(s => s.update)
  const ui = useUiStore()
  const analysis = useAnalysisStore()
  const wrap = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState({ x: 0, y: 0, kind: '', hover: '' })
  const [tip, setTip] = useState<HoverTip | null>(null)
  const [draftLen, setDraftLen] = useState(0)
  const [manual, setManual] = useState(false)
  const lastTap = useRef<{ t: number; id: string }>({ t: 0, id: '' })

  // all mutable interaction state lives in refs; React only triggers redraws
  const R = useRef({
    view: { s: 30, ox: 60, oy: 400 } as View, size: { w: 0, h: 0, dpr: 1 }, fitted: false,
    cursor: null as Pt | null, snap: null as { p: Pt; kind: G.SnapKind } | null,
    draft: [] as Pt[], box: null as null | { a: [number, number]; b: [number, number] },
    ptrs: new Map<number, [number, number]>(), down: null as null | { x: number; y: number; moved: boolean; pan: boolean; btn: number; shift: boolean },
    pinch: null as null | { d: number; s: number }, space: false, raf: 0, hover: null as Hit | null, pat: null as CanvasPattern | null,
  })
  const live = useRef({ project, ui }); live.current = { project, ui }

  const schedule = useCallback(() => {
    const r = R.current; if (r.raf) return
    r.raf = requestAnimationFrame(() => { r.raf = 0; draw() })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /* ── coordinate transforms ── */
  const w2s = (p: Pt): [number, number] => { const v = R.current.view; return [v.ox + p[0] * v.s, v.oy - p[1] * v.s] }
  const s2w = (x: number, y: number): Pt => { const v = R.current.view; return [(x - v.ox) / v.s, (v.oy - y) / v.s] }

  /* ── view control ── */
  const fitView = useCallback(() => {
    const { project: p } = live.current, r = R.current; const { w, h } = r.size; if (!w) return
    const pts: Pt[] = [...p.grid.x.flatMap(a => p.grid.y.map(b => [a.v, b.v] as Pt)), ...p.elements.slabs.flatMap(s => s.pts), ...p.elements.columns.map(c => [c.x, c.y] as Pt)]
    if (!pts.length) return
    const bb = G.bbox(pts), mL = 70, mR = 100, mT = 70, mB = 44
    const bw = Math.max(bb.x1 - bb.x0, 1), bh = Math.max(bb.y1 - bb.y0, 1)
    const s = Math.max(2, Math.min((w - mL - mR) / bw, (h - mT - mB) / bh))
    r.view = { s, ox: mL + (w - mL - mR - bw * s) / 2 - bb.x0 * s, oy: mT + (h - mT - mB - bh * s) / 2 + bb.y1 * s }
    schedule()
  }, [schedule])
  const zoomAt = (f: number, cx: number, cy: number) => {
    const r = R.current, v = r.view, s = Math.max(1, Math.min(2000, v.s * f)), k = s / v.s
    r.view = { s, ox: cx - (cx - v.ox) * k, oy: cy - (cy - v.oy) * k }; schedule()
  }

  /* ── hit testing ── */
  const hitTest = (w: Pt, tol: number): Hit | null => {
    const { elements: e } = live.current.project, sec = live.current.project.sections
    for (const c of e.columns) {
      const cs = sec.columns.find(s => s.name === c.section)
      if (Math.abs(w[0] - c.x) <= Math.max((cs?.b ?? 300) / 2000, tol) && Math.abs(w[1] - c.y) <= Math.max((cs?.h ?? 300) / 2000, tol)) return { kind: 'column', id: c.id }
    }
    for (const b of e.beams) {
      const [a, z] = G.beamLine(b), bs = sec.beams.find(s => s.name === b.section)
      if (G.segDist(w, a, z).d <= Math.max(tol, (bs?.b ?? 300) / 2000)) return { kind: 'beam', id: b.id }
    }
    for (const o of e.openings) if (G.pointInPoly(w, o.pts)) return { kind: 'opening', id: o.id }
    const hs = e.slabs.filter(s => G.pointInPoly(w, s.pts)).sort((a, b) => G.polyArea(a.pts) - G.polyArea(b.pts))
    return hs.length ? { kind: 'slab', id: hs[0].id } : null
  }
  const inBox = (box: { a: Pt; b: Pt }): string[] => {
    const x0 = Math.min(box.a[0], box.b[0]), x1 = Math.max(box.a[0], box.b[0]), y0 = Math.min(box.a[1], box.b[1]), y1 = Math.max(box.a[1], box.b[1])
    const ins = (p: Pt) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1
    const { elements: e } = live.current.project
    return [
      ...e.columns.filter(c => ins([c.x, c.y])).map(c => c.id),
      ...e.beams.filter(b => { const [a, z] = G.beamLine(b); return ins(a) || ins(z) || ins([(a[0] + z[0]) / 2, (a[1] + z[1]) / 2]) }).map(b => b.id),
      ...e.slabs.filter(s => ins(G.centroid(s.pts))).map(s => s.id),
      ...e.openings.filter(o => ins(G.centroid(o.pts))).map(o => o.id),
    ]
  }

  /** Sample smooth interpolated slab forces & deflection at world point w */
  const probeSlabAt = (sx: number, sy: number, w: Pt): HoverTip | null => {
    const anSt = useAnalysisStore.getState()
    const anCase = anSt.results?.cases[anSt.activeCase]
    if (!anSt.results || !anCase) return null
    const { nodes, shells } = anSt.results.mesh
    for (let i = 0; i < shells.length; i++) {
      const sh = shells[i]
      const pts = sh.nodes.map(nd => [nodes[nd].x, nodes[nd].y] as Pt)
      if (G.pointInPoly(w, pts)) {
        // slab-wise discontinuous corner values (same field the contour draws) — falls back to nodal if absent
        const cf = anCase.cornerFields, nn = sh.nodes.length
        const m11 = cf ? evalCorner(w[0], w[1], pts, cf.M11, i, nn) : evalInElement(w[0], w[1], pts, sh.nodes, anCase.nodalM11)
        const m22 = cf ? evalCorner(w[0], w[1], pts, cf.M22, i, nn) : evalInElement(w[0], w[1], pts, sh.nodes, anCase.nodalM22)
        const m12 = cf ? evalCorner(w[0], w[1], pts, cf.M12, i, nn) : evalInElement(w[0], w[1], pts, sh.nodes, anCase.nodalM12)
        const v13 = cf ? evalCorner(w[0], w[1], pts, cf.V13, i, nn) : evalInElement(w[0], w[1], pts, sh.nodes, anCase.nodalV13)
        const v23 = cf ? evalCorner(w[0], w[1], pts, cf.V23, i, nn) : evalInElement(w[0], w[1], pts, sh.nodes, anCase.nodalV23)
        const uz = evalInElement(w[0], w[1], pts, sh.nodes, anCase.nodalW)
        return {
          sx,
          sy,
          x: w[0],
          y: w[1],
          slabId: sh.slabId,
          caseName: anCase.name,
          m11,
          m22,
          m12,
          mxS: woodArmerSigned(m11, m12),
          myS: woodArmerSigned(m22, m12),
          v13,
          v23,
          vmax: Math.hypot(v13, v23),
          uz,
        }
      }
    }
    return null
  }

  /* ── model edits ── */
  const defaultsOf = (p: Project) => {
    const d = live.current.ui.defaults, S = p.sections
    return { ...d, slab: S.slabs.find(s => s.name === d.slab)?.name ?? S.slabs[0]?.name ?? '', beam: S.beams.find(s => s.name === d.beam)?.name ?? S.beams[0]?.name ?? '', column: S.columns.find(s => s.name === d.column)?.name ?? S.columns[0]?.name ?? '' }
  }
  const addSlab = (pts: Pt[]) => {
    const poly = G.clean(G.ccw(pts)); if (poly.length < 3 || G.polyArea(poly) < 1e-4) return useUiStore.getState().notify('شكل البلاطة غير صالح')
    const d = defaultsOf(live.current.project); let id = ''
    update(p => { id = nextId('S', p.elements.slabs.map(s => s.id)); p.elements.slabs.push({ id, pts: poly, section: d.slab, sdl: d.sdl, live: d.live }) })
    useUiStore.getState().select([id])
  }
  const addBeam = (p1: Pt, p2: Pt) => {
    if (G.same(p1, p2)) return useUiStore.getState().notify('نقطتا الكمرة متطابقتان')
    const dup = live.current.project.elements.beams.some(b => (G.same(b.p1, p1) && G.same(b.p2, p2)) || (G.same(b.p1, p2) && G.same(b.p2, p1)))
    if (dup) return useUiStore.getState().notify('توجد كمرة في هذا الموضع بالفعل')
    const d = defaultsOf(live.current.project); let id = ''
    update(p => { id = nextId('B', p.elements.beams.map(b => b.id)); p.elements.beams.push({ id, p1, p2, offset: d.offset, section: d.beam, lineLoad: 0 }) })
    useUiStore.getState().select([id])
  }
  const deleteIds = (ids: string[]) => {
    if (!ids.length) return
    if (useAnalysisStore.getState().locked) return useUiStore.getState().notify('النموذج مقفل بعد التحليل — اضغط "فك القفل" للتعديل')
    update(p => {
      const e = p.elements, k = new Set(ids)
      e.columns = e.columns.filter(x => !k.has(x.id)); e.beams = e.beams.filter(x => !k.has(x.id))
      e.slabs = e.slabs.filter(x => !k.has(x.id)); e.openings = e.openings.filter(x => !k.has(x.id))
    })
    useUiStore.getState().select([])
  }

  /* ── tool clicks ── */
  const click = (sx: number, sy: number, shift: boolean) => {
    const st = useUiStore.getState()
    if (useAnalysisStore.getState().locked && st.tool !== 'select' && st.tool !== 'pan') {
      st.notify('النموذج مقفل بعد التحليل — اضغط "فك القفل" للتعديل')
      return
    }
    const { project: p } = live.current, r = R.current
    const tol = 12 / r.view.s, raw = s2w(sx, sy), { xs, ys } = axesOf(p)
    const sn = G.snapPoint(raw, tol, snapCtx(p), st.snap).p
    const draft = r.draft, setD = (d: Pt[]) => { r.draft = d; setDraftLen(d.length) }
    const two = (done: (a: Pt, b: Pt) => void) => { if (!draft.length) setD([sn]); else { const a = draft[0]; setD([]); done(a, sn) } }
    switch (st.tool) {
      case 'select': {
        const h = hitTest(raw, tol)
        if (!h) { if (!shift) st.select([]) } else if (shift) st.select(st.selection.includes(h.id) ? st.selection.filter(i => i !== h.id) : [...st.selection, h.id]); else st.select([h.id])
        break
      }
      case 'column': {
        if (p.elements.columns.some(c => G.same([c.x, c.y], sn, 1e-3))) return st.notify('يوجد عمود في هذه النقطة بالفعل')
        const d = defaultsOf(p); let id = ''
        update(q => { id = nextId('C', q.elements.columns.map(c => c.id)); q.elements.columns.push({ id, x: sn[0], y: sn[1], section: d.column }) })
        st.select([id]); break
      }
      case 'beam': two((a, b) => addBeam(a, b)); break
      case 'beamQuick': {
        const seg = G.gridSegmentAt(raw, xs, ys, tol * 1.5)
        if (!seg) return st.notify('انقر قريباً من خط محور')
        addBeam(seg[0], seg[1]); break
      }
      case 'slabBay': {
        const bay = G.bayAt(raw, xs, ys); if (!bay) return st.notify('خارج حدود المحاور')
        const c: Pt = [(bay.x0 + bay.x1) / 2, (bay.y0 + bay.y1) / 2]
        if (p.elements.slabs.some(s => G.pointInPoly(c, s.pts))) return st.notify('توجد بلاطة في هذه الباكية بالفعل')
        addSlab(G.rectPoly([bay.x0, bay.y0], [bay.x1, bay.y1])); break
      }
      case 'slabRect': two((a, b) => addSlab(G.rectPoly(a, b))); break
      case 'slabPoly': {
        if (draft.length >= 3 && Math.hypot(w2s(draft[0])[0] - sx, w2s(draft[0])[1] - sy) < 14) { const d = [...draft]; setD([]); addSlab(d) } else if (!draft.length || !G.same(draft[draft.length - 1], sn)) setD([...draft, sn])
        break
      }
      case 'opening': two((a, b) => {
        const poly = G.rectPoly(a, b)
        if (G.polyArea(poly) < 1e-4) return st.notify('أبعاد الفتحة صغيرة جداً')
        if (!p.elements.slabs.some(s => G.pointInPoly(G.centroid(poly), s.pts))) return st.notify('ارسم الفتحة داخل بلاطة')
        let id = ''; update(q => { id = nextId('O', q.elements.openings.map(o => o.id)); q.elements.openings.push({ id, pts: poly }) }); st.select([id])
      }); break
      case 'divide': {
        const s = p.elements.slabs.filter(q => G.pointInPoly(raw, q.pts)).sort((a, b) => G.polyArea(a.pts) - G.polyArea(b.pts))[0]
        if (!s) return st.notify('انقر داخل بلاطة')
        const parts = G.splitAtGrid(s.pts, xs, ys)
        if (parts.length < 2) return st.notify('لا يمر أي محور داخل هذه البلاطة')
        const ids: string[] = []
        update(q => {
          const i = q.elements.slabs.findIndex(x => x.id === s.id), base = q.elements.slabs[i]
          const ex = q.elements.slabs.map(x => x.id)
          const made = parts.map((pts, k) => { const id = k === 0 ? base.id : nextId('S', ex); if (k) ex.push(id); ids.push(id); return { ...base, id, pts } })
          q.elements.slabs.splice(i, 1, ...made)
        })
        st.select(ids); st.notify(`قُسّمت البلاطة إلى ${parts.length} بلاطات`); break
      }
      case 'delbay': {
        const s = p.elements.slabs.filter(q => G.pointInPoly(raw, q.pts)).sort((a, b) => G.polyArea(a.pts) - G.polyArea(b.pts))[0]
        if (!s) return st.notify('انقر داخل بلاطة')
        const gone = p.elements.openings.filter(o => G.pointInPoly(G.centroid(o.pts), s.pts) && !p.elements.slabs.some(q => q.id !== s.id && G.pointInPoly(G.centroid(o.pts), q.pts))).map(o => o.id)
        deleteIds([s.id, ...gone]); break
      }
    }
    schedule()
  }

  /* ── drawing ── */
  function draw() {
    const c = cv.current, r = R.current; if (!c) return
    const { project: p, ui: u } = live.current, ctx = c.getContext('2d')!, { w, h, dpr } = r.size, v = r.view
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h)
    const C = { bg: col('--pn'), ink: col('--ink'), mut: col('--mut'), ln: col('--ln'), ac: col('--ac'), bad: col('--bad') }
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h)
    const X = [...p.grid.x].sort((a, b) => a.v - b.v), Y = [...p.grid.y].sort((a, b) => a.v - b.v)
    if (X.length < 2 || Y.length < 2) return
    const [gx0, gy0] = w2s([X[0].v, Y[0].v]), [gx1, gy1] = w2s([X[X.length - 1].v, Y[Y.length - 1].v])
    const sel = new Set(u.selection), hov = r.hover
    const path = (pts: Pt[]) => { ctx.beginPath(); pts.forEach((q, i) => { const [x, y] = w2s(q); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y) }); ctx.closePath() }
    const alpha = (hex: string, a: number) => { ctx.globalAlpha = a; return hex }

    // grid lines
    ctx.lineWidth = 1; ctx.setLineDash([8, 4]); ctx.strokeStyle = C.mut; ctx.globalAlpha = 0.45
    ctx.beginPath()
    for (const a of X) { const [x] = w2s([a.v, 0]); ctx.moveTo(x, gy0 + 16); ctx.lineTo(x, gy1 - 16) }
    for (const a of Y) { const [, y] = w2s([0, a.v]); ctx.moveTo(gx0 - 16, y); ctx.lineTo(gx1 + 16, y) }
    ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1

    // slabs base fill
    const slabCol = (s: Project['elements']['slabs'][number]) => (p.sections.slabs.find(q => q.name === s.section) ? C.ac : C.bad)
    for (const s of p.elements.slabs) {
      path(s.pts)
      if (u.showFill) { ctx.fillStyle = alpha(slabCol(s), sel.has(s.id) ? 0.34 : hov?.id === s.id ? 0.26 : 0.16); ctx.fill(); ctx.globalAlpha = 1 }
      ctx.strokeStyle = C.ac; ctx.lineWidth = sel.has(s.id) ? 2.5 : 1; ctx.globalAlpha = sel.has(s.id) ? 1 : 0.6; ctx.stroke(); ctx.globalAlpha = 1
    }

    // FEM smooth nodal color contours & mesh overlay (Phase 4)
    const an = useAnalysisStore.getState()
    const activeCase = an.results?.cases[an.activeCase]
    if (an.results && activeCase) {
      const { nodes, shells } = an.results.mesh
      if (!an.showDesign && an.overlay !== 'none' && activeCase.shells.length) {
        // per-element corner values: contours are discontinuous across beam lines / slab edges (Phase 4)
        const cField = buildCornerField(activeCase, an.overlay, shells)
        let vMin = Infinity, vMax = -Infinity
        for (let i = 0; i < shells.length; i++) for (let k = 0; k < shells[i].nodes.length; k++) {
          const val = cField[4 * i + k]
          if (val < vMin) vMin = val
          if (val > vMax) vMax = val
        }
        const spanV = Math.max(vMax - vMin, 1e-6)
        const colorOf = (val: number) => {
          const t = Math.max(0, Math.min(1, (val - vMin) / spanV))
          const hue = (1 - t) * 240
          return `hsla(${hue.toFixed(0)}, 84%, 50%, 0.74)`
        }
        // Adaptive smooth bilinear sub-grid per Q4 (3x3 or 4x4) and barycentric sub-triangles per T3
        const N = shells.length > 1800 ? 3 : 4
        for (let i = 0; i < shells.length; i++) {
          const sh = shells[i]
          if (sh.nodes.length === 4) {
            const [n0, n1, n2, n3] = sh.nodes
            const p0 = nodes[n0], p1 = nodes[n1], p2 = nodes[n2], p3 = nodes[n3]
            const f0 = cField[4 * i], f1 = cField[4 * i + 1], f2 = cField[4 * i + 2], f3 = cField[4 * i + 3]
            const ptAt = (uu: number, vv: number): Pt => [
              (1 - uu) * (1 - vv) * p0.x + uu * (1 - vv) * p1.x + uu * vv * p2.x + (1 - uu) * vv * p3.x,
              (1 - uu) * (1 - vv) * p0.y + uu * (1 - vv) * p1.y + uu * vv * p2.y + (1 - uu) * vv * p3.y,
            ]
            for (let a = 0; a < N; a++) {
              const u0 = a / N, u1 = (a + 1) / N, um = 0.5 * (u0 + u1)
              for (let b = 0; b < N; b++) {
                const v0 = b / N, v1 = (b + 1) / N, vm = 0.5 * (v0 + v1)
                const fv = (1 - um) * (1 - vm) * f0 + um * (1 - vm) * f1 + um * vm * f2 + (1 - um) * vm * f3
                path([ptAt(u0, v0), ptAt(u1, v0), ptAt(u1, v1), ptAt(u0, v1)])
                ctx.fillStyle = colorOf(fv)
                ctx.fill()
              }
            }
          } else {
            const [n0, n1, n2] = sh.nodes
            const p0 = nodes[n0], p1 = nodes[n1], p2 = nodes[n2]
            const f0 = cField[4 * i], f1 = cField[4 * i + 1], f2 = cField[4 * i + 2]
            const ptT = (r1: number, r2: number): Pt => {
              const r0 = 1 - r1 - r2
              return [r0 * p0.x + r1 * p1.x + r2 * p2.x, r0 * p0.y + r1 * p1.y + r2 * p2.y]
            }
            const fT = (r1: number, r2: number) => (1 - r1 - r2) * f0 + r1 * f1 + r2 * f2
            const S = 3
            for (let a = 0; a < S; a++) {
              for (let b = 0; b < S - a; b++) {
                const a0 = a / S, a1 = (a + 1) / S, b0 = b / S, b1 = (b + 1) / S
                path([ptT(a0, b0), ptT(a1, b0), ptT(a0, b1)])
                ctx.fillStyle = colorOf(fT((a0 + a1 + a0) / 3, (b0 + b0 + b1) / 3))
                ctx.fill()
                if (a + b + 1 < S) {
                  path([ptT(a1, b0), ptT(a1, b1), ptT(a0, b1)])
                  ctx.fillStyle = colorOf(fT((a1 + a1 + a0) / 3, (b0 + b1 + b1) / 3))
                  ctx.fill()
                }
              }
            }
          }
        }
        // Color legend bar (min / mid / max + unit)
        const lx = 12, ly = h - 38, lw = 210, lh = 10
        const grad = ctx.createLinearGradient(lx, 0, lx + lw, 0)
        grad.addColorStop(0, 'hsl(240,84%,50%)')
        grad.addColorStop(0.25, 'hsl(180,84%,50%)')
        grad.addColorStop(0.5, 'hsl(120,84%,50%)')
        grad.addColorStop(0.75, 'hsl(60,84%,50%)')
        grad.addColorStop(1, 'hsl(0,84%,50%)')
        ctx.fillStyle = C.bg; ctx.globalAlpha = 0.92; ctx.fillRect(lx - 6, ly - 18, lw + 12, 42); ctx.globalAlpha = 1
        ctx.strokeStyle = C.ln; ctx.lineWidth = 1; ctx.strokeRect(lx - 6, ly - 18, lw + 12, 42)
        ctx.fillStyle = grad; ctx.fillRect(lx, ly, lw, lh)
        const unit = fieldUnit(an.overlay)
        ctx.fillStyle = C.ink; ctx.font = '600 10px system-ui'; ctx.textAlign = 'left'
        ctx.fillText(`${fieldLabel(an.overlay)} [${unit}] (${activeCase.name})`, lx, ly - 5)
        ctx.font = '10px system-ui'; ctx.fillStyle = C.mut
        ctx.textAlign = 'left'; ctx.fillText(vMin.toFixed(2), lx, ly + lh + 11)
        ctx.textAlign = 'center'; ctx.fillText((0.5 * (vMin + vMax)).toFixed(2), lx + lw * 0.5, ly + lh + 11)
        ctx.textAlign = 'right'; ctx.fillText(vMax.toFixed(2), lx + lw, ly + lh + 11)
      }
      if (an.showMesh) {
        ctx.strokeStyle = C.ink; ctx.lineWidth = 0.55; ctx.globalAlpha = 0.28
        for (const sh of shells) {
          path(sh.nodes.map(nd => [nodes[nd].x, nodes[nd].y] as Pt))
          ctx.stroke()
        }
        ctx.globalAlpha = 1
      }
    }

    // openings (hatched on top of contours so voids stay completely clean & uncolored)
    if (!r.pat) {
      const pc = document.createElement('canvas'); pc.width = pc.height = 8; const q = pc.getContext('2d')!
      q.strokeStyle = col('--mut'); q.lineWidth = 1; q.beginPath(); q.moveTo(0, 8); q.lineTo(8, 0); q.moveTo(-2, 2); q.lineTo(2, -2); q.moveTo(6, 10); q.lineTo(10, 6); q.stroke(); r.pat = ctx.createPattern(pc, 'repeat')
    }
    for (const o of p.elements.openings) {
      path(o.pts); ctx.fillStyle = C.bg; ctx.fill(); ctx.fillStyle = r.pat!; ctx.fill()
      ctx.strokeStyle = sel.has(o.id) ? C.ac : C.bad; ctx.lineWidth = sel.has(o.id) ? 2.5 : 1.3; ctx.stroke()
    }

    // Phase 5: BS 8110 Design Overlay fill on slabs (green=PASS, amber=WARN, red=FAIL/O/S)
    const des = an.showDesign ? an.design : null
    const slabDesMap = des ? new Map(des.slabs.map(s => [s.slabId, s])) : null
    const beamDesMap = des ? new Map(des.beams.map(b => [b.beamId, b])) : null
    const colDesMap = des ? new Map(des.columns.map(c => [c.columnId, c])) : null
    const statusFill = (st?: 'PASS' | 'WARN' | 'FAIL') =>
      st === 'FAIL' ? 'rgba(179,38,30,0.28)' : st === 'WARN' ? 'rgba(230,126,34,0.26)' : 'rgba(22,138,72,0.22)'
    const statusStroke = (st?: 'PASS' | 'WARN' | 'FAIL') =>
      st === 'FAIL' ? '#b3261e' : st === 'WARN' ? '#d97706' : '#15803d'

    if (slabDesMap) {
      for (const s of p.elements.slabs) {
        const sd = slabDesMap.get(s.id)
        if (!sd) continue
        path(s.pts)
        ctx.fillStyle = statusFill(sd.status)
        ctx.fill()
        ctx.strokeStyle = statusStroke(sd.status)
        ctx.lineWidth = sd.status === 'FAIL' ? 2.4 : 1.5
        ctx.stroke()
      }
      // Keep openings clean on top of design fill
      for (const o of p.elements.openings) {
        path(o.pts); ctx.fillStyle = C.bg; ctx.fill(); ctx.fillStyle = r.pat!; ctx.fill()
        ctx.strokeStyle = C.bad; ctx.lineWidth = 1.3; ctx.stroke()
      }
    }

    // beams
    for (const b of p.elements.beams) {
      const [a, z] = G.beamLine(b).map(w2s), bs = p.sections.beams.find(q => q.name === b.section)
      ctx.lineCap = 'butt'; ctx.lineWidth = Math.max(2.5, ((bs?.b ?? 300) / 1000) * v.s)
      const bDes = beamDesMap?.get(b.id)
      ctx.strokeStyle = sel.has(b.id) ? C.bad : hov?.id === b.id ? C.ac : bDes ? statusStroke(bDes.status) : C.ink
      ctx.globalAlpha = sel.has(b.id) || hov?.id === b.id || bDes ? 1 : 0.75
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(z[0], z[1]); ctx.stroke(); ctx.globalAlpha = 1
      if (bDes) {
        const sL = Math.hypot(z[0] - a[0], z[1] - a[1])
        if (sL > 58) {
          const ang = Math.atan2(z[1] - a[1], z[0] - a[0])
          const rot = ang > Math.PI / 2 || ang < -Math.PI / 2 ? ang + Math.PI : ang
          ctx.save()
          ctx.translate((a[0] + z[0]) / 2, (a[1] + z[1]) / 2)
          ctx.rotate(rot)
          ctx.font = '600 9.5px system-ui'; ctx.textAlign = 'center'
          const lbl = `${bDes.top.notation}T / ${bDes.bottom.notation}B · ${bDes.linkNotation}`
          ctx.lineWidth = 3; ctx.strokeStyle = C.bg; ctx.strokeText(lbl, 0, -5)
          ctx.fillStyle = statusStroke(bDes.status); ctx.fillText(lbl, 0, -5)
          ctx.restore()
        }
      }
      if (b.offset) {
        ctx.setLineDash([3, 3]); ctx.lineWidth = 1; ctx.strokeStyle = C.bad; const [o1, o2] = [b.p1, b.p2].map(w2s)
        ctx.beginPath(); ctx.moveTo(o1[0], o1[1]); ctx.lineTo(o2[0], o2[1]); ctx.stroke(); ctx.setLineDash([])
      }
      if (u.showLoads && b.lineLoad && Math.hypot(z[0] - a[0], z[1] - a[1]) > 50) {
        ctx.font = '10.5px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = C.bad
        ctx.fillText(`w=${+b.lineLoad.toFixed(2)}`, (a[0] + z[0]) / 2, (a[1] + z[1]) / 2 - 7)
      }
    }
    // columns
    for (const k of p.elements.columns) {
      const cs = p.sections.columns.find(q => q.name === k.section), bw = Math.max(7, ((cs?.b ?? 300) / 1000) * v.s), bh = Math.max(7, ((cs?.h ?? 300) / 1000) * v.s)
      const [x, y] = w2s([k.x, k.y])
      const cDes = colDesMap?.get(k.id)
      ctx.fillStyle = sel.has(k.id) ? C.bad : hov?.id === k.id ? C.ac : cDes ? statusStroke(cDes.status) : C.ink
      ctx.fillRect(x - bw / 2, y - bh / 2, bw, bh)
      if (cDes) {
        const txt = `${Math.round(cDes.utilization * 100)}%`
        ctx.font = '700 9.5px system-ui'; ctx.textAlign = 'center'
        const tw = ctx.measureText(txt).width + 6
        ctx.fillStyle = C.bg; ctx.globalAlpha = 0.9; ctx.fillRect(x - tw / 2, y + bh / 2 + 2, tw, 13); ctx.globalAlpha = 1
        ctx.strokeStyle = statusStroke(cDes.status); ctx.lineWidth = 1; ctx.strokeRect(x - tw / 2, y + bh / 2 + 2, tw, 13)
        ctx.fillStyle = statusStroke(cDes.status); ctx.fillText(txt, x, y + bh / 2 + 12)
      }
    }
    // 2D Beam Force Diagrams (F8: Moment 3-3, Shear 2-2, Torsion) & Column Reactions
    if (an.results && activeCase && an.beamOverlay !== 'none' && activeCase.beams.length) {
      const bMap = new Map(p.elements.beams.map(b => [b.id, b]))
      const globalMax = Math.max(
        1e-3,
        ...activeCase.beams.flatMap(br =>
          br.stations.map(st => Math.abs(an.beamOverlay === 'M3' ? st.M3 : an.beamOverlay === 'V2' ? st.V2 : st.T)),
        ),
      )
      const diagH = Math.max(18, Math.min(44, v.s * 0.9))
      for (const br of activeCase.beams) {
        const b = bMap.get(br.beamId)
        if (!b || br.stations.length < 2) continue
        const [bp1, bp2] = G.beamLine(b)
        const dx = bp2[0] - bp1[0], dy = bp2[1] - bp1[1], L = Math.hypot(dx, dy) || 1
        const s1 = w2s(bp1), s2 = w2s(bp2)
        const sdx = s2[0] - s1[0], sdy = s2[1] - s1[1], sL = Math.hypot(sdx, sdy) || 1
        const nx = -sdy / sL, ny = sdx / sL
        const pts: [number, number][] = []
        let peakVal = 0, peakPt: [number, number] = s1
        for (const st of br.stations) {
          const frac = st.s / Math.max(br.length, L, 1e-6)
          const bx = s1[0] + sdx * frac, by = s1[1] + sdy * frac
          const val = an.beamOverlay === 'M3' ? st.M3 : an.beamOverlay === 'V2' ? st.V2 : st.T
          const off = (val / globalMax) * diagH
          const px = bx + nx * off, py = by + ny * off
          pts.push([px, py])
          if (Math.abs(val) > Math.abs(peakVal)) { peakVal = val; peakPt = [px, py] }
        }
        ctx.beginPath()
        ctx.moveTo(s1[0], s1[1])
        for (const pt of pts) ctx.lineTo(pt[0], pt[1])
        ctx.lineTo(s2[0], s2[1])
        ctx.closePath()
        ctx.fillStyle = an.beamOverlay === 'M3' ? 'rgba(11,110,114,0.24)' : an.beamOverlay === 'V2' ? 'rgba(21,101,192,0.24)' : 'rgba(106,27,154,0.24)'
        ctx.fill()
        ctx.strokeStyle = an.beamOverlay === 'M3' ? '#0b6e72' : an.beamOverlay === 'V2' ? '#1565c0' : '#6a1b9a'
        ctx.lineWidth = 1.6
        ctx.stroke()
        if (an.showBeamValues && sL > 38 && Math.abs(peakVal) > 0.05) {
          const txt = peakVal.toFixed(1)
          ctx.font = '600 10px system-ui'; ctx.textAlign = 'center'
          ctx.lineWidth = 3; ctx.strokeStyle = C.bg; ctx.strokeText(txt, peakPt[0], peakPt[1] - 3)
          ctx.fillStyle = C.bad; ctx.fillText(txt, peakPt[0], peakPt[1] - 3)
        }
      }
    }
    if (an.results && activeCase && an.showReactions) {
      ctx.font = '600 10.5px system-ui'; ctx.textAlign = 'center'
      for (const cr of activeCase.columns) {
        const [x, y] = w2s([cr.x, cr.y])
        const txt = `${cr.Fz.toFixed(1)} kN`
        const tw = ctx.measureText(txt).width + 8
        ctx.fillStyle = C.bg; ctx.globalAlpha = 0.92; ctx.fillRect(x - tw / 2, y - 22, tw, 15); ctx.globalAlpha = 1
        ctx.strokeStyle = C.bad; ctx.lineWidth = 1; ctx.strokeRect(x - tw / 2, y - 22, tw, 15)
        ctx.fillStyle = C.bad; ctx.fillText(txt, x, y - 11)
      }
    }
    // slab labels (or BS 8110 reinforcement overlay schedule)
    ctx.textAlign = 'center'
    for (const s of p.elements.slabs) {
      const [cx, cy] = w2s(G.centroid(s.pts)), bb = G.bbox(s.pts), pw = (bb.x1 - bb.x0) * v.s, ph = (bb.y1 - bb.y0) * v.s
      if (pw < 22 || ph < 16) continue
      const sDes = slabDesMap?.get(s.id)
      if (sDes) {
        const tag = sDes.status === 'FAIL' ? 'FAIL/O·S' : sDes.status
        const lines: string[] = [`${s.id} [${tag}]`]
        if (pw > 62 && ph > 30) {
          if (an.designFace === 'both' || an.designFace === 'bot') {
            lines.push(`B: ${sDes.botX.notation} / ${sDes.botY.notation}`)
          }
          if ((an.designFace === 'both' || an.designFace === 'top') && ph > 44) {
            lines.push(`T: ${sDes.topX.notation} / ${sDes.topY.notation}`)
          }
          if (sDes.status === 'FAIL' && ph > 62) {
            lines.push(sDes.botX.overReinforced || sDes.botY.overReinforced || sDes.topX.overReinforced || sDes.topY.overReinforced ? '⚠ O/S (زد السمك)' : !sDes.shearPass ? '⚠ Shear Fail' : '⚠ Defl Fail')
          }
        }
        lines.forEach((tx, i) => {
          ctx.font = i === 0 ? '700 12px system-ui' : '600 10.5px system-ui'
          ctx.fillStyle = i === 0 ? statusStroke(sDes.status) : C.ink
          const ty = cy + (i - (lines.length - 1) / 2) * 13.5 + 4
          ctx.lineWidth = 3.2; ctx.lineJoin = 'round'; ctx.strokeStyle = C.bg; ctx.strokeText(tx, cx, ty); ctx.fillText(tx, cx, ty)
        })
      } else {
        const t = p.sections.slabs.find(q => q.name === s.section)?.t
        const lines = [s.id, ...(pw > 52 && ph > 40 ? [`t=${t ?? '?'}`] : []), ...(u.showLoads && pw > 92 && ph > 54 ? [`SDL ${+s.sdl.toFixed(2)} · LL ${+s.live.toFixed(2)}`] : [])]
        lines.forEach((tx, i) => {
          ctx.font = i === 0 ? '600 13px system-ui' : '11px system-ui'; ctx.fillStyle = i === 0 ? C.ink : C.mut
          const ty = cy + (i - (lines.length - 1) / 2) * 14 + 4
          ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.strokeStyle = C.bg; ctx.strokeText(tx, cx, ty); ctx.fillText(tx, cx, ty)
        })
      }
    }
    if (des) {
      const lx = 12, ly = h - 38, lw = 250
      ctx.fillStyle = C.bg; ctx.globalAlpha = 0.92; ctx.fillRect(lx - 6, ly - 18, lw + 12, 42); ctx.globalAlpha = 1
      ctx.strokeStyle = C.ln; ctx.lineWidth = 1; ctx.strokeRect(lx - 6, ly - 18, lw + 12, 42)
      ctx.font = '600 10.5px system-ui'; ctx.textAlign = 'left'; ctx.fillStyle = C.ink
      ctx.fillText(`BS 8110-97 Design (${des.ulsCase}/${des.slsCase}) · نقر مزدوج للتفاصيل`, lx, ly - 4)
      ctx.font = '600 10px system-ui'
      ctx.fillStyle = '#15803d'; ctx.fillText(`■ PASS`, lx, ly + 13)
      ctx.fillStyle = '#d97706'; ctx.fillText(`■ WARN`, lx + 65, ly + 13)
      ctx.fillStyle = '#b3261e'; ctx.fillText(`■ FAIL / O/S`, lx + 135, ly + 13)
    }
    // draft + preview
    const d = r.draft, cur = r.snap, tool = u.tool
    if (d.length || (cur && tool !== 'select' && tool !== 'pan')) {
      ctx.strokeStyle = C.bad; ctx.fillStyle = C.bad; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4])
      const pts = cur && d.length ? [...d, cur.p] : d
      if (d.length) {
        if (tool === 'slabRect' || tool === 'opening') { if (cur) { path(G.rectPoly(d[0], cur.p)); ctx.globalAlpha = 0.12; ctx.fill(); ctx.globalAlpha = 1; ctx.stroke() } }
        else { ctx.beginPath(); pts.forEach((q, i) => { const [x, y] = w2s(q); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y) }); ctx.stroke() }
        d.forEach(q => { const [x, y] = w2s(q); ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill() })
        if (cur && (tool === 'beam' || tool === 'slabRect' || tool === 'opening')) {
          const a = d[0], b = cur.p, [mx, my] = w2s([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
          ctx.setLineDash([]); ctx.font = '11px system-ui'; ctx.fillStyle = C.bad
          ctx.fillText(tool === 'beam' ? `${G.round3(Math.hypot(b[0] - a[0], b[1] - a[1]))} m` : `${G.round3(Math.abs(b[0] - a[0]))} × ${G.round3(Math.abs(b[1] - a[1]))} m`, mx, my - 8)
        }
      }
      ctx.setLineDash([])
    }
    if (cur && tool !== 'select' && tool !== 'pan' && u.snap) {
      const [x, y] = w2s(cur.p); ctx.strokeStyle = cur.kind === 'free' ? C.mut : C.bad; ctx.lineWidth = 1.5
      if (cur.kind === 'int') ctx.strokeRect(x - 6, y - 6, 12, 12)
      else if (cur.kind === 'end') { ctx.beginPath(); ctx.moveTo(x, y - 8); ctx.lineTo(x + 8, y); ctx.lineTo(x, y + 8); ctx.lineTo(x - 8, y); ctx.closePath(); ctx.stroke() }
      else if (cur.kind === 'mid') { ctx.beginPath(); ctx.moveTo(x - 7, y + 6); ctx.lineTo(x + 7, y + 6); ctx.lineTo(x, y - 7); ctx.closePath(); ctx.stroke() }
      else { ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.stroke() }
    }
    if (tool === 'beamQuick' && r.cursor) { const seg = G.gridSegmentAt(r.cursor, p.grid.x.map(a => a.v), p.grid.y.map(a => a.v), 18 / v.s); if (seg) { const [a, z] = seg.map(w2s); ctx.strokeStyle = C.bad; ctx.lineWidth = 4; ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(z[0], z[1]); ctx.stroke(); ctx.globalAlpha = 1 } }
    if (r.box) { const { a, b } = r.box; ctx.strokeStyle = C.ac; ctx.fillStyle = C.ac; ctx.lineWidth = 1; ctx.setLineDash([4, 3]); ctx.globalAlpha = 0.12; ctx.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); ctx.globalAlpha = 1; ctx.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); ctx.setLineDash([]) }

    // dimensions + axis bubbles (drawn on top, outside the plan)
    ctx.font = '11px system-ui'; ctx.fillStyle = C.mut; ctx.textAlign = 'center'; ctx.strokeStyle = C.mut; ctx.lineWidth = 1
    X.forEach((a, i) => {
      if (!i) return; const x0 = w2s([X[i - 1].v, 0])[0], x1 = w2s([a.v, 0])[0], t = String(G.round3(a.v - X[i - 1].v))
      if (x1 - x0 > ctx.measureText(t).width + 6) ctx.fillText(t, (x0 + x1) / 2, gy0 + 26)
    })
    ctx.textAlign = 'right'
    Y.forEach((a, i) => {
      if (!i) return; const y0 = w2s([0, Y[i - 1].v])[1], y1 = w2s([0, a.v])[1], t = String(G.round3(a.v - Y[i - 1].v))
      if (Math.abs(y1 - y0) > 16) ctx.fillText(t, gx1 + 46, (y0 + y1) / 2 + 4)
    })
    const bub = (x: number, y: number, t: string) => {
      ctx.beginPath(); ctx.arc(x, y, 12, 0, 7); ctx.fillStyle = C.bg; ctx.fill(); ctx.strokeStyle = C.ac; ctx.lineWidth = 1.5; ctx.stroke()
      ctx.fillStyle = C.ink; ctx.font = t.length > 2 ? '600 9px system-ui' : '600 12px system-ui'; ctx.textAlign = 'center'; ctx.fillText(t, x, y + 4)
    }
    let last = -1e9, lvl = 0
    X.forEach(a => { const x = w2s([a.v, 0])[0]; lvl = x - last < 26 ? 1 - lvl : 0; last = x; bub(x, gy1 - 16 - 12 - lvl * 26, a.name) })
    last = 1e9; lvl = 0
    Y.forEach(a => { const y = w2s([0, a.v])[1]; lvl = last - y < 26 && last !== 1e9 ? 1 - lvl : 0; last = y; bub(gx0 - 16 - 12 - lvl * 26, y, a.name) })
  }

  /* ── lifecycle ── */
  useEffect(() => {
    const el = wrap.current!, c = cv.current!
    const ro = new ResizeObserver(() => {
      const dpr = window.devicePixelRatio || 1, w = el.clientWidth, h = el.clientHeight
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = w + 'px'; c.style.height = h + 'px'
      R.current.size = { w, h, dpr }
      if (!R.current.fitted && w > 50) { R.current.fitted = true; fitView() } else schedule()
    })
    ro.observe(el); return () => ro.disconnect()
  }, [fitView, schedule])
  useEffect(() => { schedule() }, [project, ui.selection, ui.tool, ui.showFill, ui.showLoads, ui.snap, analysis.results, analysis.showMesh, analysis.overlay, analysis.beamOverlay, analysis.showBeamValues, analysis.showReactions, analysis.activeCase, analysis.showDesign, analysis.design, analysis.designFace, schedule])
  useEffect(() => { if (!analysis.results) setTip(null) }, [analysis.results])
  useEffect(() => { R.current.draft = []; setDraftLen(0); schedule() }, [ui.tool, schedule])
  useEffect(() => { if (ui.fitTick) fitView() }, [ui.fitTick, fitView])
  useEffect(() => { const r = R.current; if (ui.zoomTick.n) zoomAt(ui.zoomTick.f, r.size.w / 2, r.size.h / 2) }, [ui.zoomTick]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)'), f = () => { R.current.pat = null; schedule() }
    mq.addEventListener('change', f); return () => mq.removeEventListener('change', f)
  }, [schedule])

  useEffect(() => {
    const c = cv.current!
    const f = (e: WheelEvent) => { e.preventDefault(); const b = c.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX - b.left, e.clientY - b.top) }
    c.addEventListener('wheel', f, { passive: false }); return () => c.removeEventListener('wheel', f)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement; if (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable) return
      const st = useUiStore.getState(), r = R.current, mod = e.ctrlKey || e.metaKey
      if (e.code === 'Space') { r.space = true; e.preventDefault(); return }
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? useProjectStore.getState().redo() : useProjectStore.getState().undo(); return }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); useProjectStore.getState().redo(); return }
      if (e.key === 'Escape') { if (r.draft.length) { r.draft = []; setDraftLen(0) } else if (st.selection.length) st.select([]); else st.setTool('select'); setTip(null); schedule() }
      else if (e.key === 'Enter' && st.tool === 'slabPoly' && r.draft.length >= 3) { const d = r.draft; r.draft = []; setDraftLen(0); addSlab(d); schedule() }
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (r.draft.length) { r.draft = r.draft.slice(0, -1); setDraftLen(r.draft.length) } else deleteIds(st.selection); schedule()
      }
    }
    const ku = (e: KeyboardEvent) => { if (e.code === 'Space') R.current.space = false }
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku)
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /* ── pointer events ── */
  const pos = (e: React.PointerEvent): [number, number] => { const b = cv.current!.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] }
  const onDown = (e: React.PointerEvent) => {
    const r = R.current, [x, y] = pos(e); cv.current!.setPointerCapture(e.pointerId); r.ptrs.set(e.pointerId, [x, y])
    if (r.ptrs.size === 2) { const [a, b] = [...r.ptrs.values()]; r.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: r.view.s }; r.down = null; r.box = null; return }
    const tool = live.current.ui.tool
    r.down = { x, y, moved: false, btn: e.button, shift: e.shiftKey, pan: e.button === 1 || tool === 'pan' || r.space }
  }
  const onMove = (e: React.PointerEvent) => {
    const r = R.current, [x, y] = pos(e), prev = r.ptrs.get(e.pointerId); r.ptrs.set(e.pointerId, [x, y])
    const { project: p, ui: u } = live.current
    if (r.pinch && r.ptrs.size >= 2) {
      const [a, b] = [...r.ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2
      const k = (r.pinch.s * d) / r.pinch.d / r.view.s; zoomAt(k, mx, my)
      if (prev) { r.view = { ...r.view, ox: r.view.ox + (x - prev[0]) / 2, oy: r.view.oy + (y - prev[1]) / 2 } } schedule(); return
    }
    const dn = r.down
    if (dn && Math.hypot(x - dn.x, y - dn.y) > 6) dn.moved = true
    if (dn?.moved && dn.pan && prev) { r.view = { ...r.view, ox: r.view.ox + x - prev[0], oy: r.view.oy + y - prev[1] }; setTip(null); schedule(); return }
    if (dn?.moved && u.tool === 'select' && !dn.pan) r.box = { a: [dn.x, dn.y], b: [x, y] }
    const w = s2w(x, y), tol = 12 / r.view.s
    r.cursor = w
    const interactive = u.tool !== 'select' && u.tool !== 'pan'
    r.snap = interactive ? G.snapPoint(w, tol, snapCtx(p), u.snap) : null
    const hit = u.tool === 'select' || u.tool === 'divide' || u.tool === 'delbay' || u.tool === 'slabBay' ? hitTest(w, tol) : null
    const sp = r.snap?.p ?? w
    let hv = hit ? hit.id : ''
    const nextTip = !dn?.moved ? probeSlabAt(x, y, w) : null
    if (nextTip) {
      const anSt = useAnalysisStore.getState()
      const f = anSt.overlay === 'none' ? 'M11' : anSt.overlay
      const vMap: Record<string, number> = {
        M11: nextTip.m11, M22: nextTip.m22, M12: nextTip.m12,
        MxStar: nextTip.mxS, MyStar: nextTip.myS,
        V13: nextTip.v13, V23: nextTip.v23, VMax: nextTip.vmax, Uz: nextTip.uz,
      }
      const val = vMap[f] ?? nextTip.m11
      hv = `${hv ? hv + ' · ' : ''}${fieldLabel(f)}=${val.toFixed(2)} ${fieldUnit(f)}`
    }
    setTip(nextTip)
    if (hit?.id !== r.hover?.id) r.hover = hit
    setStatus(s => (Math.abs(s.x - sp[0]) < 1e-4 && Math.abs(s.y - sp[1]) < 1e-4 && s.hover === hv && s.kind === (r.snap?.kind ?? '')) ? s : { x: sp[0], y: sp[1], kind: r.snap?.kind ?? '', hover: hv })
    schedule()
  }
  const onUp = (e: React.PointerEvent) => {
    const r = R.current, [x, y] = pos(e); r.ptrs.delete(e.pointerId)
    if (r.pinch) { if (r.ptrs.size < 2) r.pinch = null; r.down = null; return }
    const dn = r.down; r.down = null; if (!dn) return
    if (r.box) {
      const b = r.box; r.box = null
      const ids = inBox({ a: s2w(b.a[0], b.a[1]), b: s2w(b.b[0], b.b[1]) })
      const st = useUiStore.getState(); st.select(dn.shift ? [...new Set([...st.selection, ...ids])] : ids); schedule(); return
    }
    if (!dn.moved && !dn.pan && dn.btn === 0) {
      click(x, y, dn.shift)
      if (e.pointerType === 'touch') {
        const w = s2w(x, y)
        const anSt = useAnalysisStore.getState()
        if (anSt.results) {
          const h = hitTest(w, 16 / r.view.s)
          const now = performance.now()
          if (h?.kind === 'beam' && lastTap.current.id === h.id && now - lastTap.current.t < 420) {
            anSt.inspectBeam(h.id)
            lastTap.current = { t: 0, id: '' }
          } else {
            lastTap.current = h?.kind === 'beam' ? { t: now, id: h.id } : { t: 0, id: '' }
            setTip(probeSlabAt(x, y, w))
          }
        }
      }
    }
    if (e.pointerType === 'touch') { r.snap = null; schedule() }
  }
  const onLeave = () => { R.current.cursor = null; R.current.snap = null; R.current.hover = null; setTip(null); setStatus(s => ({ ...s, hover: '' })); schedule() }
  const onDbl = (e: React.PointerEvent | React.MouseEvent) => {
    const r = R.current, st = useUiStore.getState(), anSt = useAnalysisStore.getState()
    if (anSt.results && st.tool === 'select') {
      const b = cv.current!.getBoundingClientRect()
      const w = s2w(e.clientX - b.left, e.clientY - b.top)
      const h = hitTest(w, 14 / r.view.s)
      if (anSt.showDesign && anSt.design && h && (h.kind === 'slab' || h.kind === 'beam' || h.kind === 'column')) {
        anSt.inspectDesign({ kind: h.kind, id: h.id })
        e.preventDefault()
        return
      }
      if (h?.kind === 'beam') { anSt.inspectBeam(h.id); e.preventDefault(); return }
    }
    if (st.tool === 'slabPoly' && r.draft.length >= 3) {
      const d = G.same(r.draft[r.draft.length - 1], r.draft[r.draft.length - 2]) ? r.draft.slice(0, -1) : r.draft
      r.draft = []; setDraftLen(0); addSlab(d); schedule()
    }
    e.preventDefault()
  }
  const onContext = (e: React.MouseEvent) => {
    e.preventDefault()
    const anSt = useAnalysisStore.getState()
    if (!anSt.results) return
    const b = cv.current!.getBoundingClientRect()
    const w = s2w(e.clientX - b.left, e.clientY - b.top)
    const h = hitTest(w, 14 / R.current.view.s)
    if (anSt.showDesign && anSt.design && h && (h.kind === 'slab' || h.kind === 'beam' || h.kind === 'column')) {
      anSt.inspectDesign({ kind: h.kind, id: h.id })
      return
    }
    if (h?.kind === 'beam') anSt.inspectBeam(h.id)
  }

  const cursor = ui.tool === 'pan' ? 'grab' : ui.tool === 'select' ? (status.hover ? 'pointer' : 'default') : 'crosshair'
  const hint = draftLen && ui.tool === 'slabPoly' ? `${draftLen} نقاط — انقر أول نقطة أو Enter للإغلاق، Backspace للتراجع` : draftLen ? 'انقر النقطة الثانية — Esc للإلغاء' : HINTS[ui.tool]
  const hv = status.hover ? ` · ${status.hover}` : ''

  // manual coordinate entry
  const [mx, setMx] = useState('0'), [my, setMy] = useState('0')
  const manualAdd = () => {
    const p: Pt = [parseFloat(mx), parseFloat(my)]; if (isNaN(p[0]) || isNaN(p[1])) return
    const r = R.current, sx = w2s(p); r.snap = null
    const st = useUiStore.getState()
    if (st.tool === 'select' || st.tool === 'pan' || st.tool === 'slabBay' || st.tool === 'divide' || st.tool === 'delbay' || st.tool === 'beamQuick') return st.notify('اختر أداة رسم (عمود، كمرة، بلاطة، فتحة) أولاً')
    const old = st.snap; useUiStore.setState({ snap: false }); click(sx[0], sx[1], false); useUiStore.setState({ snap: old })
  }

  return (
    <div className="pcv">
      <div className="pcv-wrap" ref={wrap}>
        <canvas ref={cv} style={{ cursor, touchAction: 'none', display: 'block' }}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={onLeave}
          onDoubleClick={onDbl} onContextMenu={onContext} />
        {tip && analysis.results && (
          <div
            className="plan-tip"
            style={{
              left: Math.min(Math.max(8, tip.sx + 14), Math.max(8, R.current.size.w - 224)),
              top: tip.sy > 140 ? tip.sy - 126 : Math.min(tip.sy + 14, Math.max(8, R.current.size.h - 126)),
            }}
          >
            <div className="tip-hd">
              <b>{tip.slabId}</b>
              <span>({tip.x.toFixed(2)}, {tip.y.toFixed(2)} m) · {tip.caseName}</span>
            </div>
            <div>M11: <b>{tip.m11.toFixed(2)}</b> · M22: <b>{tip.m22.toFixed(2)}</b> <small>kN·m/m</small></div>
            <div>Mx*: <b>{tip.mxS.toFixed(2)}</b> · My*: <b>{tip.myS.toFixed(2)}</b> <small>kN·m/m</small></div>
            <div>Vmax: <b>{tip.vmax.toFixed(2)}</b> <small>kN/m</small> · Uz: <b>{tip.uz.toFixed(2)}</b> <small>mm</small></div>
          </div>
        )}
        <div className="zoom">
          <button className="btn" aria-label="تكبير" onClick={() => ui.zoomBy(1.3)}>+</button>
          <button className="btn" aria-label="تصغير" onClick={() => ui.zoomBy(1 / 1.3)}>−</button>
          <button className="btn" aria-label="ملاءمة" title="Zoom to Fit" onClick={() => ui.fit()}>⤢</button>
          <button className="btn" aria-label="حفظ صورة PNG" title="حفظ لقطة PNG للمسقط" style={{ fontSize: 14 }} onClick={() => downloadCanvasPng(cv.current, `${project.name || 'etabs'}_2D_${analysis.activeCase}.png`)}>📷</button>
        </div>
      </div>
      <div className="status">
        <span className="coord">X {status.x.toFixed(3)} · Y {status.y.toFixed(3)}{status.kind && ui.snap ? ` · ${({ end: 'نهاية', int: 'تقاطع', mid: 'منتصف', grid: 'محور', free: '' } as any)[status.kind]}` : ''}{hv}</span>
        <span className="mut">{hint}</span>
        <button className="btn sm" onClick={() => setManual(m => !m)}>إدخال إحداثي</button>
      </div>
      {manual && (
        <div className="status">
          <span>X</span><input style={{ width: 80 }} type="number" step="any" value={mx} onChange={e => setMx(e.target.value)} />
          <span>Y</span><input style={{ width: 80 }} type="number" step="any" value={my} onChange={e => setMy(e.target.value)} />
          <button className="btn p sm" onClick={manualAdd}>أضف نقطة</button>
          <span className="mut">ينفَّذ بالأداة الحالية كأنك نقرت عند هذه الإحداثيات</span>
        </div>
      )}
    </div>
  )
}
