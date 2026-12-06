// Download a table as CSV, Excel (.xlsx) or PDF. Everything is made in the
// browser; nothing is sent anywhere. The PDF library is only loaded when used.
import { strToU8, zipSync } from 'fflate'
import type { ColType } from './types'

export interface ExportTable {
  title: string
  subtitle?: string
  columns: { key: string; label: string; type: ColType }[]
  rows: Record<string, any>[]
  fileName: string
  currency?: string
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name; a.rel = 'noopener'
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

export const safeFileName = (s: string) => s.replace(/[^A-Za-z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'report'

/** Plain text for one cell (CSV / PDF). */
export function cellText(v: unknown, type: ColType, _currency?: string): string {
  if (v === null || v === undefined || v === '') return ''
  if (type === 'money') return Number(v).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (type === 'number') return Number(v).toLocaleString('en', { maximumFractionDigits: 2 })
  if (type === 'percent') return `${Number(v).toLocaleString('en', { maximumFractionDigits: 2 })}%`
  if (type === 'date') return String(v).slice(0, 10)
  if (type === 'datetime') {
    const d = new Date(String(v))
    return isNaN(d.getTime()) ? String(v) : `${d.toISOString().slice(0, 10)} ${d.toTimeString().slice(0, 5)}`
  }
  return String(v).replace(/_/g, ' ')
}

/** Totals row: money and plain number columns are summed, others left empty. */
export function totalsRow(t: Pick<ExportTable, 'columns' | 'rows'>): Record<string, number | string> | null {
  const NO_SUM = /average|minimum|on hand|points/i
  const sumCols = t.columns.filter((c) => (c.type === 'money' || c.type === 'number') && !NO_SUM.test(c.label))
  if (!sumCols.length || !t.rows.length) return null
  const out: Record<string, number | string> = { [t.columns[0].key]: 'Total' }
  for (const c of sumCols) {
    if (c.key === t.columns[0].key) continue
    out[c.key] = Math.round(t.rows.reduce((s, r) => s + (Number(r[c.key]) || 0), 0) * 100) / 100
  }
  return out
}

// ---------- CSV ----------
export function downloadCSV(t: ExportTable) {
  const esc = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const num = (v: unknown, type: ColType) => (type === 'money' || type === 'number' || type === 'percent') && v !== null && v !== '' && v !== undefined ? String(Number(v)) : cellText(v, type)
  const lines = [t.columns.map((c) => esc(c.label)).join(',')]
  for (const r of t.rows) lines.push(t.columns.map((c) => esc(num(r[c.key], c.type))).join(','))
  // BOM so Excel opens accents (Séréna) correctly
  save(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${safeFileName(t.fileName)}.csv`)
}

// ---------- Excel (.xlsx) ----------
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
function colName(i: number) { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26) } return s }
/** Excel date serial (days since 1899-12-30) */
const serial = (iso: string) => {
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00Z' : iso)
  if (isNaN(d.getTime())) return null
  const local = iso.length === 10 ? d.getTime() : d.getTime() - d.getTimezoneOffset() * 60000
  return local / 86400000 + 25569
}

export function downloadXLSX(t: ExportTable) {
  // styles: 0 normal, 1 bold header, 2 money, 3 date, 4 date-time, 5 number, 6 bold money (totals)
  const styleOf: Record<ColType, number> = { text: 0, money: 2, number: 5, percent: 5, date: 3, datetime: 4 }
  const cell = (ref: string, v: unknown, type: ColType, s?: number) => {
    if (v === null || v === undefined || v === '') return `<c r="${ref}"${s ? ` s="${s}"` : ''}/>`
    if (type === 'money' || type === 'number' || type === 'percent') {
      const n = Number(v); if (Number.isFinite(n)) return `<c r="${ref}" s="${s ?? styleOf[type]}"><v>${n}</v></c>`
    }
    if (type === 'date' || type === 'datetime') {
      const n = serial(String(v)); if (n !== null) return `<c r="${ref}" s="${s ?? styleOf[type]}"><v>${n}</v></c>`
    }
    return `<c r="${ref}" t="inlineStr"${s ? ` s="${s}"` : ''}><is><t xml:space="preserve">${xml(cellText(v, type))}</t></is></c>`
  }
  const rowsXml: string[] = []
  let r = 1
  rowsXml.push(`<row r="${r}">${cell('A1', t.title, 'text', 1)}</row>`); r++
  if (t.subtitle) { rowsXml.push(`<row r="${r}">${cell(`A${r}`, t.subtitle, 'text')}</row>`); r++ }
  r++
  const headRow = r
  rowsXml.push(`<row r="${r}">${t.columns.map((c, i) => cell(`${colName(i)}${r}`, c.label, 'text', 1)).join('')}</row>`); r++
  for (const row of t.rows) {
    rowsXml.push(`<row r="${r}">${t.columns.map((c, i) => cell(`${colName(i)}${r}`, row[c.key], c.type)).join('')}</row>`); r++
  }
  const tot = totalsRow(t)
  if (tot) rowsXml.push(`<row r="${r}">${t.columns.map((c, i) => cell(`${colName(i)}${r}`, tot[c.key], i === 0 ? 'text' : c.type, i === 0 ? 1 : c.type === 'money' ? 6 : undefined)).join('')}</row>`)
  const widths = t.columns.map((c) => {
    const longest = Math.max(c.label.length, ...t.rows.slice(0, 200).map((x) => cellText(x[c.key], c.type).length))
    return Math.min(60, Math.max(10, longest + 2))
  })
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headRow}" topLeftCell="A${headRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rowsXml.join('')}</sheetData></worksheet>`
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/><numFmt numFmtId="166" formatCode="yyyy-mm-dd hh:mm"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  const sheetName = xml(t.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31))
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${sheetName || 'Report'}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
    'xl/styles.xml': strToU8(styles),
  }
  const zip = zipSync(files, { level: 6 })
  save(new Blob([zip as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${safeFileName(t.fileName)}.xlsx`)
}

// ---------- PDF ----------
export async function downloadPDF(t: ExportTable & { business?: string; footer?: string }) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const wide = t.columns.length > 6
  const doc = new jsPDF({ orientation: wide ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const green: [number, number, number] = [46, 74, 58]
  const gold: [number, number, number] = [184, 148, 90]
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...gold)
  doc.text((t.business ?? '').toUpperCase(), 40, 40, { charSpace: 1.5 })
  doc.setFont('times', 'bold'); doc.setFontSize(20); doc.setTextColor(...green)
  doc.text(t.title, 40, 64)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(110, 110, 110)
  if (t.subtitle) doc.text(t.subtitle, 40, 80)
  const tot = totalsRow(t)
  const num = (c: { type: ColType }) => c.type === 'money' || c.type === 'number' || c.type === 'percent'
  autoTable(doc, {
    startY: 94,
    head: [t.columns.map((c) => c.label)],
    body: t.rows.map((r) => t.columns.map((c) => cellText(r[c.key], c.type, t.currency))),
    foot: tot ? [t.columns.map((c, i) => (i === 0 ? 'Total' : tot[c.key] !== undefined ? cellText(tot[c.key], c.type) : ''))] : undefined,
    theme: 'plain',
    styles: { font: 'helvetica', fontSize: wide ? 7.5 : 8.5, cellPadding: 4, textColor: [40, 40, 40], overflow: 'linebreak' },
    headStyles: { fillColor: green, textColor: [255, 255, 255], fontStyle: 'bold' },
    footStyles: { fillColor: [244, 239, 230], textColor: [30, 30, 30], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [250, 248, 243] },
    columnStyles: Object.fromEntries(t.columns.map((c, i) => [i, num(c) ? { halign: 'right' } : {}])),
    margin: { left: 40, right: 40 },
    didParseCell: (h) => { if (h.section !== 'body' && num(t.columns[h.column.index])) h.cell.styles.halign = 'right' },
    didDrawPage: () => {
      const H = doc.internal.pageSize.getHeight()
      doc.setFontSize(7.5); doc.setTextColor(140, 140, 140)
      doc.text(t.footer ?? '', 40, H - 22)
      doc.text(`Page ${doc.getCurrentPageInfo().pageNumber}`, W - 40, H - 22, { align: 'right' })
    },
  })
  doc.save(`${safeFileName(t.fileName)}.pdf`)
}
