import { defaultProject, ecGPa, type Project, type Pt } from '../types/model'
import { rectPoly } from './geometry'
import { buildBenchmark } from './benchmark'
import { runAnalysis } from './fem/solver'
import type { AnalysisResults } from './fem/types'
import { designSlabFromForces, runBS8110Design } from './design'
import { defaultDesignSettings } from '../types/design'

export interface VerificationCheckItem {
  id: string
  group: string
  title: string
  expected: string
  actual: string
  errorPct: number | null
  pass: boolean
}

export interface VerificationReport {
  runMs: number
  passed: number
  failed: number
  checks: VerificationCheckItem[]
}

const pctErr = (actual: number, expected: number) =>
  Math.abs(expected) < 1e-12 ? 0 : ((actual - expected) / expected) * 100

/** Kirchhoff Navier analytical series for simply supported rectangular plate under UDL */
function navierRect(a: number, b: number, q: number, D: number, nu: number, x: number, y: number) {
  let w = 0, Mx = 0, My = 0
  for (let m = 1; m < 200; m += 2) {
    for (let n = 1; n < 200; n += 2) {
      const A = (m * m) / (a * a), B = (n * n) / (b * b)
      const den = m * n * (A + B) * (A + B)
      const s = Math.sin((m * Math.PI * x) / a) * Math.sin((n * Math.PI * y) / b)
      w += s / den
      Mx += (A + nu * B) * s / den
      My += (B + nu * A) * s / den
    }
  }
  return {
    wMM: ((16 * q) / (Math.PI ** 6 * D)) * w * 1000,
    Mx: ((16 * q) / Math.PI ** 4) * Mx,
    My: ((16 * q) / Math.PI ** 4) * My,
  }
}

/**
 * Static integral of the root moment of one or more adjoining cantilever slabs.
 * Equilibrium of the overhang about its root line gives  ∫ M22 dx = Σ w·L²/2 · W  whatever the distribution
 * along the root.  A POINT comparison with w·L²/2 is only valid for a rigid root: on a flexible root beam
 * (e.g. a 7.2 m beam with columns only at its ends) the moment peaks at the columns and drops at mid-span.
 * Adjoining overhangs (S15|S16) are one continuous plate that exchange shear/twist across their shared edge,
 * so they must be checked TOGETHER — individually the split is not statically determinate.
 * Uses the per-slab discontinuous corner field so the back-span is never blended into the root value.
 */
export function cantileverRootIntegral(res: AnalysisResults, caseName: string, p: Project, slabIds: string[]) {
  const c = res.cases[caseName]
  const cf = c.cornerFields?.M22
  let integral = 0, expected = 0, W = 0, wUls = 0, L = 0, peak = 0, mid = 0, midDx = Infinity
  for (const slabId of slabIds) {
    const slab = p.elements.slabs.find(s => s.id === slabId)!
    const xs = slab.pts.map(q => q[0]), ys = slab.pts.map(q => q[1])
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
    const sec = p.sections.slabs.find(t => t.name === slab.section)!
    const Ls = y1 - y0, Ws = x1 - x0                 // overhang spans +Y from its root edge y0
    const w = 1.4 * (p.materials.gamma * (sec.t / 1000) + slab.sdl) + 1.6 * slab.live
    const byX = new Map<number, number[]>()
    res.mesh.shells.forEach((e, ei) => {
      if (e.slabId !== slabId) return
      e.nodes.forEach((nid, k) => {
        const nd = res.mesh.nodes[nid]
        if (Math.abs(nd.y - y0) > 1e-6) return
        const key = Math.round(nd.x * 1e6) / 1e6
        const arr = byX.get(key) ?? []
        arr.push(cf ? cf[4 * ei + k] : c.nodalM22[nid])
        byX.set(key, arr)
      })
    })
    const pts = [...byX.entries()].map(([x, a]) => [x, a.reduce((u, v) => u + v, 0) / a.length] as const).sort((u, v) => u[0] - v[0])
    for (let i = 0; i < pts.length - 1; i++) integral += ((pts[i][1] + pts[i + 1][1]) / 2) * (pts[i + 1][0] - pts[i][0])
    for (const [x, m] of pts) {
      if (Math.abs(m) > Math.abs(peak)) peak = m
      const dx = Math.abs(x - (x0 + x1) / 2)
      if (slabIds.length === 1 && dx < midDx) { midDx = dx; mid = m }
    }
    expected += (w * Ls * Ls * Ws) / 2
    W += Ws; wUls = w; L = Ls
  }
  return { wUls, L, W, expected, integral: Math.abs(integral), peak, mid }
}

function makeTestBase(): Project {
  const p = defaultProject()
  p.sections.columns = [
    { name: 'WALL', b: 3000, h: 3000, height: 3000, support: 'Fixed' },
    { name: 'RX', b: 10, h: 3000, height: 3000, support: 'Fixed' },
    { name: 'RY', b: 3000, h: 10, height: 3000, support: 'Fixed' },
  ]
  return p
}

/**
 * Built-in Phase 6 Verification & Benchmark Suite:
 * 1) 5m x 5m Simply Supported Slab vs Navier
 * 2) 1.5m Cantilever Slab vs wL²/2 and wL
 * 3) Reference 16.9m x 19m Benchmark Project (equilibrium, speed, S15/S16 cantilevers, S13 bay)
 * 4) BS 8110-97 Hand-Calculation Exact Match (K, z, As)
 */
export function runVerificationSuite(): VerificationReport {
  const t0 = performance.now()
  const checks: VerificationCheckItem[] = []

  // Case 1: 5m x 5m Simply Supported Slab (mesh 0.5 m)
  {
    const p = makeTestBase()
    const L = 5, q = 10, t = 0.2, ms = 0.5
    p.elements.slabs = [{ id: 'S1', pts: rectPoly([0, 0], [L, L]), section: 'S200', sdl: q, live: 0 }]
    const n = Math.round(L / ms)
    const cols: Project['elements']['columns'] = []
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n; j++) {
        if (!(i === 0 || j === 0 || i === n || j === n)) continue
        const corner = (i === 0 || i === n) && (j === 0 || j === n)
        cols.push({
          id: `C${i}_${j}`,
          x: i * ms,
          y: j * ms,
          section: corner ? 'WALL' : i === 0 || i === n ? 'RX' : 'RY',
        })
      }
    }
    p.elements.columns = cols
    const r = runAnalysis(p, ms)
    const c = r.cases['SuperDead']
    const E = ecGPa(p.materials.fcu) * 1e6, nu = p.materials.nu
    const D = (E * t ** 3) / (12 * (1 - nu * nu))
    const ex = navierRect(L, L, q, D, nu, L / 2, L / 2)
    const nid = r.mesh.nodes.findIndex(nd => Math.abs(nd.x - L / 2) < 1e-6 && Math.abs(nd.y - L / 2) < 1e-6)
    const wFEM = -c.nodalW[nid], mFEM = c.nodalM11[nid]
    const wErr = pctErr(wFEM, ex.wMM), mErr = pctErr(mFEM, ex.Mx)

    checks.push({
      id: 'ss-w',
      group: '1. بلاطة بسيطة 5×5 m (Navier)',
      title: 'الهبوط في المنتصف Uz',
      expected: `${ex.wMM.toFixed(3)} mm`,
      actual: `${wFEM.toFixed(3)} mm`,
      errorPct: Math.abs(wErr),
      pass: Math.abs(wErr) < 3.0,
    })
    checks.push({
      id: 'ss-m',
      group: '1. بلاطة بسيطة 5×5 m (Navier)',
      title: 'العزم في المنتصف M11/M22',
      expected: `${ex.Mx.toFixed(3)} kN·m/m`,
      actual: `${mFEM.toFixed(3)} kN·m/m`,
      errorPct: Math.abs(mErr),
      pass: Math.abs(mErr) < 3.0,
    })
    checks.push({
      id: 'ss-eq',
      group: '1. بلاطة بسيطة 5×5 m (Navier)',
      title: 'توازن القوى الرأسية (ΣFz = ΣP)',
      expected: `${(q * L * L).toFixed(2)} kN`,
      actual: `${c.equilibrium.reactionKN.toFixed(2)} kN`,
      errorPct: c.equilibrium.errorPercent,
      pass: c.equilibrium.errorPercent < 0.1,
    })
  }

  // Case 2: 1.5 m Cantilever Slab Strip
  {
    const p = makeTestBase()
    const Lc = 1.5, W = 6, q = 10, ms = 0.25
    p.elements.slabs = [{ id: 'S1', pts: rectPoly([0, 0], [W, Lc]), section: 'S200', sdl: q, live: 0 }]
    const n = Math.round(W / ms)
    p.elements.columns = Array.from({ length: n + 1 }, (_, i) => ({ id: 'C' + i, x: i * ms, y: 0, section: 'WALL' }))
    const r = runAnalysis(p, ms)
    const c = r.cases['SuperDead']
    const mid = r.mesh.nodes.findIndex(nd => Math.abs(nd.x - W / 2) < 1e-6 && Math.abs(nd.y) < 1e-6)
    const mFEM = c.nodalM22[mid], mTh = -(q * Lc * Lc) / 2
    const vFEM = c.nodalVMax[mid], vTh = q * Lc
    const mErr = pctErr(mFEM, mTh), vErr = pctErr(vFEM, vTh)

    checks.push({
      id: 'cant-m',
      group: '2. بلاطة بروز 1.5 m (Cantilever)',
      title: 'العزم السالب عند الجذر (−wL²/2)',
      expected: `${mTh.toFixed(3)} kN·m/m`,
      actual: `${mFEM.toFixed(3)} kN·m/m`,
      errorPct: Math.abs(mErr),
      pass: Math.abs(mErr) < 5.0,
    })
    checks.push({
      id: 'cant-v',
      group: '2. بلاطة بروز 1.5 m (Cantilever)',
      title: 'القص عند الجذر (wL)',
      expected: `${vTh.toFixed(3)} kN/m`,
      actual: `${vFEM.toFixed(3)} kN/m`,
      errorPct: Math.abs(vErr),
      pass: Math.abs(vErr) < 10.0,
    })
  }

  // Case 3: Benchmark 16.9m x 19m Project
  {
    const p = defaultProject()
    Object.assign(p, buildBenchmark(2, 2))
    const tB = performance.now()
    const r = runAnalysis(p, 0.5)
    const msB = Math.round(performance.now() - tB)
    const uls = r.cases['ULS']
    const des = runBS8110Design(p, r, defaultDesignSettings())
    const s15 = des.slabs.find(s => s.slabId === 'S15')!
    const s13 = des.slabs.find(s => s.slabId === 'S13')!

    checks.push({
      id: 'bm-eq',
      group: '3. المشروع المعياري (16.9×19 m)',
      title: 'توازن الأحمال الكلي ULS (ΣFz = ΣP)',
      expected: `${uls.equilibrium.appliedKN.toFixed(1)} kN`,
      actual: `${uls.equilibrium.reactionKN.toFixed(1)} kN`,
      errorPct: uls.equilibrium.errorPercent,
      pass: uls.equilibrium.errorPercent < 0.1,
    })
    checks.push({
      id: 'bm-time',
      group: '3. المشروع المعياري (16.9×19 m)',
      title: 'زمن التحليل الكامل (< 3000 ms)',
      expected: '< 3000 ms',
      actual: `${msB} ms (${r.stats.nodes} عقدة)`,
      errorPct: null,
      pass: msB < 3000,
    })
    {
      // Tolerance is anchored to measured mesh convergence (see tests/phase6.verify.ts):
      //   h = 0.50 m → −6.0 %,  h = 0.25 m → −1.4 %,  h = 0.125 m → −0.8 %  (converges to the static value).
      const ci = cantileverRootIntegral(r, 'ULS', p, ['S15', 'S16'])
      const err = Math.abs(pctErr(ci.integral, ci.expected))
      checks.push({
        id: 'bm-cant-int',
        group: '3. المشروع المعياري (16.9×19 m)',
        title: 'تكامل عزم جذر البروزين S15+S16 على خط الارتكاز (= wL²·W/2)',
        expected: `${ci.expected.toFixed(2)} kN·m  (w=${ci.wUls.toFixed(1)}, L=${ci.L}, W=${ci.W.toFixed(1)})`,
        actual: `${ci.integral.toFixed(2)} kN·m  (الذروة عند الأعمدة ${ci.peak.toFixed(1)} kN·m/m — الشبكة 0.5 m تُقلّل التكامل ≈6%، استخدم 0.25 m للمعايرة النهائية)`,
        errorPct: err,
        pass: err < 8.0,
      })
    }
    checks.push({
      id: 'bm-cant-class',
      group: '3. المشروع المعياري (16.9×19 m)',
      title: 'تصنيف S15 كبروز وتصميم عزمه السالب (Wood-Armer)',
      expected: 'Cantilever',
      actual: `${s15.supportKind} · T2 = ${s15.topY.momentKNm.toFixed(2)} kN·m/m (${s15.topY.notation})`,
      errorPct: null,
      pass: s15.supportKind === 'Cantilever' && s15.topY.momentKNm > 0,
    })
    checks.push({
      id: 'bm-s13',
      group: '3. المشروع المعياري (16.9×19 m)',
      title: 'تسليح أكبر باكية S13 (BS 8110)',
      expected: 'PASS (Wood-Armer)',
      actual: `B: ${s13.botX.notation}/${s13.botY.notation} · T: ${s13.topX.notation}/${s13.topY.notation}`,
      errorPct: null,
      pass: s13.status !== 'FAIL',
    })
  }

  // Case 4: BS 8110-97 Hand Calculation Verification (0% error)
  {
    const res = designSlabFromForces({
      slabId: 'REF',
      section: 'S200',
      hMM: 200,
      coverMM: 25,
      lxM: 4,
      lyM: 5,
      spanM: 4,
      supportKind: 'Continuous',
      fcu: 30,
      fy: 460,
      mxBot: 35,
      myBot: 20,
      mxTop: 40,
      myTop: 18,
      vEdKNm: 50,
      uzShortMM: 4,
      settings: defaultDesignSettings(),
    })
    const kHand = 35e6 / (30 * 1000 * 170 * 170)
    const asHand = 35e6 / (0.87 * 460 * (170 * 0.95))
    const asErr = Math.abs(pctErr(res.botX.asReqMM2, asHand))
    checks.push({
      id: 'bs-hand',
      group: '4. مطابقة كود BS 8110-97 يدوياً',
      title: 'حساب K وz وAs لبلاطة مرجعية (M=35, d=170)',
      expected: `As = ${asHand.toFixed(2)} mm²/m (K=${kHand.toFixed(4)})`,
      actual: `As = ${res.botX.asReqMM2.toFixed(2)} mm²/m → ${res.botX.notation}`,
      errorPct: asErr,
      pass: asErr < 1e-4,
    })
  }

  const passed = checks.filter(c => c.pass).length
  return {
    runMs: Math.round(performance.now() - t0),
    passed,
    failed: checks.length - passed,
    checks,
  }
}
