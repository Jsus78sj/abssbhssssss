import { ecGPa, type Project } from '../../types/model'
import type { AnalysisResults } from '../fem/types'
import type { DesignResults } from '../../types/design'
import { buildSlabSummaryRows } from './xlsxExport'
import { slabAreas } from '../geometry'

/** Escape ASCII text for PDF literal strings */
function pdfStr(s: string): string {
  // Replace non-ASCII characters with safe ASCII equivalents so standard Type1 Helvetica never produces garbled glyphs
  const clean = s
    .replace(/×/g, 'x')
    .replace(/·/g, '.')
    .replace(/−/g, '-')
    .replace(/—/g, '-')
    .replace(/²/g, '2')
    .replace(/³/g, '3')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/Σ/g, 'Sum')
    .replace(/[^ -~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return clean.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

/** Decode base64 DataURL (image/jpeg) into raw bytes and extract width & height from SOF marker */
export function parseJpegDataUrl(dataUrl?: string | null): { bytes: Uint8Array; width: number; height: number } | null {
  if (!dataUrl || !dataUrl.startsWith('data:image/jpeg;base64,')) return null
  const b64 = dataUrl.slice('data:image/jpeg;base64,'.length)
  let bin: string
  if (typeof atob === 'function') {
    bin = atob(b64)
  } else {
    // Node.js fallback for automated verification tests
    bin = (globalThis as unknown as { Buffer: { from(s: string, enc: string): { toString(enc: string): string } } }).Buffer.from(b64, 'base64').toString('binary')
  }
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null

  let pos = 2
  while (pos + 9 < bytes.length) {
    if (bytes[pos] !== 0xff) { pos++; continue }
    const marker = bytes[pos + 1]
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = (bytes[pos + 5] << 8) | bytes[pos + 6]
      const width = (bytes[pos + 7] << 8) | bytes[pos + 8]
      if (width > 0 && height > 0) return { bytes, width, height }
      return null
    }
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      pos += 2
    } else {
      const segLen = (bytes[pos + 2] << 8) | bytes[pos + 3]
      if (segLen < 2) break
      pos += 2 + segLen
    }
  }
  return null
}

/** Capture active 2D/3D canvas as JPEG data URL on a solid white background for clean PDF embedding */
export function captureCanvasJpeg(canvas: HTMLCanvasElement | null, quality = 0.9): string | null {
  if (!canvas || canvas.width < 10 || canvas.height < 10) return null
  try {
    const tmp = document.createElement('canvas')
    tmp.width = canvas.width
    tmp.height = canvas.height
    const ctx = tmp.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, tmp.width, tmp.height)
    ctx.drawImage(canvas, 0, 0)
    return tmp.toDataURL('image/jpeg', quality)
  } catch {
    return null
  }
}

interface PdfPageBuilder {
  cmds: string[]
  usesImg: boolean
}

/**
 * Pure-TypeScript zero-dependency PDF 1.4 structural calculation report generator (A4 Portrait).
 * Embeds the captured 2D Plan/Contour image and all BS 8110-97 analysis & design schedules.
 */
export function buildCalculationPdfBytes(
  project: Project,
  results: AnalysisResults,
  design: DesignResults | null,
  activeCaseName: string,
  canvasJpegDataUrl?: string | null,
): Uint8Array {
  const PAGE_W = 595.28 // A4 pt
  const PAGE_H = 841.89
  const ML = 38
  const MR = 38
  const CW = PAGE_W - ML - MR
  const BOT = 48

  const activeCase = results.cases[activeCaseName] ?? results.cases[results.caseOrder[0]]
  const img = parseJpegDataUrl(canvasJpegDataUrl)
  const pages: PdfPageBuilder[] = []
  let cur: PdfPageBuilder = { cmds: [], usesImg: false }
  let y = PAGE_H - 42

  const pushPage = (isFirst = false) => {
    cur = { cmds: [], usesImg: false }
    pages.push(cur)
    if (isFirst) {
      // Dark teal executive engineering header banner
      cur.cmds.push('0.086 0.188 0.227 rg', `0 ${PAGE_H - 72} ${PAGE_W} 72 re f`)
      cur.cmds.push('1 1 1 rg', 'BT /F2 15 Tf', `${ML} ${PAGE_H - 32} Td (ETABS Web - BS 8110-97 Structural Calculation Report) Tj ET`)
      const projLabel = pdfStr(project.name) || 'Structural Floor Project'
      cur.cmds.push('0.82 0.92 0.93 rg', 'BT /F1 9.5 Tf', `${ML} ${PAGE_H - 50} Td (Project: ${projLabel}  |  Code: BS 8110-97 Metric SI  |  Active Case: ${pdfStr(activeCase.name)}) Tj ET`)
      cur.cmds.push('0 0 0 rg')
      y = PAGE_H - 92
    } else {
      cur.cmds.push('0.043 0.431 0.447 RG 0.8 w', `${ML} ${PAGE_H - 34} m ${PAGE_W - MR} ${PAGE_H - 34} l S`)
      cur.cmds.push('0.35 0.4 0.45 rg', 'BT /F1 8 Tf', `${ML} ${PAGE_H - 28} Td (ETABS Web - BS 8110-97 Calculation Report  |  Case: ${pdfStr(activeCase.name)}) Tj ET`)
      cur.cmds.push('0 0 0 rg')
      y = PAGE_H - 52
    }
  }

  const ensureSpace = (needed: number) => {
    if (y - needed < BOT) pushPage(false)
  }

  let secNo = 0 // sections are numbered automatically, so optional sections never leave a gap
  const drawHeading = (rawTitle: string) => {
    const title = `${++secNo}. ${rawTitle}`
    ensureSpace(32 + 46) // keep the heading together with the table header + first rows (no orphan headings)
    y -= 6
    cur.cmds.push('0.92 0.96 0.96 rg', `${ML} ${y - 4} ${CW} 18 re f`)
    cur.cmds.push('0.043 0.431 0.447 rg', `${ML} ${y - 4} 3.5 18 re f`)
    cur.cmds.push('0.086 0.188 0.227 rg', 'BT /F2 10.5 Tf', `${ML + 9} ${y + 1.5} Td (${pdfStr(title)}) Tj ET`)
    cur.cmds.push('0 0 0 rg')
    y -= 20
  }

  const drawKeyVals = (items: [string, string][]) => {
    const colW = CW / 2
    const WIDE = 24 // values longer than this would collide with the neighbouring column -> own full-width row
    const put = (k: string, v: string, x: number) => {
      cur.cmds.push('0.4 0.44 0.5 rg', 'BT /F1 8.5 Tf', `${x + 4} ${y} Td (${pdfStr(k)}:) Tj ET`)
      cur.cmds.push('0.09 0.12 0.16 rg', 'BT /F2 8.5 Tf', `${x + 118} ${y} Td (${pdfStr(v)}) Tj ET`)
    }
    const endRow = () => {
      cur.cmds.push('0.88 0.9 0.92 RG 0.4 w', `${ML} ${y - 4} m ${PAGE_W - MR} ${y - 4} l S`)
      y -= 14.5
    }
    let pending: [string, string] | null = null
    const flush = () => {
      if (!pending) return
      ensureSpace(16); put(pending[0], pending[1], ML); endRow(); pending = null
    }
    for (const [k, v] of items) {
      if (v.length > WIDE) { flush(); ensureSpace(16); put(k, v, ML); endRow() }
      else if (!pending) pending = [k, v]
      else { ensureSpace(16); put(pending[0], pending[1], ML); put(k, v, ML + colW); endRow(); pending = null }
    }
    flush()
    y -= 4
  }

  const drawTable = (headers: string[], rows: string[][], colWeights: number[]) => {
    const wSum = colWeights.reduce((a, b) => a + b, 0)
    const widths = colWeights.map(w => (w / wSum) * CW)
    const rowH = 14.5
    const hdrH = 17

    const drawHeaderRow = () => {
      cur.cmds.push('0.086 0.188 0.227 rg', `${ML} ${y - hdrH + 4} ${CW} ${hdrH} re f`)
      cur.cmds.push('1 1 1 rg')
      let cx = ML
      for (let i = 0; i < headers.length; i++) {
        cur.cmds.push('BT /F2 7.8 Tf', `${(cx + 3).toFixed(1)} ${(y - 8).toFixed(1)} Td (${pdfStr(headers[i])}) Tj ET`)
        cx += widths[i]
      }
      cur.cmds.push('0 0 0 rg')
      y -= hdrH
    }

    ensureSpace(hdrH + rowH * 2)
    drawHeaderRow()

    for (let r = 0; r < rows.length; r++) {
      if (y - rowH < BOT) {
        pushPage(false)
        drawHeaderRow()
      }
      if (r % 2 === 1) {
        cur.cmds.push('0.955 0.97 0.975 rg', `${ML} ${y - rowH + 4} ${CW} ${rowH} re f`)
      }
      let cx = ML
      for (let c = 0; c < headers.length; c++) {
        const cell = rows[r][c] ?? ''
        const isFail = cell === 'FAIL'
        const isPass = cell === 'PASS'
        if (isFail) cur.cmds.push('0.70 0.15 0.12 rg')
        else if (isPass) cur.cmds.push('0.08 0.50 0.24 rg')
        else cur.cmds.push('0.10 0.13 0.17 rg')
        const font = c === 0 || isFail || isPass ? '/F2' : '/F1'
        const maxChars = Math.max(4, Math.floor(widths[c] / 4.5))
        const clipped = cell.length > maxChars ? cell.slice(0, maxChars - 1) + '.' : cell
        cur.cmds.push(`BT ${font} 7.6 Tf`, `${(cx + 3).toFixed(1)} ${(y - 7).toFixed(1)} Td (${pdfStr(clipped)}) Tj ET`)
        cx += widths[c]
      }
      cur.cmds.push('0.86 0.88 0.91 RG 0.35 w', `${ML} ${y - rowH + 4} m ${PAGE_W - MR} ${y - rowH + 4} l S`)
      y -= rowH
    }
    cur.cmds.push('0 0 0 rg')
    y -= 8
  }

  // ── Page 1: Executive Summary & Plan Image ──
  pushPage(true)

  const xs = project.grid.x.map(a => a.v)
  const ys = project.grid.y.map(a => a.v)
  const spanX = (Math.max(...xs) - Math.min(...xs)).toFixed(2)
  const spanY = (Math.max(...ys) - Math.min(...ys)).toFixed(2)

  drawHeading('Project Metadata & BS 8110-97 Design Parameters')
  drawKeyVals([
    ['Plan Dimensions', `${spanX} m x ${spanY} m`],
    ['Design Code', 'BS 8110-97 (Metric SI: kN, m, MPa)'],
    ['Concrete fcu / Ec', `${project.materials.fcu} MPa / ${ecGPa(project.materials.fcu).toFixed(1)} GPa`],
    ['Steel fy / Conc. wt', `${project.materials.fy} MPa / ${project.materials.gamma} kN/m3`],
    ['Model Elements', `${project.elements.slabs.length} Slabs, ${project.elements.beams.length} Beams, ${project.elements.columns.length} Cols, ${project.elements.openings.length} Openings`],
    ['FEM Mesh & Solver', `h=${results.mesh.meshSize} m, ${results.stats.nodes} Nodes, ${results.solveMs} ms`],
    ['Applied Load Sum P', `${activeCase.equilibrium.appliedKN.toFixed(2)} kN (${activeCase.name})`],
    ['Reactions Sum Fz', `${activeCase.equilibrium.reactionKN.toFixed(2)} kN (Err: ${activeCase.equilibrium.errorPercent.toFixed(4)}%)`],
    ['Max Deflection Uz', `${activeCase.summary.minUzMM.toFixed(2)} mm`],
    ['Max Col Reaction', `${activeCase.summary.maxColFz.toFixed(2)} kN`],
  ])

  // ── Loads summary (patterns, combinations, slab load groups, beam line loads) ──
  {
    const gamma = project.materials.gamma
    const combos = project.combos.slice(0, 2)
    const groups = new Map<string, { sec: string; sw: number; sdl: number; live: number; n: number; area: number }>()
    for (const sl of project.elements.slabs) {
      const t = (project.sections.slabs.find(q => q.name === sl.section)?.t ?? 0) / 1000
      const key = `${sl.section}|${sl.sdl}|${sl.live}`
      const g = groups.get(key) ?? { sec: sl.section, sw: gamma * t, sdl: sl.sdl, live: sl.live, n: 0, area: 0 }
      g.n++; g.area += slabAreas(sl, project.elements.openings).net
      groups.set(key, g)
    }
    const wOf = (f: Record<string, number>, g: { sw: number; sdl: number; live: number }) =>
      (f.Dead ?? 0) * g.sw + (f.SuperDead ?? 0) * g.sdl + (f.Live ?? 0) * g.live
    drawHeading('Loads & Load Combinations Summary')
    drawKeyVals([
      ...combos.map(c => [`Combo ${c.name}`, Object.entries(c.factors).map(([k, v]) => `${v}${k}`).join(' + ')] as [string, string]),
      ['Load Patterns', project.patterns.map(q => `${q.name}${q.selfWeight ? ' (SW=' + q.selfWeight + ')' : ''}`).join(', ')],
    ])
    drawTable(
      ['Section', 'Slabs', 'Net Area m2', 'Self-wt kN/m2', 'SDL kN/m2', 'Live kN/m2', ...combos.map(c => `w ${c.name} kN/m2`)],
      [...groups.values()].map(g => [
        g.sec, `${g.n}`, g.area.toFixed(2), g.sw.toFixed(2), g.sdl.toFixed(2), g.live.toFixed(2),
        ...combos.map(c => wOf(c.factors, g).toFixed(2)),
      ]),
      [1.1, 0.7, 1.1, 1.2, 1.0, 1.0, ...combos.map(() => 1.2)],
    )
    const withLL = project.elements.beams.filter(b => b.lineLoad > 0)
    if (withLL.length) {
      const tot = withLL.reduce((sum, b) => sum + b.lineLoad * Math.hypot(b.p2[0] - b.p1[0], b.p2[1] - b.p1[1]), 0)
      drawKeyVals([['Beam Line Loads', `${withLL.length} beams, total ${tot.toFixed(1)} kN (SDL)`]])
    }
  }

  if (img) {
    const maxW = CW
    const maxH = 265
    const ratio = img.width / img.height
    let dw = maxW, dh = dw / ratio
    if (dh > maxH) { dh = maxH; dw = dh * ratio }
    ensureSpace(dh + 30)
    drawHeading(`Structural Plan & Results Visualization (${activeCase.name})`)
    const ix = ML + (CW - dw) / 2
    const iy = y - dh
    cur.cmds.push('0.78 0.82 0.85 RG 0.7 w', `${(ix - 1).toFixed(1)} ${(iy - 1).toFixed(1)} ${(dw + 2).toFixed(1)} ${(dh + 2).toFixed(1)} re S`)
    cur.cmds.push(`q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${ix.toFixed(2)} ${iy.toFixed(2)} cm /Im1 Do Q`)
    cur.usesImg = true
    y = iy - 12
  }

  // ── Slab Forces Summary ──
  const slabSum = buildSlabSummaryRows(results, activeCase)
  drawHeading(`Slab Moments & Shear Summary (${activeCase.name})`)
  drawTable(
    ['Slab', 'Sec', 'Area m2', 'M11+', 'M11-', 'M22+', 'M22-', 'VMax kN/m', 'Min Uz mm'],
    slabSum.map(s => [
      s.slabId, s.section, s.area.toFixed(2), s.maxM11.toFixed(2), s.minM11.toFixed(2),
      s.maxM22.toFixed(2), s.minM22.toFixed(2), s.maxV.toFixed(2), s.minUz.toFixed(2),
    ]),
    [0.8, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 1.1, 1.1],
  )

  // ── BS 8110 Design Schedules ──
  if (design) {
    drawHeading(`Slab Reinforcement Schedule - BS 8110-97 (${design.ulsCase}/${design.slsCase})`)
    drawTable(
      ['Slab', 'h', 'Type', 'Bot B1(X)', 'Bot B2(Y)', 'Top T1(X)', 'Top T2(Y)', 'v/vc', 'L/d Act/All', 'Status'],
      design.slabs.map(s => [
        s.slabId, `${s.hMM}`, s.supportKind === 'Simply Supported' ? 'Simple' : s.supportKind,
        s.botX.notation, s.botY.notation, s.topX.notation, s.topY.notation,
        `${s.vMPa.toFixed(2)}/${s.vcMPa.toFixed(2)}`, `${s.actualLd.toFixed(1)}/${s.allowLd.toFixed(1)}`, s.status,
      ]),
      [0.7, 0.55, 1.0, 1.05, 1.05, 1.05, 1.05, 1.0, 1.15, 0.75],
    )

    drawHeading(`Beam Forces & Design Schedule - BS 8110-97 (${design.ulsCase})`)
    drawTable(
      ['Beam', 'Sec', 'M3+ kNm', 'Bot Bars', 'M3- kNm', 'Top Bars', 'V2 kN', 'Links', 'Status'],
      design.beams.map(b => [
        b.beamId, b.section, b.bottom.momentKNm.toFixed(1), b.bottom.notation,
        b.top.momentKNm.toFixed(1), b.top.notation, b.vEdKN.toFixed(1), b.linkNotation, b.status,
      ]),
      [0.7, 1.05, 0.9, 0.9, 0.9, 0.9, 0.85, 1.05, 0.75],
    )

    drawHeading(`Column Reactions & Axial Capacity Check - BS 8110-97 (${design.ulsCase})`)
    drawTable(
      ['Col', 'Sec', 'N (ULS) kN', 'Mx kNm', 'My kNm', 'Ncap kN', 'Util %', 'Bars', 'Status'],
      design.columns.map(c => [
        c.columnId, c.section, c.nEdKN.toFixed(1), c.mxKNm.toFixed(1), c.myKNm.toFixed(1),
        c.nCapKN.toFixed(1), `${(c.utilization * 100).toFixed(1)}%`, c.notation, c.status,
      ]),
      [0.7, 1.1, 1.1, 0.9, 0.9, 1.0, 0.85, 0.9, 0.75],
    )
  } else {
    drawHeading(`Column Reactions (${activeCase.name})`)
    drawTable(
      ['Col', 'Sec', 'X (m)', 'Y (m)', 'Fz (kN)', 'Mx (kNm)', 'My (kNm)'],
      activeCase.columns.map(c => [
        c.columnId, c.section, c.x.toFixed(2), c.y.toFixed(2), c.Fz.toFixed(2), c.Mx.toFixed(2), c.My.toFixed(2),
      ]),
      [0.8, 1.1, 0.8, 0.8, 1.1, 1.0, 1.0],
    )
  }

  // Add footer with page numbers on every page
  const totalPages = pages.length
  const dateStr = new Date().toISOString().slice(0, 10)
  pages.forEach((pg, idx) => {
    pg.cmds.push('0.82 0.85 0.88 RG 0.5 w', `${ML} 34 m ${PAGE_W - MR} 34 l S`)
    pg.cmds.push('0.45 0.5 0.55 rg', 'BT /F1 8 Tf', `${ML} 22 Td (Generated offline by ETABS Web - BS 8110-97  |  ${dateStr}) Tj ET`)
    pg.cmds.push('BT /F1 8 Tf', `${PAGE_W - MR - 52} 22 Td (Page ${idx + 1} of ${totalPages}) Tj ET`)
  })

  // ── Assemble PDF 1.4 binary byte stream ──
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  const offsets: number[] = [0] // obj 0 is free
  let bytePos = 0

  const pushBytes = (b: Uint8Array) => { chunks.push(b); bytePos += b.length }
  const pushStr = (s: string) => pushBytes(enc.encode(s))

  pushStr('%PDF-1.4\n%âãÏÓ\n')

  // Object IDs:
  // 1: Catalog, 2: Pages, 3: Helvetica (/F1), 4: Helvetica-Bold (/F2)
  // Optional 5: Image XObject (/Im1) if img present
  // Then pairs of (PageObj, ContentStreamObj) for each page
  const imgObjId = img ? 5 : null
  const firstPageObjId = img ? 6 : 5
  const pageObjIds = pages.map((_, i) => firstPageObjId + i * 2)

  const beginObj = (id: number) => {
    offsets[id] = bytePos
    pushStr(`${id} 0 obj
`)
  }

  beginObj(1)
  pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')

  beginObj(2)
  pushStr(`<< /Type /Pages /Count ${pages.length} /Kids [${pageObjIds.map(id => `${id} 0 R`).join(' ')}] >>
endobj
`)

  beginObj(3)
  pushStr('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n')

  beginObj(4)
  pushStr('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n')

  if (img && imgObjId) {
    beginObj(imgObjId)
    pushStr(
      `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>
stream
`,
    )
    pushBytes(img.bytes)
    pushStr('\nendstream\nendobj\n')
  }

  pages.forEach((pg, idx) => {
    const pId = pageObjIds[idx]
    const cId = pId + 1
    const streamStr = pg.cmds.join('\n')
    const streamBytes = enc.encode(streamStr)
    const xObj = pg.usesImg && imgObjId ? ` /XObject << /Im1 ${imgObjId} 0 R >>` : ''

    beginObj(pId)
    pushStr(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xObj} >> /Contents ${cId} 0 R >>
endobj
`,
    )

    beginObj(cId)
    pushStr(`<< /Length ${streamBytes.length} >>
stream
`)
    pushBytes(streamBytes)
    pushStr('\nendstream\nendobj\n')
  })

  const xrefPos = bytePos
  const objCount = offsets.length
  pushStr(`xref
0 ${objCount}
`)
  pushStr('0000000000 65535 f \n')
  for (let i = 1; i < objCount; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n 
`)
  }
  pushStr(`trailer
<< /Size ${objCount} /Root 1 0 R >>
startxref
${xrefPos}
%%EOF
`)

  const out = new Uint8Array(bytePos)
  let p = 0
  for (const c of chunks) { out.set(c, p); p += c.length }
  return out
}

export function exportCalculationReportPdf(
  project: Project,
  results: AnalysisResults,
  design: DesignResults | null,
  activeCaseName: string,
  canvas?: HTMLCanvasElement | null,
): void {
  const jpeg = captureCanvasJpeg(canvas ?? document.querySelector('#ws canvas') as HTMLCanvasElement | null)
  const bytes = buildCalculationPdfBytes(project, results, design, activeCaseName, jpeg)
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${(project.name || 'etabs-bs8110').replace(/\s+/g, '_')}_report.pdf`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

/** Open a full Arabic RTL print-ready HTML calculation report (browser Print -> Save as PDF) */
export function openArabicPrintReport(
  project: Project,
  results: AnalysisResults,
  design: DesignResults | null,
  activeCaseName: string,
  canvas?: HTMLCanvasElement | null,
): void {
  const activeCase = results.cases[activeCaseName] ?? results.cases[results.caseOrder[0]]
  const imgUrl = captureCanvasJpeg(canvas ?? document.querySelector('#ws canvas') as HTMLCanvasElement | null, 0.92)
  const slabSum = buildSlabSummaryRows(results, activeCase)
  const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير حسابي — ${esc(project.name)}</title>
<style>
body{font:12.5px/1.5 "Segoe UI",Tahoma,system-ui,sans-serif;color:#17202a;margin:20px}
.hd{background:#16303a;color:#fff;padding:14px 18px;border-radius:8px;margin-bottom:14px}
.hd h1{margin:0;font-size:18px}.hd p{margin:4px 0 0;opacity:.88;font-size:12px}
h2{font-size:14px;color:#16303a;border-right:4px solid #0b6e72;padding-right:8px;margin:16px 0 8px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;margin-bottom:10px}
.kv{display:flex;justify-content:space-between;border-bottom:1px dashed #d5dae1;padding:3px 0}
table{width:100%;border-collapse:collapse;font-size:11.5px;margin-bottom:12px}
th{background:#16303a;color:#fff;padding:5px 4px;text-align:right}
td{padding:4px;border-bottom:1px solid #d5dae1}
tr:nth-child(even) td{background:#f5f8f9}
.ok{color:#15803d;font-weight:700}.bad{color:#b3261e;font-weight:700}
img{max-width:100%;max-height:360px;display:block;margin:8px auto;border:1px solid #d5dae1;border-radius:6px}
@media print{button{display:none}body{margin:8mm}}
</style></head><body>
<div class="hd">
  <h1>التقرير الحسابي الإنشائي — ${esc(project.name)}</h1>
  <p>الكود البريطاني BS 8110-97 (وحدات Metric SI: kN, m, MPa) · حالة العرض: ${esc(activeCase.name)} · التاريخ: ${new Date().toLocaleDateString('ar-EG')}</p>
</div>
<button onclick="window.print()" style="padding:7px 14px;background:#0b6e72;color:#fff;border:0;border-radius:6px;cursor:pointer;margin-bottom:10px">🖨 طباعة / حفظ PDF بالعربية</button>
<h2>1. بيانات المشروع والاتزان الإنشائي</h2>
<div class="grid">
  <div class="kv"><span>مقاومة الخرسانة fcu</span><b>${project.materials.fcu} MPa (Ec = ${ecGPa(project.materials.fcu).toFixed(1)} GPa)</b></div>
  <div class="kv"><span>إجهاد الحديد fy</span><b>${project.materials.fy} MPa</b></div>
  <div class="kv"><span>مجموع الأحمال ΣP (${esc(activeCase.name)})</span><b>${activeCase.equilibrium.appliedKN.toFixed(2)} kN</b></div>
  <div class="kv"><span>مجموع ردود الأفعال ΣRz</span><b>${activeCase.equilibrium.reactionKN.toFixed(2)} kN (خطأ ${activeCase.equilibrium.errorPercent.toFixed(4)}%)</b></div>
  <div class="kv"><span>أقصى هبوط Uz</span><b>${activeCase.summary.minUzMM.toFixed(2)} mm</b></div>
  <div class="kv"><span>أقصى رد فعل عمود Fz</span><b>${activeCase.summary.maxColFz.toFixed(2)} kN</b></div>
</div>
${imgUrl ? `<h2>2. لقطة المسقط الأفقي وخريطة النتائج</h2><img src="${imgUrl}" alt="Plan Capture" />` : ''}
<h2>3. ملخص عزوم وقص البلاطات (${esc(activeCase.name)})</h2>
<table><thead><tr><th>البلاطة</th><th>القطاع</th><th>المساحة m²</th><th>M11+</th><th>M11−</th><th>M22+</th><th>M22−</th><th>VMax kN/m</th><th>Min Uz mm</th></tr></thead>
<tbody>${slabSum.map(s => `<tr><td><b>${esc(s.slabId)}</b></td><td>${esc(s.section)}</td><td>${s.area.toFixed(2)}</td><td>${s.maxM11.toFixed(2)}</td><td>${s.minM11.toFixed(2)}</td><td>${s.maxM22.toFixed(2)}</td><td>${s.minM22.toFixed(2)}</td><td>${s.maxV.toFixed(2)}</td><td>${s.minUz.toFixed(2)}</td></tr>`).join('')}</tbody></table>
${design ? `
<h2>4. جدول تسليح البلاطات (BS 8110-97)</h2>
<table><thead><tr><th>البلاطة</th><th>h mm</th><th>النوع</th><th>سفلي B1 (X)</th><th>سفلي B2 (Y)</th><th>علوي T1 (X)</th><th>علوي T2 (Y)</th><th>قص v/vc</th><th>L/d</th><th>الحالة</th></tr></thead>
<tbody>${design.slabs.map(s => `<tr><td><b>${esc(s.slabId)}</b></td><td>${s.hMM}</td><td>${esc(s.supportKind)}</td><td>${esc(s.botX.notation)}</td><td>${esc(s.botY.notation)}</td><td>${esc(s.topX.notation)}</td><td>${esc(s.topY.notation)}</td><td>${s.vMPa.toFixed(2)}/${s.vcMPa.toFixed(2)}</td><td>${s.actualLd.toFixed(1)}/${s.allowLd.toFixed(1)}</td><td class="${s.status === 'FAIL' ? 'bad' : 'ok'}">${s.status}</td></tr>`).join('')}</tbody></table>
<h2>5. جدول تسليح الكمرات (BS 8110-97)</h2>
<table><thead><tr><th>الكمرة</th><th>القطاع</th><th>M3+ kN·m</th><th>سفلي</th><th>M3− kN·m</th><th>علوي</th><th>V2 kN</th><th>الكانات</th><th>الحالة</th></tr></thead>
<tbody>${design.beams.map(b => `<tr><td><b>${esc(b.beamId)}</b></td><td>${esc(b.section)}</td><td>${b.bottom.momentKNm.toFixed(1)}</td><td>${esc(b.bottom.notation)}</td><td>${b.top.momentKNm.toFixed(1)}</td><td>${esc(b.top.notation)}</td><td>${b.vEdKN.toFixed(1)}</td><td>${esc(b.linkNotation)}</td><td class="${b.status === 'FAIL' ? 'bad' : 'ok'}">${b.status}</td></tr>`).join('')}</tbody></table>
<h2>6. جدول ردود أفعال وفحص الأعمدة</h2>
<table><thead><tr><th>العمود</th><th>القطاع</th><th>N (ULS) kN</th><th>Ncap kN</th><th>الاستغلال %</th><th>التسليح</th><th>الحالة</th></tr></thead>
<tbody>${design.columns.map(c => `<tr><td><b>${esc(c.columnId)}</b></td><td>${esc(c.section)}</td><td>${c.nEdKN.toFixed(1)}</td><td>${c.nCapKN.toFixed(1)}</td><td>${(c.utilization * 100).toFixed(1)}%</td><td>${esc(c.notation)}</td><td class="${c.status === 'FAIL' ? 'bad' : 'ok'}">${c.status}</td></tr>`).join('')}</tbody></table>
` : ''}
</body></html>`

  const w = window.open('', '_blank')
  if (w) {
    w.document.open()
    w.document.write(html)
    w.document.close()
  }
}
