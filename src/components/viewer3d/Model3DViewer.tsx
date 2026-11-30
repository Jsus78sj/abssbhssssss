import { useCallback, useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { useProjectStore } from '../../store/useProjectStore'
import { useAnalysisStore } from '../../store/useAnalysisStore'
import { downloadCanvasPng } from '../../engine/export/xlsxExport'
import { fieldLabel, fieldUnit } from '../../engine/fem/fieldUtils'
import { buildSceneData, getBounds, updateDeformedZ, type Layer, type RGB, type SceneData } from './sceneData'

// Colours are authored in sRGB (same ramp as the 2D contour + CSS legend) → no colour-space conversion in Three.
THREE.ColorManagement.enabled = false

const cssVar = (n: string, fb: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || fb
const toRgb = (n: string, fb: string): RGB => {
  try { const c = new THREE.Color(cssVar(n, fb)); return [c.r, c.g, c.b] } catch { const c = new THREE.Color(fb); return [c.r, c.g, c.b] }
}

interface Bound { attr: THREE.BufferAttribute; layer: Layer }

function disposeGroup(g: THREE.Object3D) {
  g.traverse(o => {
    const m = o as THREE.Mesh
    if (m.geometry) m.geometry.dispose()
    const mat = m.material as THREE.Material | THREE.Material[] | undefined
    for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      (x as THREE.SpriteMaterial).map?.dispose()
      x.dispose()
    }
  })
  g.clear()
}

function textSprite(text: string, color: string, worldH: number): THREE.Sprite {
  const c = document.createElement('canvas'); c.width = 128; c.height = 48
  const g = c.getContext('2d')!
  g.font = '600 28px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.lineWidth = 5; g.strokeStyle = 'rgba(255,255,255,0.85)'; g.strokeText(text, 64, 24)
  g.fillStyle = color; g.fillText(text, 64, 24)
  const tex = new THREE.CanvasTexture(c)
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }))
  sp.scale.set(worldH * (128 / 48), worldH, 1); sp.renderOrder = 10
  return sp
}

export default function Model3DViewer() {
  const project = useProjectStore(s => s.project)
  const an = useAnalysisStore()
  const wrap = useRef<HTMLDivElement>(null)
  const [legend, setLegend] = useState<SceneData['legend']>(null)
  const T = useRef({
    renderer: null as THREE.WebGLRenderer | null, scene: null as THREE.Scene | null, camera: null as THREE.PerspectiveCamera | null,
    controls: null as OrbitControls | null, group: null as THREE.Group | null,
    bound: [] as Bound[], phase: 1, raf: 0, fitted: false,
  })
  const live = useRef({ project, an })
  live.current = { project, an }

  const render = useCallback(() => {
    const t = T.current
    if (t.renderer && t.scene && t.camera) t.renderer.render(t.scene, t.camera)
  }, [])

  const applyDeform = useCallback(() => {
    const { an: st } = live.current, t = T.current
    const cs = st.results?.cases[st.activeCase]
    if (!cs) return
    const k = (st.deformScale * t.phase) / 1000      // nodalW (mm) → visual metres
    for (const b of t.bound) { updateDeformedZ(b.layer, cs.nodalW, k); b.attr.needsUpdate = true }
  }, [])

  const fitCam = useCallback((az = -0.68, el = 0.54) => {
    const t = T.current
    if (!t.camera || !t.controls) return
    const { cx, cy, cz, span } = getBounds(live.current.project)
    const d = span * 1.35
    t.camera.position.set(cx - d * Math.cos(el) * Math.sin(az), cy - d * Math.cos(el) * Math.cos(az), cz + d * Math.sin(el))
    t.controls.target.set(cx, cy, cz)
    t.camera.near = span * 0.01; t.camera.far = span * 60; t.camera.updateProjectionMatrix()
    t.controls.update(); render()
  }, [render])

  /* ---------- mount: renderer, camera, controls, resize ---------- */
  useEffect(() => {
    const el = wrap.current!, t = T.current
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.domElement.style.cssText = 'display:block;touch-action:none;cursor:grab'
    renderer.domElement.addEventListener('contextmenu', e => e.preventDefault())
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1000)
    camera.up.set(0, 0, 1)                                     // Z is up (plan = XY)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = false
    controls.minPolarAngle = 0.02; controls.maxPolarAngle = 3.02
    controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }
    controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }
    controls.addEventListener('change', render)
    const group = new THREE.Group(); scene.add(group)
    Object.assign(t, { renderer, scene, camera, controls, group })

    const ro = new ResizeObserver(() => {
      const w = el.clientWidth, h = el.clientHeight
      if (w < 2 || h < 2) return
      renderer.setSize(w, h, false); renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px'
      camera.aspect = w / h; camera.updateProjectionMatrix()
      if (!t.fitted && w > 50) { t.fitted = true; fitCam() } else render()
    })
    ro.observe(el)
    return () => {
      ro.disconnect(); cancelAnimationFrame(t.raf)
      controls.removeEventListener('change', render); controls.dispose()
      disposeGroup(group); renderer.dispose(); renderer.domElement.remove()
      Object.assign(t, { renderer: null, scene: null, camera: null, controls: null, group: null, bound: [], fitted: false })
    }
  }, [fitCam, render])

  /* ---------- (re)build scene content when model / results / display options change ---------- */
  const rebuild = useCallback(() => {
    const t = T.current, { project: p, an: st } = live.current
    if (!t.group || !t.scene) return
    disposeGroup(t.group); t.bound = []
    const pal = { ac: toRgb('--ac', '#0b6e72'), ink: toRgb('--ink', '#1a2530'), mut: toRgb('--mut', '#7a8794'), bad: toRgb('--bad', '#c62828'), bg: toRgb('--pn', '#ffffff') }
    t.scene.background = new THREE.Color(pal.bg[0], pal.bg[1], pal.bg[2])
    const data = buildSceneData(p, {
      results: st.results, activeCase: st.activeCase, overlay: st.overlay, extrude3d: st.extrude3d,
      showMesh: st.showMesh, wireShadow: st.wireShadow, showReactions: st.showReactions,
    }, pal)
    const { span, H } = data.bounds

    const attrOf = (l: Layer) => {
      const g = new THREE.BufferGeometry()
      const pos = new THREE.BufferAttribute(l.pos, 3); pos.setUsage(THREE.DynamicDrawUsage)
      g.setAttribute('position', pos); g.setAttribute('color', new THREE.BufferAttribute(l.col, 3))
      if (l.nodeOf.some(n => n >= 0)) t.bound.push({ attr: pos, layer: l })
      return g
    }
    for (const l of data.tris) {
      const mat = new THREE.MeshBasicMaterial({
        vertexColors: true, side: THREE.DoubleSide, transparent: l.opacity < 1, opacity: l.opacity,
        depthWrite: l.opacity >= 0.85, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      })
      const m = new THREE.Mesh(attrOf(l), mat); m.frustumCulled = false; t.group.add(m)
    }
    for (const { layer, dashed, opacity } of data.lines) {
      const mat = dashed
        ? new THREE.LineDashedMaterial({ vertexColors: true, transparent: true, opacity, dashSize: span * 0.012, gapSize: span * 0.008 })
        : new THREE.LineBasicMaterial({ vertexColors: true, transparent: opacity < 1, opacity })
      const ls = new THREE.LineSegments(attrOf(layer), mat); ls.frustumCulled = false
      if (dashed) ls.computeLineDistances()
      t.group.add(ls)
    }
    // supports
    const supMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(pal.ac[0], pal.ac[1], pal.ac[2]) })
    const mutMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(pal.mut[0], pal.mut[1], pal.mut[2]) })
    const boxG = new THREE.BoxGeometry(span * 0.03, span * 0.03, span * 0.006)
    const coneG = new THREE.ConeGeometry(span * 0.016, span * 0.03, 4); coneG.rotateX(Math.PI / 2)
    for (const s of data.supports) {
      const m = s.fixed ? new THREE.Mesh(boxG, supMat) : new THREE.Mesh(coneG, mutMat)
      m.position.set(s.x, s.y, s.z - (s.fixed ? span * 0.003 : span * 0.015)); t.group.add(m)
    }
    // reaction arrows + Fz labels
    const badHex = new THREE.Color(pal.bad[0], pal.bad[1], pal.bad[2]).getHex()
    for (const r of data.reactions) {
      const len = span * (0.04 + 0.09 * r.rel), up = r.Fz >= 0
      const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, up ? 1 : -1), new THREE.Vector3(r.x, r.y, r.z - len), len, badHex, len * 0.3, len * 0.18)
      t.group.add(arrow)
      const sp = textSprite(r.Fz.toFixed(0), '#b71c1c', span * 0.03)
      sp.position.set(r.x, r.y, r.z - len - span * 0.025); t.group.add(sp)
    }
    // axes gizmo at the plan origin corner
    const X = p.grid.x.map(a => a.v), Y = p.grid.y.map(a => a.v)
    const axes = new THREE.AxesHelper(span * 0.1); axes.position.set(X.length ? Math.min(...X) : 0, Y.length ? Math.min(...Y) : 0, -H); t.group.add(axes)

    setLegend(data.legend)
    applyDeform(); render()
  }, [applyDeform, render])

  useEffect(() => { rebuild() }, [rebuild, project, an.results, an.activeCase, an.overlay, an.showMesh, an.wireShadow, an.extrude3d, an.showReactions])

  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', rebuild)
    return () => mq.removeEventListener('change', rebuild)
  }, [rebuild])

  /* ---------- deformation scale / animation ---------- */
  useEffect(() => {
    const t = T.current
    cancelAnimationFrame(t.raf)
    if (!an.animate3d || !an.results) { t.phase = 1; applyDeform(); render(); return }
    let stop = false
    const start = performance.now()
    const tick = (now: number) => {
      if (stop) return
      t.phase = 0.5 - 0.5 * Math.cos(((now - start) / 1000) * 2.6)
      applyDeform(); render()
      t.raf = requestAnimationFrame(tick)
    }
    t.raf = requestAnimationFrame(tick)
    return () => { stop = true; cancelAnimationFrame(t.raf); t.phase = 1 }
  }, [an.animate3d, an.results, an.deformScale, an.activeCase, applyDeform, render])

  const dolly = (f: number) => {
    const t = T.current
    if (!t.camera || !t.controls) return
    const v = t.camera.position.clone().sub(t.controls.target).multiplyScalar(1 / f)
    t.camera.position.copy(t.controls.target).add(v); t.controls.update(); render()
  }
  const cs = an.results?.cases[an.activeCase]
  const field = an.overlay === 'none' ? 'Uz' : an.overlay

  return (
    <div className="pcv">
      <div className="v3d-bar">
        <button className="btn sm" onClick={() => fitCam(-0.68, 0.54)}>Iso 3D</button>
        <button className="btn sm" onClick={() => fitCam(0, 1.52)}>Top</button>
        <button className="btn sm" onClick={() => fitCam(0, 0.04)}>Front XZ</button>
        <button className="btn sm" onClick={() => fitCam(-Math.PI / 2, 0.04)}>Side YZ</button>
        <button className={'btn sm' + (an.extrude3d ? ' p' : '')} onClick={() => an.toggleExtrude3d()} title="عرض الأبعاد الحقيقية للأعمدة والكمرات والبلاطات">Extrude</button>
        {an.results && (
          <>
            <label className="v3d-sc">
              <span>تضخيم الهبوط ({an.deformScale}×)</span>
              <input type="range" min={0} max={600} step={10} value={an.deformScale} onChange={e => an.setDeformScale(parseInt(e.target.value, 10))} />
            </label>
            <button className={'btn sm' + (an.wireShadow ? ' p' : '')} onClick={() => an.toggleWireShadow()}>Wire Shadow</button>
            <button className={'btn sm' + (an.animate3d ? ' p' : '')} onClick={() => an.toggleAnimate3d()}>
              {an.animate3d ? '⏸ إيقاف الحركة' : '▶ حركة التشوه'}
            </button>
          </>
        )}
        <button
          className="btn sm"
          style={{ marginInlineStart: 'auto' }}
          onClick={() => { render(); downloadCanvasPng(T.current.renderer?.domElement ?? null, `${project.name || 'etabs'}_3D_${an.activeCase}.png`) }}
        >
          📷 حفظ PNG
        </button>
      </div>
      <div className="pcv-wrap" ref={wrap}>
        <div style={{ position: 'absolute', top: 8, insetInlineEnd: 12, fontSize: 11, color: 'var(--mut)', pointerEvents: 'none', zIndex: 2 }}>
          3D Three.js · {an.extrude3d ? 'Extruded' : 'Wire'} · {an.activeCase}
        </div>
        {legend && cs && (
          <div style={{ position: 'absolute', left: 8, bottom: 8, zIndex: 2, background: 'var(--pn)', border: '1px solid var(--ln)', borderRadius: 6, padding: '6px 8px', width: 228, pointerEvents: 'none' }}>
            <div style={{ font: '600 10px system-ui', color: 'var(--ink)', marginBottom: 4 }}>3D {fieldLabel(field)} [{fieldUnit(field)}] ({cs.name})</div>
            <div style={{ height: 10, background: 'linear-gradient(90deg,hsl(240,84%,50%),hsl(180,84%,50%),hsl(120,84%,50%),hsl(60,84%,50%),hsl(0,84%,50%))' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', font: '10px system-ui', color: 'var(--mut)', marginTop: 3 }}>
              <span>{legend.vMin.toFixed(2)}</span><span>{(0.5 * (legend.vMin + legend.vMax)).toFixed(2)}</span><span>{legend.vMax.toFixed(2)}</span>
            </div>
          </div>
        )}
        <div className="zoom">
          <button className="btn" aria-label="تكبير" onClick={() => dolly(1.25)}>+</button>
          <button className="btn" aria-label="تصغير" onClick={() => dolly(1 / 1.25)}>−</button>
          <button className="btn" aria-label="إعادة ضبط" onClick={() => fitCam()}>⤢</button>
        </div>
      </div>
      <div className="status">
        <span className="mut">اسحب للتدوير ثلاثي الأبعاد · Shift+سحب أو الزر الأيمن للتحريك · عجلة الفأرة أو إصبعان للتكبير</span>
      </div>
    </div>
  )
}
