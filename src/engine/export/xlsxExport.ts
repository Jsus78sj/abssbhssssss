import type { Project } from '../../types/model'
import { ecGPa } from '../../types/model'
import type { AnalysisResults, CaseResult } from '../fem/types'
import type { DesignResults } from '../../types/design'
import { woodArmerSigned } from '../fem/fieldUtils'

export type CellVal = string | number | null | undefined

export interface SheetSpec {
  name: string
  headers: string[]
  rows: CellVal[][]
  colWidths?: number[]
}

/* ── CRC-32 for uncompressed ZIP (STORE method 0) ── */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    t[i] = c >>> 0
  }
  return t
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function buildZip(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder()
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const e of entries) {
    const nameBytes = enc.encode(e.name)
    const crc = crc32(e.data)
    const size = e.data.length

    // Local File Header (30 bytes + name)
    const lfh = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(lfh.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true) // version needed
    lv.setUint16(6, 0x0800, true) // UTF-8 filename flag
    lv.setUint16(8, 0, true) // method 0 = STORE
    lv.setUint16(10, 0, true)
    lv.setUint16(12, 0x0021, true) // DOS date 1980-01-01 (a zero date = month 0/day 0 is invalid)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, size, true)
    lv.setUint32(22, size, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    lfh.set(nameBytes, 30)
    localParts.push(lfh, e.data)

    // Central Directory Header (46 bytes + name)
    const cdh = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(cdh.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, 0, true)
    cv.setUint16(14, 0x0021, true) // DOS date 1980-01-01
    cv.setUint32(16, crc, true)
    cv.setUint32(20, size, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true)
    cv.setUint16(32, 0, true)
    cv.setUint16(34, 0, true)
    cv.setUint16(36, 0, true)
    cv.setUint32(38, 0, true)
    cv.setUint32(42, offset, true)
    cdh.set(nameBytes, 46)
    centralParts.push(cdh)

    offset += lfh.length + size
  }

  let cdSize = 0
  for (const p of centralParts) cdSize += p.length

  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)
  ev.setUint16(20, 0, true)

  const total = offset + cdSize + 22
  const out = new Uint8Array(total)
  let pos = 0
  for (const p of localParts) { out.set(p, pos); pos += p.length }
  for (const p of centralParts) { out.set(p, pos); pos += p.length }
  out.set(eocd, pos)
  return out
}

function xmlEsc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function colLetter(idx: number): string {
  let n = idx + 1, s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

function sanitizeSheetName(name: string): string {
  return name.replace(/[\\/*?:[\]]/g, '_').slice(0, 31) || 'Sheet'
}

function buildWorksheetXml(sheet: SheetSpec): string {
  const cols = sheet.headers.length
  const widths = sheet.colWidths ?? sheet.headers.map((h, ci) => {
    let mx = h.length + 3
    for (let r = 0; r < Math.min(sheet.rows.length, 60); r++) {
      const v = sheet.rows[r][ci]
      const len = v == null ? 0 : String(v).length + 2
      if (len > mx) mx = len
    }
    return Math.min(34, Math.max(10, mx))
  })

  const colXml = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>',
    `<cols>${colXml}</cols>`,
    '<sheetData>',
  ]

  // Header row (style 1 = bold dark teal header with white text)
  let rowXml = '<row r="1">'
  for (let c = 0; c < cols; c++) {
    rowXml += `<c r="${colLetter(c)}1" t="inlineStr" s="1"><is><t>${xmlEsc(sheet.headers[c])}</t></is></c>`
  }
  rowXml += '</row>'
  lines.push(rowXml)

  // Data rows
  for (let r = 0; r < sheet.rows.length; r++) {
    const rn = r + 2
    const row = sheet.rows[r]
    const zebra = r % 2 === 1
    let rStr = `<row r="${rn}">`
    for (let c = 0; c < cols; c++) {
      const v = row[c]
      if (v === null || v === undefined || v === '') continue
      const ref = `${colLetter(c)}${rn}`
      if (typeof v === 'number' && Number.isFinite(v)) {
        const sId = zebra ? 3 : 2
        rStr += `<c r="${ref}" s="${sId}"><v>${v}</v></c>`
      } else {
        const sId = zebra ? 5 : 4
        rStr += `<c r="${ref}" t="inlineStr" s="${sId}"><is><t>${xmlEsc(String(v))}</t></is></c>`
      }
    }
    rStr += '</row>'
    lines.push(rStr)
  }

  lines.push('</sheetData>')
  if (cols > 0) {
    lines.push(`<autoFilter ref="A1:${colLetter(cols - 1)}${sheet.rows.length + 1}"/>`)
  }
  lines.push('</worksheet>')
  return lines.join('')
}

export function buildXlsxBytes(sheets: SheetSpec[]): Uint8Array {
  const enc = new TextEncoder()
  const safeSheets = sheets.map((s, i) => ({ ...s, name: sanitizeSheetName(s.name || `Sheet${i + 1}`) }))

  const contentTypes = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    ...safeSheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`),
    '</Types>',
  ].join('')

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>'

  const wbXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    '<sheets>',
    ...safeSheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`),
    '</sheets></workbook>',
  ].join('')

  const wbRels = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    ...safeSheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`),
    `<Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    '</Relationships>',
  ].join('')

  // Styles: 0=default, 1=header(bold white on #16303A), 2=num, 3=num-zebra, 4=text, 5=text-zebra
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="0.00"/></numFmts>
  <fonts count="2">
    <font><sz val="10"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF16303A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF4F7F8"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFD5DAE1"/></left>
      <right style="thin"><color rgb="FFD5DAE1"/></right>
      <top style="thin"><color rgb="FFD5DAE1"/></top>
      <bottom style="thin"><color rgb="FFD5DAE1"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="6">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1"/>
  </cellXfs>
</styleSheet>`

  const entries: { name: string; data: Uint8Array }[] = [
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'xl/workbook.xml', data: enc.encode(wbXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(wbRels) },
    { name: 'xl/styles.xml', data: enc.encode(stylesXml) },
    ...safeSheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: enc.encode(buildWorksheetXml(s)),
    })),
  ]

  return buildZip(entries)
}

export function buildSlabSummaryRows(results: AnalysisResults, activeCase: CaseResult) {
  const bySlab = new Map<string, {
    slabId: string; section: string; elems: number; area: number
    maxM11: number; minM11: number; maxM22: number; minM22: number; maxMMax: number; maxV: number; minUz: number
  }>()
  const { shells: meshShells } = results.mesh
  for (let i = 0; i < activeCase.shells.length; i++) {
    const sf = activeCase.shells[i], ms = meshShells[i]
    let wMin = 0
    for (const nd of ms.nodes) if (activeCase.nodalW[nd] < wMin) wMin = activeCase.nodalW[nd]
    const cur = bySlab.get(sf.slabId) ?? {
      slabId: sf.slabId, section: ms.section, elems: 0, area: 0,
      maxM11: -Infinity, minM11: Infinity, maxM22: -Infinity, minM22: Infinity, maxMMax: -Infinity, maxV: 0, minUz: 0,
    }
    cur.elems += 1
    cur.area += ms.area
    if (sf.M11 > cur.maxM11) cur.maxM11 = sf.M11
    if (sf.M11 < cur.minM11) cur.minM11 = sf.M11
    if (sf.M22 > cur.maxM22) cur.maxM22 = sf.M22
    if (sf.M22 < cur.minM22) cur.minM22 = sf.M22
    if (sf.MMax > cur.maxMMax) cur.maxMMax = sf.MMax
    if (sf.VMax > cur.maxV) cur.maxV = sf.VMax
    if (wMin < cur.minUz) cur.minUz = wMin
    bySlab.set(sf.slabId, cur)
  }
  return [...bySlab.values()]
}

export function exportResultsToXlsx(
  project: Project,
  results: AnalysisResults,
  caseName: string,
  selectionFilter?: Set<string>,
  design?: DesignResults | null,
): void {
  const c = results.cases[caseName]
  if (!c) return
  const hasSel = selectionFilter && selectionFilter.size > 0
  const r3 = (n: number) => Math.round(n * 1000) / 1000

  const slabSum = buildSlabSummaryRows(results, c).filter(s => !hasSel || selectionFilter!.has(s.slabId))
  const shells = c.shells.filter(s => !hasSel || selectionFilter!.has(s.slabId))
  const beams = c.beams.filter(b => !hasSel || selectionFilter!.has(b.beamId))
  const cols = c.columns.filter(col => !hasSel || selectionFilter!.has(col.columnId))

  const sheets: SheetSpec[] = [
    {
      name: 'Summary',
      headers: ['Parameter', 'Value', 'Unit'],
      rows: [
        ['Project', project.name, '-'],
        ['Design Code', 'BS 8110-97 (Metric SI)', '-'],
        ['Load Case / Combo', c.name, '-'],
        ['Concrete fcu', project.materials.fcu, 'MPa'],
        ['Steel fy', project.materials.fy, 'MPa'],
        ['Modulus Ec', r3(ecGPa(project.materials.fcu)), 'GPa'],
        ['Mesh Size', results.mesh.meshSize, 'm'],
        ['FEM Nodes', results.stats.nodes, '-'],
        ['Shell Elements (Q4 / T3)', `${results.stats.shellsQ4} / ${results.stats.shellsT3}`, '-'],
        ['Solve Time', results.solveMs, 'ms'],
        ['Applied Load ΣP', r3(c.equilibrium.appliedKN), 'kN'],
        ['Total Reaction ΣRz', r3(c.equilibrium.reactionKN), 'kN'],
        ['Equilibrium Error', r3(c.equilibrium.errorPercent), '%'],
        ['Max Downward Deflection Uz', r3(c.summary.minUzMM), 'mm'],
        ['Max Slab M11 (+)', r3(c.summary.maxM11), 'kN·m/m'],
        ['Min Slab M11 (-)', r3(c.summary.minM11), 'kN·m/m'],
        ['Max Slab M22 (+)', r3(c.summary.maxM22), 'kN·m/m'],
        ['Min Slab M22 (-)', r3(c.summary.minM22), 'kN·m/m'],
        ['Max Slab Shear VMax', r3(c.summary.maxVSlab), 'kN/m'],
        ['Max Beam M3 (+)', r3(c.summary.maxBeamM3), 'kN·m'],
        ['Min Beam M3 (-)', r3(c.summary.minBeamM3), 'kN·m'],
        ['Max Beam Shear V2', r3(c.summary.maxBeamV2), 'kN'],
        ['Max Column Reaction Fz', r3(c.summary.maxColFz), 'kN'],
      ],
    },
    {
      name: 'Slab_Summary',
      headers: ['Slab', 'Section', 'Net Area (m2)', 'M11+ (kNm/m)', 'M11- (kNm/m)', 'M22+ (kNm/m)', 'M22- (kNm/m)', 'VMax (kN/m)', 'Min Uz (mm)'],
      rows: slabSum.map(s => [s.slabId, s.section, r3(s.area), r3(s.maxM11), r3(s.minM11), r3(s.maxM22), r3(s.minM22), r3(s.maxV), r3(s.minUz)]),
    },
    {
      name: 'Shell_Forces',
      headers: ['Elem', 'Slab', 'X (m)', 'Y (m)', 'M11 (kNm/m)', 'M22 (kNm/m)', 'M12 (kNm/m)', 'Mx* (kNm/m)', 'My* (kNm/m)', 'MMax', 'MMin', 'V13 (kN/m)', 'V23 (kN/m)', 'VMax (kN/m)'],
      rows: shells.map(s => [s.elemId, s.slabId, r3(s.cx), r3(s.cy), r3(s.M11), r3(s.M22), r3(s.M12), r3(woodArmerSigned(s.M11, s.M12)), r3(woodArmerSigned(s.M22, s.M12)), r3(s.MMax), r3(s.MMin), r3(s.V13), r3(s.V23), r3(s.VMax)]),
    },
    {
      name: 'Beam_Forces',
      headers: ['Beam', 'Section', 'Length (m)', 'Max M3+ (kNm)', 'Min M3- (kNm)', 'Max |V2| (kN)', 'Max |T| (kNm)'],
      rows: beams.map(b => [b.beamId, b.section, r3(b.length), r3(b.maxM3), r3(b.minM3), r3(b.maxV2), r3(b.maxT)]),
    },
    {
      name: 'Beam_Stations',
      headers: ['Beam', 'Station s (m)', 'M3 (kNm)', 'V2 (kN)', 'T (kNm)', 'Uz (mm)'],
      rows: beams.flatMap(b => b.stations.map(st => [b.beamId, r3(st.s), r3(st.M3), r3(st.V2), r3(st.T), r3(st.Uz)])),
    },
    {
      name: 'Column_Reactions',
      headers: ['Column', 'Section', 'X (m)', 'Y (m)', 'Fz (kN)', 'Mx (kNm)', 'My (kNm)'],
      rows: cols.map(col => [col.columnId, col.section, r3(col.x), r3(col.y), r3(col.Fz), r3(col.Mx), r3(col.My)]),
    },
    {
      name: 'Joint_Displacements',
      headers: ['Node', 'X (m)', 'Y (m)', 'Uz (mm)'],
      rows: results.mesh.nodes.map(nd => [nd.id, r3(nd.x), r3(nd.y), r3(c.nodalW[nd.id])]),
    },
    ...(design ? [
      {
        name: 'Slab_Design_BS8110',
        headers: ['Slab', 'h (mm)', 'Type', 'B1 (X)', 'As_req B1', 'B2 (Y)', 'As_req B2', 'T1 (X)', 'T2 (Y)', 'v (MPa)', 'vc (MPa)', 'L/d Actual', 'L/d Allow', 'Uz_long (mm)', 'Status'],
        rows: design.slabs.filter(s => !hasSel || selectionFilter!.has(s.slabId)).map(s => [
          s.slabId, s.hMM, s.supportKind, s.botX.notation, Math.round(s.botX.asReqMM2), s.botY.notation, Math.round(s.botY.asReqMM2),
          s.topX.notation, s.topY.notation, r3(s.vMPa), r3(s.vcMPa), r3(s.actualLd), r3(s.allowLd), r3(s.uzLongMM), s.status,
        ]),
      },
      {
        name: 'Beam_Design_BS8110',
        headers: ['Beam', 'Section', 'M3+ (kNm)', 'Bot Bars', 'As_bot_req', 'M3- (kNm)', 'Top Bars', 'As_top_req', 'V2 (kN)', 'Links', 'v (MPa)', 'vc (MPa)', 'Status'],
        rows: design.beams.filter(b => !hasSel || selectionFilter!.has(b.beamId)).map(b => [
          b.beamId, b.section, r3(b.bottom.momentKNm), b.bottom.notation, Math.round(b.bottom.asGovMM2),
          r3(b.top.momentKNm), b.top.notation, Math.round(b.top.asGovMM2), r3(b.vEdKN), b.linkNotation, r3(b.vMPa), r3(b.vcMPa), b.status,
        ]),
      },
      {
        name: 'Column_Check_BS8110',
        headers: ['Column', 'Section', 'N_ULS (kN)', 'N_cap (kN)', 'Util (%)', 'Bars', 'Asc_prov (mm2)', 'Asc_req (mm2)', 'Status'],
        rows: design.columns.filter(col => !hasSel || selectionFilter!.has(col.columnId)).map(col => [
          col.columnId, col.section, r3(col.nEdKN), r3(col.nCapKN), r3(col.utilization * 100), col.notation, Math.round(col.ascProvMM2), Math.round(col.ascReqMM2), col.status,
        ]),
      },
    ] : []),
  ]

  const bytes = buildXlsxBytes(sheets)
  downloadBlob(
    new Blob([bytes.buffer as ArrayBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    `${(project.name || 'etabs-web').replace(/\s+/g, '_')}_${c.name}_results.xlsx`,
  )
}

export function exportTableToCsv(filename: string, headers: string[], rows: CellVal[][]): void {
  const esc = (v: CellVal) => {
    const s = v == null ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.split('"').join('""')}"` : s
  }
  const csv = '\uFEFF' + [headers.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\n')
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename.endsWith('.csv') ? filename : filename + '.csv')
}

export function downloadCanvasPng(canvas: HTMLCanvasElement | null, filename: string): void {
  if (!canvas) return
  canvas.toBlob(blob => {
    if (!blob) return
    downloadBlob(blob, filename.endsWith('.png') ? filename : filename + '.png')
  }, 'image/png')
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
